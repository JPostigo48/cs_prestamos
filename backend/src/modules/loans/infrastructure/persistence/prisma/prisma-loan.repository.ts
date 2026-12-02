import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import { instantToDate } from '../../../../../shared/infrastructure/prisma/instant-to-date.js';
import { Temporal } from 'temporal-polyfill/full';
import type {
  Loan,
  ReturnChecklist,
} from '../../../domain/entities/loan.js';
import type {
  Page,
  ResourceHistoryQuery,
  SaveReturnChecklistData,
} from '../../../domain/repositories/loan-queries.js';
import { inspectionParts } from '../../../domain/entities/return-inspection.js';
import {
  LoanRepository,
} from '../../../domain/repositories/loan.repository.js';

import { PrismaLoanClosure } from './prisma-loan-closure.js';
import { restoreClosedLoan, type CloseLoanData } from '../../../domain/entities/loan-closure.js';
import type { KnownSchemaCapabilities } from '../../../../../shared/infrastructure/prisma/schema-capabilities.js';
import type { CopyHistoryEvent } from '../../../domain/entities/copy-history.js';
import { param } from '@prisma/orm-postgres/relational-core/expression';

@Injectable()
export class PrismaLoanRepository implements LoanRepository {
  constructor(private readonly prisma: PrismaService) {}

  private runtime() {
    return this.prisma.client.runtime();
  }

  private instant(value: Date) {
    return Temporal.Instant.from(value.toISOString());
  }

  private map(row: any, returned: any = null): Loan {
    return {
      id: row.id,
      userId: row.usuarioId,
      copyId: row.ejemplarId,
      startsAt: instantToDate(row.fechaInicio),
      endsAt: instantToDate(row.fechaFin),
      status: row.estado,
      configurationSnapshot: row.configurationSnapshot ?? null,
      returnChecklist: null,
      closure: null, consequences: [], reward: null, copy: null, cancelledReservationIds: [],
      return: returned
        ? {
            id: returned.id,
            loanId: returned.prestamoId,
            returnedAt: instantToDate(returned.fecha),
            observation: returned.observacion,
          }
        : null,
    };
  }

  private loanSelect() {
    return this.prisma.sql.public.prestamos.select(
      'id',
      'usuarioId',
      'ejemplarId',
      'fechaInicio',
      'fechaFin',
      'estado',
      'configurationSnapshot',
    );
  }

  private async withReturns(rows: any[]): Promise<Loan[]> {
    const read = (snapshot: KnownSchemaCapabilities) => this.readReturns(rows, snapshot);
    return this.prisma.schemaCapabilities.read('loanClosure', 'loans.read', read, read);
  }

  private async readReturns(rows: any[], snapshot: KnownSchemaCapabilities): Promise<Loan[]> {
    // Read only the actual columns required, independent of write constraints.
    const closureHistoryAvailable = ['prestamoId', 'resultado'].every(
      (name) => snapshot.capabilities[`column:cierres_prestamo.${name}`] === true,
    );
    return Promise.all(
      rows.map(async (row) => {
        const closed = closureHistoryAvailable ? await this.runtime().query(
          this.prisma.sql.public.cierres_prestamo.select('resultado')
            .where((r, f) => f.eq(r.prestamoId, row.id)).limit(1).build(),
        ) : [];
        const closureHistory = closureHistoryAvailable ? 'AVAILABLE' : 'UNAVAILABLE';
        if (closed[0]) return { ...restoreClosedLoan(closed[0].resultado), closureHistory };
        const returns = await this.runtime().query(
          this.prisma.sql.public.devoluciones
            .select('id', 'prestamoId', 'fecha', 'observacion')
            .where((item, fns) => fns.eq(item.prestamoId, row.id))
            .limit(1)
            .build(),
        );
        const inspections = await this.runtime().query(
          this.checklistSelect()
            .where((item, fns) => fns.eq(item.prestamoId, row.id))
            .limit(1)
            .build(),
        );
        return {
          ...this.map(row, returns[0] ?? null),
          closureHistory,
          returnChecklist: inspections[0]
            ? this.mapChecklist(inspections[0])
            : null,
        };
      }),
    );
  }

  private checklistSelect() {
    return this.prisma.sql.public.inspecciones_devolucion.select(
      'id',
      'prestamoId',
      'actorId',
      'checkedAt',
      'configurationSnapshot',
      'parts',
    );
  }

