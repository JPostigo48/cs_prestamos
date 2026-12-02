import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import type { AuditActor } from '../../../../../shared/application/audit-actor.js';
import { committedDeadlineTransaction, PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import { lockLoanAdministration } from '../../../../../shared/infrastructure/prisma/lock-granular-loan-scope.js';
import { lockPublishedLoanPolicy } from '../../../../../shared/infrastructure/prisma/lock-loan-inventory.js';
import { lockCirculationScope } from '../../../../loans/infrastructure/integration/loan-operation-scope.js';
import { PrismaSanctionRepository } from '../../../../rules/infrastructure/persistence/prisma/prisma-sanction.repository.js';
import {
  instantToDate,
  nullableInstantToDate,
} from '../../../../../shared/infrastructure/prisma/instant-to-date.js';
import {
  type LoanEligibility,
  deriveTrustLevel,
  type Sanction,
  type User,
  type UserTrustProfile,
} from '../../../domain/entities/user.js';
import {
  UserRepository,
  type ManagedUserData,
} from '../../../domain/repositories/user.repository.js';
import { projectEligibilitySuspension } from '../../../domain/eligibility-suspension.js';
import { SuspensionType } from '../../../../rules/domain/entities/usage-rule.js';
import { readInstitutionalBlock, writeInstitutionalBlock } from './institutional-block.js';
import { BLOCK_REASONS, type BlockReason } from '../../../domain/institutional-block.js';

type QueryRuntime = Pick<
  ReturnType<PrismaService['client']['runtime']>,
  'query'
>;

import {
  effectiveSanctionStatus,
  isEffectiveActiveSanction,
} from '../../../../rules/domain/entities/sanction-schedule.js';
export {
  effectiveSanctionStatus,
  isEffectiveActiveSanction,
} from '../../../../rules/domain/entities/sanction-schedule.js';

@Injectable()
export class PrismaUserRepository extends UserRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  private runtime() {
    return this.prisma.client.runtime();
  }

  private async audit(
    data: {
      usuarioId: string;
      accion: string;
      datosAnteriores?: unknown;
      datosNuevos?: unknown;
    },
    runtime: QueryRuntime = this.runtime(),
  ) {
    await runtime.query(
      this.prisma.sql.public.auditorias_usuario
        .insert([
          {
            usuarioId: data.usuarioId,
            accion: data.accion,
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

  private map(row: any): User {
    return {
      id: row.id,
      name: row.nombre,
      userType: row.tipoUsuario,
      institutionalId: row.identificadorInstitucional,
      phone: row.telefono,
      hasCurrentAffiliation: row.vinculacionVigente,
      trustPercentage: Number(row.confianza),
    };
  }

  private async ensureNoPendingRequest(
    runtime: QueryRuntime,
    institutionalId: string | null | undefined,
  ) {
    if (!institutionalId) return;
    const requests = await runtime.query(
      this.prisma.sql.public.solicitudes_registro
        .select('id')
        .where((row, fns) =>
          fns.eq(row.identificadorInstitucional, institutionalId),
        )
        .where((row, fns) => fns.eq(row.estado, 'PENDIENTE'))
        .limit(1)
        .build(),
    );
    if (requests[0])
      throw new ConflictException(
        'Existe una solicitud pendiente; utilice el flujo de aprobación.',
      );
  }

  async createManaged(data: ManagedUserData, actor: AuditActor): Promise<User> {
    return this.prisma.client.transaction(async (tx) => {
      await this.ensureNoPendingRequest(tx, data.institutionalId);
      const rows = await tx.query(
        this.prisma.sql.public.usuarios
          .insert([
            {
              nombre: data.name,
              tipoUsuario: data.userType,
              identificadorInstitucional: data.institutionalId,
              telefono: data.phone ?? null,
              vinculacionVigente: data.hasCurrentAffiliation,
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
      const user = this.map(rows[0]);
      await this.audit(
        {
          usuarioId: user.id,
          accion: 'USUARIO_CREADO',
          datosNuevos: { actor, user },
        },
        tx,
      );
      return user;
    });
  }

  async updateManaged(
    userId: string,
    data: Partial<ManagedUserData>,
    actor: AuditActor,
    action = 'USUARIO_EDITADO',
  ): Promise<User> {
    return this.writeUser(userId, data, actor, action);
  }

  private async writeUser(
    userId: string,
    data: Partial<ManagedUserData>,
    actor: AuditActor | undefined,
    action: string,
  ): Promise<User> {
    return this.prisma.client.transaction(async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      // Bloquea la fila como el flujo de reservas: baja y nueva operación se serializan.
      const previous = await tx.query(
        this.prisma.sql.public.usuarios
          .update({ updatedAt: Temporal.Now.instant() })
          .where((row, fns) => fns.eq(row.id, userId))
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
      if (!previous[0]) throw new NotFoundException('Usuario no encontrado.');
      if (
        data.institutionalId !== undefined &&
        data.institutionalId !== previous[0].identificadorInstitucional
      ) {
        await this.ensureNoPendingRequest(tx, data.institutionalId);
      }
      if (data.hasCurrentAffiliation === false) {
        const reservations = await tx.query(
          this.prisma.sql.public.reservas
            .select('id')
            .where((row, fns) => fns.eq(row.usuarioId, userId))
            .where((row, fns) => fns.eq(row.estado, 'CONFIRMADA'))
            .limit(1)
            .build(),
        );
        const loans = await tx.query(
          this.prisma.sql.public.prestamos
            .select('id')
            .where((row, fns) => fns.eq(row.usuarioId, userId))
            .where((row, fns) => fns.in(row.estado, ['ACTIVO', 'PLANIFICADO']))
            .limit(1)
            .build(),
        );
        if (reservations[0] || loans[0])
          throw new ConflictException(
            'Debe resolver las reservas y préstamos abiertos antes de dar de baja al usuario.',
          );
      }
      const rows = await tx.query(
        this.prisma.sql.public.usuarios
          .update({
            ...(data.name !== undefined ? { nombre: data.name } : {}),
            ...(data.userType !== undefined
              ? { tipoUsuario: data.userType }
              : {}),
            ...(data.institutionalId !== undefined
              ? { identificadorInstitucional: data.institutionalId }
              : {}),
            ...(data.phone !== undefined ? { telefono: data.phone } : {}),
            ...(data.hasCurrentAffiliation !== undefined
              ? { vinculacionVigente: data.hasCurrentAffiliation }
              : {}),
          })
          .where((row, fns) => fns.eq(row.id, userId))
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
      const user = this.map(rows[0]);
      await this.audit(
        {
          usuarioId: userId,
          accion: action,
          datosAnteriores: this.map(previous[0]),
          datosNuevos: { actor, user },
        },
        tx,
      );
      return user;
    });
  }

  async save(user: User): Promise<User> {
    const rows = await this.runtime().query(
      this.prisma.sql.public.usuarios
        .insert([
          {
            id: user.id,
            nombre: user.name,
            tipoUsuario: user.userType,
            identificadorInstitucional: user.institutionalId,
            telefono: user.phone,
            vinculacionVigente: user.hasCurrentAffiliation,
            confianza: user.trustPercentage.toFixed(2),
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
    return this.map(rows[0]);
  }

  async findById(userId: string): Promise<User | null> {
    const rows = await this.runtime().query(
      this.prisma.sql.public.usuarios
        .select(
          'id',
          'nombre',
          'tipoUsuario',
          'identificadorInstitucional',
          'telefono',
          'vinculacionVigente',
          'confianza',
        )
        .where((row, fns) => fns.eq(row.id, userId))
        .limit(1)
        .build(),
    );
    return rows[0] ? this.map(rows[0]) : null;
  }

  async findByInstitutionalId(institutionalId: string): Promise<User | null> {
    const rows = await this.runtime().query(
      this.prisma.sql.public.usuarios
        .select(
          'id',
          'nombre',
          'tipoUsuario',
          'identificadorInstitucional',
          'telefono',
          'vinculacionVigente',
          'confianza',
        )
        .where((row, fns) =>
          fns.eq(row.identificadorInstitucional, institutionalId),
        )
        .limit(1)
        .build(),
    );
    return rows[0] ? this.map(rows[0]) : null;
  }

  async updateAffiliationStatus(
    userId: string,
    hasCurrentAffiliation: boolean,
  ): Promise<User> {
    return this.writeUser(
      userId,
      { hasCurrentAffiliation },
      undefined,
      'VINCULACION_ACTUALIZADA',
    );
  }

  async setInstitutionalBlock(userId: string, blocked: boolean, reason: BlockReason | null, justification: string, actor: AuditActor) {
    if (typeof blocked !== 'boolean' || typeof justification !== 'string' || !justification.trim() || justification.trim().length > 2000 ||
        (blocked ? !BLOCK_REASONS.some(item => item === reason) : reason !== null))
      throw new BadRequestException('Motivo institucional y justificación válidos obligatorios.');
    justification = justification.trim();
    return committedDeadlineTransaction(this.prisma, async tx => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      if (blocked) await lockPublishedLoanPolicy(this.prisma, tx);
      // El mismo lock de fila que reservas/recogida serializa la transición y la entrega.
      const users = await tx.query(this.prisma.sql.public.usuarios.update({ id: userId })
        .where((r, f) => f.eq(r.id, userId)).returning('id').build());
      if (!users[0]) throw new NotFoundException('Usuario no encontrado.');
      const previous = await readInstitutionalBlock(this.prisma, tx, userId);
      if (previous.blocked === blocked) throw new ConflictException('El bloqueo institucional ya está en ese estado.');
      if (blocked) await lockCirculationScope(this.prisma, tx, userId);
      const result = await writeInstitutionalBlock(this.prisma, tx, userId, previous, blocked, reason, justification, actor);
      if (blocked) await new PrismaSanctionRepository(this.prisma).cancelReservations(
        tx, userId, justification, new Date(), undefined, new Date(result.startedAt!),
      );
      return result;
    });
  }

  async list(filters: {
    userType?: string;
    hasCurrentAffiliation?: boolean;
    institutionalId?: string;
    name?: string;
    phone?: string;
    page: number;
    limit: number;
  }) {
    const users = this.prisma.sql.public.usuarios;
    let base = users.select(
      'id',
      'nombre',
      'tipoUsuario',
      'identificadorInstitucional',
      'telefono',
      'vinculacionVigente',
      'confianza',
    );
    let count = users.select((_row, fns) => ({ total: fns.count() }));
    const { userType, hasCurrentAffiliation, institutionalId, name } = filters;
    // El modelo guarda nombres y apellidos en la misma columna. Los comodines
    // introducidos por el usuario se buscan literalmente en el patrón enlazado.
    const pattern = name ? `%${name.replace(/[\\%_]/g, '\\$&')}%` : undefined;
    if (userType || hasCurrentAffiliation !== undefined || institutionalId || pattern) {
      const match: Parameters<typeof base.where>[0] = (row, fns) =>
        fns.and(
          ...(userType ? [fns.eq(row.tipoUsuario, userType)] : []),
          ...(hasCurrentAffiliation !== undefined
            ? [fns.eq(row.vinculacionVigente, hasCurrentAffiliation)] : []),
          ...(institutionalId ? [fns.eq(row.identificadorInstitucional, institutionalId)] : []),
          ...(pattern ? [fns.ilike(row.nombre, pattern)] : []),
        );
      base = base.where(match);
      count = count.where(match);
    }
    const runtime = this.runtime();
    const [rows, counts] = await Promise.all([
      runtime.query(
        base.orderBy((row) => row.id, { direction: 'asc' })
          .offset((filters.page - 1) * filters.limit)
          .limit(filters.limit)
          .build(),
      ),
      runtime.query(count.build()),
    ]);
    return {
      items: rows.map((row: any) => this.map(row)),
      total: Number(counts[0]?.total ?? 0),
      page: filters.page,
      limit: filters.limit,
    };
  }

  async getLoanEligibility(userId: string): Promise<LoanEligibility> {
    const user = await this.findById(userId);
    if (!user) throw new NotFoundException('Usuario no encontrado.');
    const institutionalBlock = await readInstitutionalBlock(this.prisma, this.runtime(), userId);
    const now = new Date();
    // Sólo candidatas pendientes; reutilizar estas filas para activeSanctions y la proyección.
    const rows = await this.runtime().query(
      this.prisma.sql.public.sanciones
        .select(
          'id',
          'usuarioId',
          'incumplimientoId',
          'reglaId',
          'versionReglaId',
          'estado',
          'fechaInicio',
          'fechaFin',
          'confianzaAnterior',
          'confianzaPosterior',
        )
        .where((row, fns) => fns.eq(row.usuarioId, userId))
        .where((row, fns) => fns.in(row.estado, ['ACTIVA', 'PROGRAMADA']))
        .build(),
    );
    const sanctions: Sanction[] = rows.map((row) => ({
      id: row.id,
      userId: row.usuarioId,
      violationId: row.incumplimientoId,
      ruleId: row.reglaId,
      ruleVersionId: row.versionReglaId,
      status: row.estado,
      startsAt: instantToDate(row.fechaInicio),
      endsAt: nullableInstantToDate(row.fechaFin),
      previousTrust: Number(row.confianzaAnterior),
      resultingTrust: Number(row.confianzaPosterior),
    }));
    const activeSanctions = sanctions
      .filter((sanction) => isEffectiveActiveSanction(sanction, now))
      .map((sanction) => ({
        ...sanction,
        status: effectiveSanctionStatus(sanction, now),
      }));
    // La conectividad depende de intervalos, no del tipo: no leer versiones de
    // sanciones futuras separadas por una brecha ni cuando no hay bloqueo actual.
    const contributingIds = new Set(
      projectEligibilitySuspension(sanctions, new Map(), now).sanctions.map(
        (sanction) => sanction.id,
      ),
    );
    const versionIds = [
      ...new Set(
        sanctions
          .filter((sanction) => contributingIds.has(sanction.id))
          .map((sanction) => sanction.ruleVersionId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const versions = versionIds.length
      ? await this.runtime().query(
          this.prisma.sql.public.versiones_regla
            .select('id', 'tipoSuspension')
            .where((row, fns) => fns.in(row.id, versionIds))
            .build(),
        )
      : [];
    const historicalTypes = new Map<string, SuspensionType | null>(
      versions.map((version) => [
        version.id,
        version.tipoSuspension === SuspensionType.TEMPORARY ||
        version.tipoSuspension === SuspensionType.INDEFINITE
          ? (version.tipoSuspension as SuspensionType)
          : null,
      ]),
    );
    const active = activeSanctions.length > 0;
    const reasons = [
      ...(user.hasCurrentAffiliation ? [] : ['VINCULACION_NO_VIGENTE']),
      ...(institutionalBlock.blocked ? ['BLOQUEO_INSTITUCIONAL'] : []),
      ...(active ? ['SANCION_ACTIVA'] : []),
      ...(deriveTrustLevel(user.trustPercentage) === 'CRITICO'
        ? ['CONFIANZA_INSUFICIENTE']
        : []),
    ];
    return {
      userId,
      institutionalBlock,
      enabled: reasons.length === 0,
      eligible: reasons.length === 0,
      reasons,
      hasCurrentAffiliation: user.hasCurrentAffiliation,
      institutionalType: user.userType,
      activeSanctions,
      suspension: projectEligibilitySuspension(sanctions, historicalTypes, now),
      trustPercentage: user.trustPercentage,
      trustLevel: deriveTrustLevel(user.trustPercentage),
    };
  }

  async getTrustProfile(userId: string): Promise<UserTrustProfile> {
    const user = await this.findById(userId);
    if (!user) throw new NotFoundException('Usuario no encontrado.');
    const sanctions = await this.listSanctions(userId);
    const now = new Date();
    return {
      userId,
      percentage: user.trustPercentage,
      level: deriveTrustLevel(user.trustPercentage),
      currentlyPenalized: sanctions.some((sanction) =>
        isEffectiveActiveSanction(sanction, now),
      ),
    };
  }

  async listSanctions(userId: string): Promise<Sanction[]> {
    const rows = await this.runtime().query(
      this.prisma.sql.public.sanciones
        .select(
          'id',
          'usuarioId',
          'incumplimientoId',
          'reglaId',
          'versionReglaId',
          'estado',
          'fechaInicio',
          'fechaFin',
          'confianzaAnterior',
          'confianzaPosterior',
        )
        .where((row, fns) => fns.eq(row.usuarioId, userId))
        .build(),
    );
    return rows.map((row: any) => {
      const startsAt = instantToDate(row.fechaInicio);
      const endsAt = nullableInstantToDate(row.fechaFin);
      return {
        id: row.id,
        userId: row.usuarioId,
        violationId: row.incumplimientoId,
        ruleId: row.reglaId,
        ruleVersionId: row.versionReglaId,
        status: effectiveSanctionStatus(
          { status: row.estado, startsAt, endsAt },
          new Date(),
        ),
        startsAt,
        endsAt,
        previousTrust: Number(row.confianzaAnterior),
        resultingTrust: Number(row.confianzaPosterior),
      };
    });
  }
}
