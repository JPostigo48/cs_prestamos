import { ConflictException, Injectable } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { isEmail } from 'class-validator';
import { param } from '@prisma/orm-postgres/relational-core/expression';
import { registrationDecisionHistory } from './registration-decision-history.js';
import { isRegistrationImage } from '../../../../../shared/domain/registration-image.js';
import { registrationEvidenceMetadata } from '../../../../../shared/domain/registration-evidence.js';
import type { AuditActor } from '../../../../../shared/application/audit-actor.js';
import { PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import type {
  RegistrationRequest,
  RegistrationRequestStatus,
} from '../../../domain/entities/registration-request.js';
import type { User } from '../../../domain/entities/user.js';
import {
  RegistrationRequestRepository,
  type CreateRegistrationRequestData,
  type RegistrationRequestFilters,
} from '../../../domain/repositories/registration-request.repository.js';

@Injectable()
export class PrismaRegistrationRequestRepository extends RegistrationRequestRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  private runtime() {
    return this.prisma.client.runtime();
  }

  private async approvalBlockers(
    row: any,
    evidence: any[],
    versionExists: boolean,
  ): Promise<string[]> {
    if (row.estado !== 'PENDIENTE') return [];
    const blockers: string[] = [];
    if (
      typeof row.email !== 'string' ||
      !isEmail(row.email) ||
      !/^[^\s@]+@unsa\.edu\.pe$/.test(row.email)
    )
      blockers.push('Falta un correo institucional válido.');
    // PHC Argon2id v19 con parámetros y base64 canónicos, no solo un prefijo.
    const hash =
      typeof row.passwordHash === 'string'
        ? /^\$argon2id\$v=19\$([mtp]=[1-9]\d*(?:,[mtp]=[1-9]\d*){2})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(
            row.passwordHash,
          )
        : null;
    const params = Object.fromEntries(
      (hash?.[1] ?? '').split(',').map((part) => {
        const [key, value] = part.split('=');
        return [key, Number(value)];
      }),
    );
    const validPart = (part: string, min: number) => {
      const bytes = Buffer.from(part, 'base64');
      return (
        bytes.length >= min &&
        bytes.toString('base64').replace(/=+$/, '') === part
      );
    };
    if (
      !hash ||
      ![params.m, params.t, params.p].every(
        (v) => Number.isSafeInteger(v) && v <= 2147483647,
      ) ||
      params.m < 8 * params.p ||
      !validPart(hash[2], 8) ||
      !validPart(hash[3], 16)
    )
      blockers.push('Faltan credenciales válidas del registro integral.');
    let accepted = false;
    try {
      const instant = Temporal.Instant.from(
        row.fechaAceptacionTerminos instanceof Date
          ? row.fechaAceptacionTerminos.toISOString()
          : row.fechaAceptacionTerminos,
      );
      accepted = instant.epochMilliseconds <= Date.now();
    } catch {
      /* Un legado sin fecha válida no es aprobable. */
    }
    if (!versionExists || !accepted)
      blockers.push(
        'Falta la aceptación válida de una versión de términos existente.',
      );
    if (evidence.length !== 1) {
      blockers.push('Falta una imagen PNG/JPEG o PDF válido de vinculación.');
    } else {
      const information = evidence[0]?.informacion;
      const pdf = registrationEvidenceMetadata(information);
      const validPdf =
        pdf?.kind === 'pdf' &&
        pdf.mimeType === 'application/pdf' &&
        Number.isInteger(pdf.sizeBytes) &&
        pdf.sizeBytes > 0 &&
        pdf.sizeBytes <= 10 * 1024 * 1024 &&
        typeof pdf.path === 'string' &&
        typeof pdf.hash === 'string';
      const validImage = await isRegistrationImage(information);
      if (!validPdf && !validImage) {
        blockers.push('Falta una imagen PNG/JPEG válida o un PDF válido de vinculación.');
      }
    }
    return blockers;
  }

  private async map(
    row: any,
    evidence: any[] = [],
    versionExists = false,
  ): Promise<RegistrationRequest> {
    return {
      id: row.id,
      name: row.nombre,
      userType: row.tipoUsuario,
      institutionalId: row.identificadorInstitucional,
      phone: row.telefono,
      requestedAt: row.fechaSolicitud,
      status: row.estado,
      rejectionReason: row.motivoRechazo ?? null,
      approvedUserId: row.usuarioAprobadoId,
      evidence: evidence.map((item) => ({ information: item.informacion })),
      approvalBlockers: await this.approvalBlockers(
        row,
        evidence,
        versionExists,
      ),
    };
  }

  private async audit(
    data: {
      solicitudRegistroId?: string;
      usuarioId?: string;
      accion: string;
      motivo?: string | null;
      datosAnteriores?: unknown;
      datosNuevos?: unknown;
    },
    runtime: any = this.runtime(),
  ) {
    await runtime.query(
      this.prisma.sql.public.auditorias_usuario
        .insert([
          {
            solicitudRegistroId: data.solicitudRegistroId ?? null,
            usuarioId: data.usuarioId ?? null,
            accion: data.accion,
            motivo: data.motivo ?? null,
            datosAnteriores:
              data.datosAnteriores === undefined
                ? null
                : JSON.stringify(data.datosAnteriores),
            datosNuevos:
              data.datosNuevos === undefined
                ? null
                : JSON.stringify(data.datosNuevos),
          },
        ])
        .returning('id')
        .build(),
    );
  }

  private async withEvidence(
    row: any,
    runtime: Pick<
      ReturnType<PrismaService['client']['runtime']>,
      'query'
    > = this.runtime(),
  ) {
    const evidenceQuery = this.prisma.sql.public.evidencias_vinculacion
      .select('informacion')
      .where((item, fns) => fns.eq(item.solicitudRegistroId, row.id))
      .build();
    const versions =
      row.estado === 'PENDIENTE' && row.versionTerminosId
        ? await runtime.query(
            this.prisma.sql.public.versiones_terminos
              .select('id')
              .where((item, fns) => fns.eq(item.id, row.versionTerminosId))
              .limit(1)
              .build(),
          )
        : [];
    return this.map(
      row,
      await runtime.query(evidenceQuery),
      versions.length > 0,
    );
  }

  async create(
    data: CreateRegistrationRequestData,
  ): Promise<RegistrationRequest> {
    try {
      return await this.prisma.client.transaction(async (tx) => {
        if (data.access) {
          const versions = await tx.query(
            this.prisma.sql.public.versiones_terminos
              .select('id', 'numero')
              .build(),
          );
          const current = versions.sort((a, b) => b.numero - a.numero)[0];
          if (!current || current.id !== data.access.termsVersionId)
            throw new ConflictException(
              'Los términos cambiaron. Lea y acepte la versión vigente.',
            );
          const accounts = await tx.query(
            this.prisma.sql.public.cuentas_acceso
              .select('id')
              .where((r, f) => f.eq(r.email, data.access!.email))
              .build(),
          );
          if (accounts.length)
            throw new ConflictException('El correo ya tiene una cuenta.');
        }
        const query = this.prisma.sql.public.solicitudes_registro
          .insert([
            {
              nombre: data.name,
              tipoUsuario: data.userType,
              identificadorInstitucional: data.institutionalId,
              telefono: data.phone,
              ...(data.access
                ? {
                    email: data.access.email,
                    passwordHash: data.access.passwordHash,
                    versionTerminosId: data.access.termsVersionId,
                    fechaAceptacionTerminos: Temporal.Instant.from(
                      data.access.acceptedAt.toISOString(),
                    ),
                  }
                : {}),
            },
          ])
          .returning(
            'id',
            'nombre',
            'tipoUsuario',
            'identificadorInstitucional',
            'telefono',
            'fechaSolicitud',
            'estado',
            'motivoRechazo',
            'usuarioAprobadoId',
            'email',
            'passwordHash',
            'versionTerminosId',
            'fechaAceptacionTerminos',
          )
          .build();
        const rows = await tx.query(query);
        const row = rows[0];
        if (!row) throw new Error('No se pudo crear la solicitud.');
        if (data.evidence.length) {
          await tx.query(
            this.prisma.sql.public.evidencias_vinculacion
              .insert(
                data.evidence.map((informacion) => ({
                  solicitudRegistroId: row.id,
                  informacion,
                })),
              )
              .returning('id')
              .build(),
          );
        }
        await this.audit(
          {
            solicitudRegistroId: row.id,
            accion: 'SOLICITUD_CREADA',
            datosNuevos: {
              estado: 'PENDIENTE',
              termsVersionId: data.access?.termsVersionId,
            },
          },
          tx,
        );
        return this.withEvidence(row, tx);
      });
    } catch (error) {
      const e = error as { code?: string; cause?: { code?: string } };
      if (e?.code === '23505' || e?.cause?.code === '23505')
        throw new ConflictException(
          'Ya existe una cuenta o solicitud pendiente para estos datos.',
        );
      throw error;
    }
  }

  async findById(requestId: string): Promise<RegistrationRequest | null> {
    const query = this.prisma.sql.public.solicitudes_registro
      .select(
        'id',
        'nombre',
        'tipoUsuario',
        'identificadorInstitucional',
        'telefono',
        'fechaSolicitud',
        'estado',
        'motivoRechazo',
        'usuarioAprobadoId',
        'email',
        'passwordHash',
        'versionTerminosId',
        'fechaAceptacionTerminos',
      )
      .where((row, fns) => fns.eq(row.id, requestId))
      .limit(1)
      .build();
    const rows = await this.runtime().query(query);
    return rows[0] ? this.withEvidence(rows[0]) : null;
  }

  async findPendingByInstitutionalId(
    institutionalId: string,
  ): Promise<RegistrationRequest | null> {
    const query = this.prisma.sql.public.solicitudes_registro
      .select(
        'id',
        'nombre',
        'tipoUsuario',
        'identificadorInstitucional',
        'telefono',
        'fechaSolicitud',
        'estado',
        'motivoRechazo',
        'usuarioAprobadoId',
        'email',
        'passwordHash',
        'versionTerminosId',
        'fechaAceptacionTerminos',
      )
      .where((row, fns) =>
        fns.eq(row.identificadorInstitucional, institutionalId),
      )
      .where((row, fns) => fns.eq(row.estado, 'PENDIENTE'))
      .limit(1)
      .build();
    const rows = await this.runtime().query(query);
    return rows[0] ? this.withEvidence(rows[0]) : null;
  }

  async list(filters: RegistrationRequestFilters) {
    const status = filters.status || null;
    const institutionalId = filters.institutionalId || null;
    const offset = (filters.page - 1) * filters.limit;
    // One statement gives count/page one snapshot, including an empty page.
    // Only the limited page projects credentials; count never materializes them.
    const query = this.prisma.client.raw.sql`
      WITH criteria AS (
        SELECT ${param(status, { codecId: 'pg/text@1' })}::text AS status,
               ${param(institutionalId, { codecId: 'pg/text@1' })}::text AS institutional_id
      ), page AS (
        SELECT r.id, r.nombre, r."tipoUsuario", r."identificadorInstitucional",
               r.telefono, r."fechaSolicitud", r.estado, r."motivoRechazo",
               r."usuarioAprobadoId", r.email, r."passwordHash",
               r."versionTerminosId", r."fechaAceptacionTerminos"
        FROM public.solicitudes_registro r CROSS JOIN criteria c
        WHERE (c.status IS NULL OR r.estado = c.status)
          AND (c.institutional_id IS NULL OR r."identificadorInstitucional" = c.institutional_id)
        ORDER BY r."fechaSolicitud" DESC, r.id DESC
        LIMIT ${filters.limit} OFFSET ${offset}
      )
      SELECT (
        SELECT count(*) FROM public.solicitudes_registro r CROSS JOIN criteria c
        WHERE (c.status IS NULL OR r.estado = c.status)
          AND (c.institutional_id IS NULL OR r."identificadorInstitucional" = c.institutional_id)
      )::text AS total,
      COALESCE((
        SELECT jsonb_agg(to_jsonb(p) ORDER BY p."fechaSolicitud" DESC, p.id DESC)
        FROM page p
      ), '[]'::jsonb)::text AS items
    `
      .returnsRow({ total: 'pg/text@1', items: 'pg/text@1' })
      .build();
    return this.prisma.client.transaction(async (tx) => {
      const snapshots = await tx.query(query);
      const snapshot = snapshots[0];
      if (
        snapshots.length !== 1 || !snapshot ||
        typeof snapshot.total !== 'string' || typeof snapshot.items !== 'string'
      )
        throw new Error('Invalid registration list snapshot');
      const total = Number(snapshot.total);
      const rows: any = JSON.parse(snapshot.items);
      if (
        !/^\d+$/.test(snapshot.total) || !Number.isSafeInteger(total) ||
        !Array.isArray(rows) || rows.length > filters.limit
      )
        throw new Error('Invalid registration list snapshot');
      const ids = rows.map((row: any) => row.id as string);
      const pendingVersions = rows.filter((row: any) => row.estado === 'PENDIENTE' && row.versionTerminosId)
        .map((row: any) => row.versionTerminosId as string);
      const [evidences, versions, audits] = await Promise.all([
        ids.length ? tx.query(this.prisma.sql.public.evidencias_vinculacion.select('solicitudRegistroId', 'informacion')
          .where((r, f) => f.in(r.solicitudRegistroId, ids)).build()) : [],
        pendingVersions.length ? tx.query(this.prisma.sql.public.versiones_terminos.select('id')
          .where((r, f) => f.in(r.id, [...new Set(pendingVersions)])).build()) : [],
        ids.length ? tx.query(this.prisma.sql.public.auditorias_usuario
          .select('id', 'solicitudRegistroId', 'accion', 'fecha', 'datosNuevos')
          .where((r, f) => f.in(r.solicitudRegistroId, ids))
          .where((r, f) => f.in(r.accion, ['SOLICITUD_APROBADA', 'SOLICITUD_RECHAZADA', 'SOLICITUD_ACTUALIZADA']))
          .build()) : [],
      ]);
      const versionIds = new Set(versions.map((version: any) => version.id));
      const decisions = registrationDecisionHistory(rows, audits);
      const actorIds = [...new Set([...decisions.values()].map(d => d.actorId).filter((id): id is string => !!id))];
      const actors = actorIds.length ? await tx.query(this.prisma.sql.public.usuarios.select('id', 'nombre')
        .where((r, f) => f.in(r.id, actorIds)).build()) : [];
      const names = new Map(actors.map((actor: any) => [actor.id, actor.nombre]));
      return {
        items: await Promise.all(rows.map(async (row: any) => {
          const evidence = evidences.filter((e: any) => e.solicitudRegistroId === row.id);
          const mapped = await this.map({ ...row, fechaSolicitud: Temporal.Instant.from(row.fechaSolicitud) }, evidence, versionIds.has(row.versionTerminosId));
          const decision = decisions.get(row.id);
          return { ...mapped,
            // Never send evidence payloads in a list. Fetch only the selected request.
            evidence: evidence.map((e: any) => ({ information: registrationEvidenceMetadata(e.informacion)?.kind === 'pdf' ? 'pdf' : 'image' })),
            decisionAt: decision?.at ?? null,
            decisionBy: decision?.actorId ? names.get(decision.actorId) ?? null : null,
          };
        })),
        total,
        page: filters.page,
        limit: filters.limit,
      };
    });
  }

  async updateStatus(
    requestId: string,
    status: RegistrationRequestStatus,
    rejectionReason?: string,
    approvedUserId?: string,
    actor?: AuditActor,
  ): Promise<RegistrationRequest> {
    return this.prisma.client.transaction(async (tx) => {
      const query = this.prisma.sql.public.solicitudes_registro
        .update({
          estado: status,
          ...(status === 'RECHAZADA' ? { passwordHash: null } : {}),
          motivoRechazo: rejectionReason ?? null,
          ...(approvedUserId !== undefined
            ? { usuarioAprobadoId: approvedUserId }
            : {}),
        })
        .where((row, fns) => fns.eq(row.id, requestId))
        .where((row, fns) => fns.eq(row.estado, 'PENDIENTE'))
        .returning(
          'id',
          'nombre',
          'tipoUsuario',
          'identificadorInstitucional',
          'telefono',
          'fechaSolicitud',
          'estado',
          'motivoRechazo',
          'usuarioAprobadoId',
        )
        .build();
      const rows = await tx.query(query);
      if (!rows[0])
        throw new ConflictException('La solicitud ya fue procesada.');
      await this.audit(
        {
          solicitudRegistroId: requestId,
          accion:
            status === 'RECHAZADA'
              ? 'SOLICITUD_RECHAZADA'
              : 'SOLICITUD_ACTUALIZADA',
          motivo: rejectionReason,
          datosNuevos: { estado: status, actor },
        },
        tx,
      );
      return this.withEvidence(rows[0], tx);
    });
  }

  async approveAndCreateUser(
    requestId: string,
    actor?: AuditActor,
  ): Promise<{ request: RegistrationRequest; user: User }> {
    return this.prisma.client.transaction(async (tx) => {
      const requestQuery = this.prisma.sql.public.solicitudes_registro
        .select(
          'id',
          'nombre',
          'tipoUsuario',
          'identificadorInstitucional',
          'telefono',
          'fechaSolicitud',
          'estado',
          'motivoRechazo',
          'usuarioAprobadoId',
          'email',
          'passwordHash',
          'versionTerminosId',
          'fechaAceptacionTerminos',
        )
        .where((row, fns) => fns.eq(row.id, requestId))
        .build();
      const requestRows = await tx.query(requestQuery);
      const request = requestRows[0];
      if (!request || request.estado !== 'PENDIENTE')
        throw new ConflictException('Solicitud no pendiente.');
      const reviewed = await this.withEvidence(request, tx);
      if (reviewed.approvalBlockers.length)
        throw new ConflictException(
          `Solicitud incompleta: ${reviewed.approvalBlockers.join(' ')} Rechace con un motivo y solicite un nuevo envío completo mediante /auth/registration-requests.`,
        );
      if (request.identificadorInstitucional) {
        const existing = await tx.query(
          this.prisma.sql.public.usuarios
            .select('id')
            .where((row, fns) =>
              fns.eq(
                row.identificadorInstitucional,
                request.identificadorInstitucional!,
              ),
            )
            .where((row, fns) => fns.eq(row.vinculacionVigente, true))
            .limit(1)
            .build(),
        );
        if (existing.length)
          throw new ConflictException(
            'El identificador institucional ya está vinculado.',
          );
      }
      const userRows = await tx.query(
        this.prisma.sql.public.usuarios
          .insert([
            {
              nombre: request.nombre,
              tipoUsuario: request.tipoUsuario,
              identificadorInstitucional: request.identificadorInstitucional,
              telefono: request.telefono,
              vinculacionVigente: true,
              confianza: '75.00',
            },
          ])
          .returning(
            'id',
            'nombre',
            'tipoUsuario',
            'identificadorInstitucional',
            'telefono',
            'vinculacionVigente',
            'confianza',
          )
          .build(),
      );
      const userRow = userRows[0];
      if (!userRow) throw new Error('No se pudo crear el usuario.');
      const updatedRows = await tx.query(
        this.prisma.sql.public.solicitudes_registro
          .update({
            estado: 'APROBADA',
            motivoRechazo: null,
            usuarioAprobadoId: userRow.id,
            passwordHash: null,
          })
          .where((row, fns) => fns.eq(row.id, requestId))
          .where((row, fns) => fns.eq(row.estado, 'PENDIENTE'))
          .returning(
            'id',
            'nombre',
            'tipoUsuario',
            'identificadorInstitucional',
            'telefono',
            'fechaSolicitud',
            'estado',
            'motivoRechazo',
            'usuarioAprobadoId',
          )
          .build(),
      );
      const updated = updatedRows[0];
      if (!updated)
        throw new ConflictException(
          'La solicitud fue procesada concurrentemente.',
        );
      {
        await tx.query(
          this.prisma.sql.public.cuentas_acceso
            .insert([
              {
                usuarioId: userRow.id,
                email: request.email!,
                passwordHash: request.passwordHash!,
                rol: 'USUARIO',
                habilitada: true,
              },
            ])
            .returning('id')
            .build(),
        );
        await tx.query(
          this.prisma.sql.public.aceptaciones_terminos
            .insert([
              {
                usuarioId: userRow.id,
                versionTerminosId: request.versionTerminosId!,
                fecha: request.fechaAceptacionTerminos!,
              },
            ])
            .returning('id')
            .build(),
        );
      }
      await this.audit(
        {
          solicitudRegistroId: requestId,
          usuarioId: userRow.id,
          accion: 'SOLICITUD_APROBADA',
          datosNuevos: {
            estado: 'APROBADA',
            usuarioAprobadoId: userRow.id,
            actor,
            accountCreated: true,
            termsVersionId: request.versionTerminosId,
          },
        },
        tx,
      );
      const evidenceRows = await tx.query(
        this.prisma.sql.public.evidencias_vinculacion
          .select('informacion')
          .where((row, fns) => fns.eq(row.solicitudRegistroId, requestId))
          .build(),
      );
      return {
        request: await this.map(updated, evidenceRows),
        user: {
          id: userRow.id,
          name: userRow.nombre,
          userType: userRow.tipoUsuario,
          institutionalId: userRow.identificadorInstitucional,
          phone: userRow.telefono,
          hasCurrentAffiliation: userRow.vinculacionVigente,
          trustPercentage: Number(userRow.confianza),
        },
      };
    });
  }
}