  private mapChecklist(row: any): ReturnChecklist {
    return {
      id: row.id,
      loanId: row.prestamoId,
      actorId: row.actorId,
      checkedAt: instantToDate(row.checkedAt),
      configurationSnapshot: row.configurationSnapshot ?? null,
      parts: row.parts,
    };
  }

  async findCopyHistory(resourceId: string, query: { page: number; limit: number; copyId?: string }): Promise<Page<CopyHistoryEvent>> {
    const resource = await this.runtime().query(this.prisma.sql.public.recursos.select('id')
      .where((r, f) => f.eq(r.id, resourceId)).limit(1).build());
    if (!resource[0]) throw new NotFoundException('Recurso no encontrado.');
    if (query.copyId) {
      const copyId = query.copyId;
      const copy = await this.runtime().query(this.prisma.sql.public.ejemplares.select('id')
        .where((r, f) => f.and(f.eq(r.id, copyId), f.eq(r.recursoId, resourceId))).limit(1).build());
      if (!copy[0]) throw new NotFoundException('Ejemplar no encontrado en este recurso.');
    }
    // PostgreSQL anterior a 16 no tiene IS JSON. Reducir candidatos por ID en SQL y
    // validar el texto antes de pasarlo como jsonb; nunca castear texto histórico inválido.
    // No se leen observaciones ajenas ni auditorías sin referencia al ejemplar solicitado.
    const text = (value: string | null) => param(value, { codecId: 'pg/text@1' });
    const candidates = await this.runtime().query(this.prisma.client.raw.sql`
      SELECT a.id::text AS id, a.fecha::text AS fecha, a.accion, a."datosNuevos" AS payload, a.motivo
      FROM public.auditorias_usuario a
      WHERE a.accion IN ('INVENTARIO_EJEMPLAR_EDITADO', 'INVENTARIO_ESTADO_EDITADO',
                         'INVENTARIO_EJEMPLAR_DESACTIVADO', 'INVENTARIO_OBSERVACION_CREADA')
        AND a."datosNuevos" IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.ejemplares e WHERE e."recursoId" = ${resourceId}::uuid
          AND (${text(query.copyId ?? null)}::text IS NULL OR e.id = ${text(query.copyId ?? null)}::uuid)
          AND (strpos(a."datosNuevos", e.id::text) > 0 OR EXISTS (
            SELECT 1 FROM public.observaciones_ejemplar o WHERE o."ejemplarId" = e.id
              AND strpos(a."datosNuevos", o.id::text) > 0)))
    `.returnsRow({ id: 'pg/text@1', fecha: 'pg/text@1', accion: 'pg/text@1', payload: 'pg/text@1', motivo: 'pg/text@1' }).build());
    const valid = candidates.flatMap((audit) => {
      try {
        const payload: unknown = typeof audit.payload === 'string' ? JSON.parse(audit.payload) : audit.payload;
        return payload && typeof payload === 'object' && !Array.isArray(payload)
          ? [{ id: audit.id, fecha: audit.fecha, accion: audit.accion, motivo: audit.motivo, payload }] : [];
      } catch { return []; }
    });
    const snapshot = await this.runtime().query(this.prisma.client.raw.sql`
      WITH scoped AS (
        SELECT e.id, e."codigoInventario" FROM public.ejemplares e
        WHERE e."recursoId" = ${resourceId}::uuid
          AND (${text(query.copyId ?? null)}::text IS NULL OR e.id = ${text(query.copyId ?? null)}::uuid)
      ), audits AS (
        SELECT * FROM jsonb_to_recordset(${text(JSON.stringify(valid))}::jsonb)
          AS a(id text, fecha timestamptz, accion text, motivo text, payload jsonb)
      ), events AS (
        SELECT a.id, a.fecha AS at, e.id::text AS "copyId", e."codigoInventario" AS "copyCode",
          a.accion AS action, t.value->'before'->>'estado' AS "beforeStatus",
          t.value->'before'->>'condicionFisica' AS "beforeCondition",
          t.value->'after'->>'estado' AS "afterStatus",
          t.value->'after'->>'condicionFisica' AS "afterCondition",
          a.payload->'actor'->>'userId' AS "actorId",
          COALESCE(t.value->'verification'->>'reason', a.motivo) AS observation,
          t.ordinality::bigint AS ordinal
        FROM audits a CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(a.payload->'copyTransitions') = 'array'
            THEN a.payload->'copyTransitions' ELSE '[]'::jsonb END) WITH ORDINALITY AS t(value, ordinality)
        JOIN scoped e ON t.value->>'copyId' = e.id::text
        UNION ALL
        SELECT o.id::text, o.fecha, e.id::text, e."codigoInventario",
          'INVENTARIO_OBSERVACION_CREADA', NULL, NULL, NULL, NULL,
          (SELECT a.payload->'actor'->>'userId' FROM audits a
            WHERE a.accion = 'INVENTARIO_OBSERVACION_CREADA' AND a.payload->'result'->>'id' = o.id::text
            ORDER BY a.fecha DESC, a.id ASC LIMIT 1), o.descripcion, 0::bigint
        FROM public.observaciones_ejemplar o JOIN scoped e ON o."ejemplarId" = e.id
      ), page AS (
        SELECT * FROM events ORDER BY at DESC, id ASC, "copyId" ASC, ordinal ASC
        LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}
      )
      SELECT (SELECT count(*) FROM events)::text AS total,
        COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.at DESC, p.id ASC, p."copyId" ASC, p.ordinal ASC)
          FROM page p), '[]'::jsonb)::text AS items
    `.returnsRow({ total: 'pg/text@1', items: 'pg/text@1' }).build());
    const rows = JSON.parse(snapshot[0]?.items ?? '[]') as Array<{
      id: string; at: string; copyId: string; copyCode: string | null; action: string;
      beforeStatus: string | null; beforeCondition: string | null; afterStatus: string | null;
      afterCondition: string | null; actorId: string | null; observation: string | null;
    }>;
    const page = rows.map((row) => ({ id: row.id, at: new Date(row.at), copyId: row.copyId,
      copyCode: row.copyCode, action: row.action,
      before: { status: row.beforeStatus, condition: row.beforeCondition },
      after: { status: row.afterStatus, condition: row.afterCondition },
      actorId: row.actorId, actorName: null, observation: row.observation }));
    const actorIds = [...new Set(page.map((event) => event.actorId).filter((id): id is string => !!id))];
    // Comparar como texto: un actor malformado en una auditoría antigua no debe
    // lanzar un cast a uuid ni impedir que se lea el historial del ejemplar.
    const actors = actorIds.length ? await this.runtime().query(this.prisma.client.raw.sql`
      SELECT id::text AS id, nombre FROM public.usuarios
      WHERE id::text IN (SELECT value FROM jsonb_array_elements_text(${text(JSON.stringify(actorIds))}::jsonb))
    `.returnsRow({ id: 'pg/text@1', nombre: 'pg/text@1' }).build()) : [];
    const names = new Map(actors.map((actor: any) => [actor.id, actor.nombre]));
    return { items: page.map(({ actorId, ...event }) => ({ ...event, actorName: actorId ? names.get(actorId) ?? null : null })),
      total: Number(snapshot[0]?.total ?? 0), page: query.page, limit: query.limit };
  }

  private async resourceHistoryRows(rows: any[]): Promise<Loan[]> {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const snapshot = await this.prisma.schemaCapabilities.read('loanClosure', 'loans.read', async (s) => s, async (s) => s);
    const closureHistoryAvailable = ['prestamoId', 'resultado'].every(
      (name) => snapshot.capabilities[`column:cierres_prestamo.${name}`] === true,
    );
    const [closed, returns, inspections, copies, holders] = await Promise.all([
      closureHistoryAvailable ? this.runtime().query(this.prisma.sql.public.cierres_prestamo
        .select('prestamoId', 'resultado').where((r, f) => f.in(r.prestamoId, ids)).build()) : Promise.resolve([]),
      this.runtime().query(this.prisma.sql.public.devoluciones.select('id', 'prestamoId', 'fecha', 'observacion')
        .where((r, f) => f.in(r.prestamoId, ids)).build()),
      this.runtime().query(this.checklistSelect().where((r, f) => f.in(r.prestamoId, ids)).build()),
      this.runtime().query(this.prisma.sql.public.ejemplares.select('id', 'codigoInventario')
        .where((r, f) => f.in(r.id, [...new Set(rows.map((row) => row.ejemplarId))])).build()),
      this.runtime().query(this.prisma.sql.public.usuarios.select('id', 'nombre', 'identificadorInstitucional')
        .where((r, f) => f.in(r.id, [...new Set(rows.map((row) => row.usuarioId))])).build()),
    ]);
    const closedById = new Map(closed.map((row: any) => [row.prestamoId, row]));
    const returnsById = new Map(returns.map((row: any) => [row.prestamoId, row]));
    const inspectionsById = new Map(inspections.map((row: any) => [row.prestamoId, row]));
    const codes = new Map(copies.map((row: any) => [row.id, row.codigoInventario]));
    const people = new Map(holders.map((row: any) => [row.id, row]));
    const actorIds = [...new Set(closed.map((row: any) => (row.resultado as Loan)?.closure?.actorUserId).filter(Boolean))] as string[];
    const actors = actorIds.length ? await this.runtime().query(this.prisma.sql.public.usuarios.select('id', 'nombre')
      .where((r, f) => f.in(r.id, actorIds)).build()) : [];
    const actorNames = new Map(actors.map((actor: any) => [actor.id, actor.nombre]));
    return rows.map((row) => {
      const closedRow = closedById.get(row.id);
      const loan = closedRow ? restoreClosedLoan(closedRow.resultado) : {
        ...this.map(row, returnsById.get(row.id)),
        returnChecklist: inspectionsById.has(row.id) ? this.mapChecklist(inspectionsById.get(row.id)) : null,
      };
      const holder = people.get(row.usuarioId);
      return {
        ...loan,
        closureHistory: closureHistoryAvailable ? 'AVAILABLE' as const : 'UNAVAILABLE' as const,
        staffHistory: {
          holderName: holder?.nombre ?? null,
          holderCui: holder?.identificadorInstitucional ?? null,
          copyCode: codes.get(row.ejemplarId) ?? null,
          actorName: loan.closure?.actorUserId ? actorNames.get(loan.closure.actorUserId) ?? null : null,
        },
      };
    });
  }

  async findResourceHistory(
    resourceId: string,
    query: ResourceHistoryQuery,
  ): Promise<Page<Loan>> {
    const resources = await this.runtime().query(
      this.prisma.sql.public.recursos
        .select('id')
        .where((r, f) => f.eq(r.id, resourceId))
        .limit(1)
        .build(),
    );
    if (!resources[0]) throw new NotFoundException('Recurso no encontrado.');
    const copies = await this.runtime().query(
      this.prisma.sql.public.ejemplares
        .select('id')
        .where((r, f) => f.eq(r.recursoId, resourceId))
        .build(),
    );
    if (query.copyId && !copies.some((copy) => copy.id === query.copyId))
      throw new NotFoundException('Ejemplar no encontrado en este recurso.');
    const scopedCopies = query.copyId ? copies.filter((copy) => copy.id === query.copyId) : copies;
    if (!copies.length)
      return { items: [], total: 0, page: query.page, limit: query.limit };
    const filter = (base: ReturnType<PrismaLoanRepository['loanSelect']>) =>
      base.where((r, f) =>
        f.and(
          f.in(
            r.ejemplarId,
             scopedCopies.map((c) => c.id),
          ),
          ...(query.status ? [f.eq(r.estado, query.status)] : []),
        ),
      );
    const counts = await this.runtime().query(
      this.prisma.sql.public.prestamos
        .select((_r, f) => ({ total: f.count() }))
        .where((r, f) =>
          f.and(
            f.in(
              r.ejemplarId,
               scopedCopies.map((c) => c.id),
            ),
            ...(query.status ? [f.eq(r.estado, query.status)] : []),
          ),
        )
        .build(),
    );
    const rows = await this.runtime().query(
      filter(this.loanSelect())
        .orderBy((r) => r.fechaInicio, { direction: 'desc' })
        .orderBy((r) => r.id, { direction: 'asc' })
        .limit(query.limit)
        .offset((query.page - 1) * query.limit)
        .build(),
    );
    return {
       items: await this.resourceHistoryRows(rows),
      total: Number(counts[0]?.total ?? 0),
      page: query.page,
      limit: query.limit,
    };
  }

  async saveReturnChecklist(
    data: SaveReturnChecklistData,
  ): Promise<ReturnChecklist> {
    return this.prisma.client.transaction(async (tx) => {
      // Bloqueo compartido con devolución. No cambia el estado ni el ejemplar.
      const rows = await tx.query(
        this.prisma.sql.public.prestamos
          .update({ updatedAt: Temporal.Now.instant() })
          .where((r, f) => f.eq(r.id, data.loanId))
          .returning('id', 'estado', 'fechaInicio', 'configurationSnapshot')
          .build(),
      );
      const loan = rows[0];
      if (!loan) throw new NotFoundException('Préstamo no encontrado.');
      const parts = inspectionParts(
        (loan.configurationSnapshot as Loan['configurationSnapshot']) ?? null,
        data.parts,
      );
      const previous = await tx.query(
        this.checklistSelect()
          .where((r, f) => f.eq(r.prestamoId, data.loanId))
          .limit(1)
          .build(),
      );
      if (previous[0]) {
        const existing = this.mapChecklist(previous[0]);
        if (JSON.stringify(existing.parts) !== JSON.stringify(parts))
          throw new ConflictException(
            'La inspección es inmutable; ya existe otra captura.',
          );
        return existing; // Reintento incluso después de devolver: sin doble efecto.
      }
      if (loan.estado !== 'ACTIVO')
        throw new ConflictException('Solo se inspeccionan préstamos activos.');
      if (
        !Number.isFinite(data.checkedAt.getTime()) ||
        data.checkedAt < instantToDate(loan.fechaInicio) ||
        data.checkedAt.getTime() > Date.now()
      )
        throw new ConflictException(
          'La inspección debe estar entre el inicio del préstamo y la hora actual.',
        );
      const inserted = await tx.query(
        this.prisma.sql.public.inspecciones_devolucion
          .insert([
            {
              prestamoId: data.loanId,
              actorId: data.actorId,
              checkedAt: this.instant(data.checkedAt),
              configurationSnapshot: loan.configurationSnapshot ?? null,
              parts: parts.map((p) => ({ ...p })),
            },
          ])
          .returning(
            'id',
            'prestamoId',
            'actorId',
            'checkedAt',
            'configurationSnapshot',
            'parts',
          )
          .build(),
      );
      return this.mapChecklist(inserted[0]);
    });
  }

  async findById(loanId: string): Promise<Loan | null> {
    const rows = await this.runtime().query(
      this.loanSelect()
        .where((row, fns) => fns.eq(row.id, loanId))
        .limit(1)
        .build(),
    );
    return rows[0] ? (await this.withReturns(rows))[0] : null;
  }

  async findActive(): Promise<Loan[]> {
    const rows = await this.runtime().query(
      this.loanSelect()
        .where((row, fns) => fns.eq(row.estado, 'ACTIVO'))
        .build(),
    );
    return this.withReturns(rows);
  }

  async findByUserId(userId: string): Promise<Loan[]> {
    const rows = await this.runtime().query(
      this.loanSelect()
        .where((row, fns) => fns.eq(row.usuarioId, userId))
        .build(),
    );
    return this.withReturns(rows);
  }

  async findOverdue(at: Date): Promise<Loan[]> {
    const rows = await this.runtime().query(
      this.loanSelect()
        .where((row, f) => f.eq(row.estado, 'ACTIVO'))
        .where((row, f) => f.lt(row.fechaFin, this.instant(at)))
        .build(),
    );
    return this.withReturns(rows);
  }

  async hasOverlappingLoan(
    copyId: string,
    startsAt: Date,
    endsAt: Date,
  ): Promise<boolean> {
    const rows = await this.runtime().query(
      this.prisma.sql.public.prestamos.select('id')
        .where((row, fns) => fns.eq(row.ejemplarId, copyId))
        .where((row, fns) => fns.in(row.estado, ['ACTIVO', 'PLANIFICADO']))
        .where((row, fns) => fns.lt(row.fechaInicio, this.instant(endsAt)))
        .where((row, fns) => fns.gt(row.fechaFin, this.instant(startsAt)))
        .limit(1)
        .build(),
    );
    return rows.length > 0;
  }

  closeLoan(data: CloseLoanData): Promise<Loan> {
    return new PrismaLoanClosure(this.prisma).close(data);
  }

  readReturnPolicy(loanId: string) {
    return new PrismaLoanClosure(this.prisma).readReturnPolicy(loanId);
  }
}
