import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { param } from '@prisma/orm-postgres/relational-core/expression';
import { PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import {
  type ResourceTimelineReader, type TimelineQuery, type TimelineCopyState, type TimelineEvent,
  timelineConditions, timelineCopyStates, timelineIncidents, timelineInspectionConditions, timelineSeverities,
} from '../../../domain/repositories/resource-timeline.js';
import type { Page } from '../../../domain/repositories/loan-queries.js';

const text = (value: string | null) => param(value, { codecId: 'pg/text@1' });

// Returns a single row even for an empty or out-of-range page. All comparisons
// and cardinality decisions happen within one statement/snapshot.
export function resourceTimelineStatement(client: PrismaService['client'], resourceId: string, query: TimelineQuery) {
  return client.raw.sql`
    WITH input AS (
      SELECT ${text(resourceId)}::uuid AS resource_id, ${text(query.copyId ?? null)}::uuid AS copy_id,
        ${text(query.type ?? null)}::text AS event_type
    ), copies AS MATERIALIZED (
      SELECT e.id, e."codigoInventario"
      FROM public.ejemplares e, input x
      WHERE e."recursoId" = x.resource_id AND (x.copy_id IS NULL OR e.id = x.copy_id)
    ), reservations AS MATERIALIZED (
      SELECT r.id, r."ejemplarId", r."usuarioId", r."createdAt", r."fechaRecogida", r."fechaCancelacion", r.estado
      FROM copies e JOIN public.reservas r ON r."ejemplarId" = e.id
    ), loans AS MATERIALIZED (
      SELECT l.id, l."ejemplarId", l."usuarioId", r.id AS reservation_id, r."fechaRecogida"
      FROM copies e JOIN public.prestamos l ON l."ejemplarId" = e.id
      LEFT JOIN reservations r ON r.id = l."reservaId" AND r."ejemplarId" = e.id AND r."usuarioId" = l."usuarioId"
    ), audit_candidates AS (
      -- Not indexed by copy or loan in the current schema. Restrict by indexed
      -- action and prefilter candidate IDs before validating historical text.
      SELECT a.id, a.fecha, a.accion, a."usuarioId",
        CASE WHEN pg_catalog.pg_input_is_valid(a."datosNuevos", 'jsonb') THEN a."datosNuevos"::jsonb END AS payload
      FROM public.auditorias_usuario a, input x
      WHERE (a.accion IN ('INVENTARIO_EJEMPLAR_EDITADO', 'INVENTARIO_ESTADO_EDITADO', 'INVENTARIO_EJEMPLAR_DESACTIVADO')
        AND (x.event_type IS NULL OR x.event_type IN ('AJUSTE', 'REHABILITACION'))
        AND EXISTS (SELECT 1 FROM copies e WHERE strpos(lower(a."datosNuevos"), e.id::text) > 0))
      OR (a.accion = 'PRESTAMO_CERRADO'
        AND (x.event_type IS NULL OR x.event_type IN ('DEVOLUCION', 'INCIDENCIA'))
        AND EXISTS (SELECT 1 FROM loans l WHERE a."usuarioId" = l."usuarioId"
          AND strpos(lower(a."datosNuevos"), l.id::text) > 0
          AND NOT EXISTS (SELECT 1 FROM public.cierres_prestamo c WHERE c."prestamoId" = l.id)))
    ), audits AS NOT MATERIALIZED (
      SELECT * FROM audit_candidates WHERE jsonb_typeof(payload) = 'object'
    ), legacy_closures AS MATERIALIZED (
      -- Fallback for a closure snapshot recorded only in the audit. Same
      -- loan AND copy; never fall back to an audit of another transaction.
      SELECT DISTINCT ON (l.id) l.id AS loan_id, a.id, a.fecha,
        a.payload #>> '{closure,reason}' AS reason,
        a.payload #>> '{copy,condicionFisica}' AS condition,
        a.payload #>> '{closure,inspection,condition}' AS inspection_condition,
        (a.payload #> '{closure,inspection}') @? '$.parts[*] ? (@.received == false)' AS missing_parts
      FROM loans l JOIN audits a ON a.accion = 'PRESTAMO_CERRADO' AND a."usuarioId" = l."usuarioId"
        AND lower(a.payload->>'id') = l.id::text AND lower(a.payload #>> '{copy,id}') = l."ejemplarId"::text
        AND a.payload #>> '{closure,reason}' IN ('DEVOLUCION', 'PERDIDA', 'ROBO')
      WHERE NOT EXISTS (SELECT 1 FROM public.cierres_prestamo c WHERE c."prestamoId" = l.id)
      ORDER BY l.id, a.fecha DESC, a.id
    ), transitions AS MATERIALIZED (
      SELECT a.id, a.fecha, e.id AS copy_id, t.ordinality,
        CASE WHEN t.value #> '{verification,fitForLoan}' = 'true'::jsonb
          AND t.value #> '{verification,componentsComplete}' = 'true'::jsonb
          AND t.value #>> '{after,condicionFisica}' = 'APTO'
          AND t.value #>> '{before,condicionFisica}' IN ('DANADO', 'INCOMPLETO', 'DANADO_E_INCOMPLETO')
          THEN 'REHABILITACION' ELSE 'AJUSTE' END AS kind
      FROM audits a CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(a.payload->'copyTransitions') = 'array'
          THEN a.payload->'copyTransitions' ELSE '[]'::jsonb END
      ) WITH ORDINALITY t(value, ordinality)
      JOIN copies e ON lower(t.value->>'copyId') = e.id::text
      WHERE a.accion <> 'PRESTAMO_CERRADO'
        AND (t.value #>> '{before,estado}' IS DISTINCT FROM t.value #>> '{after,estado}'
          OR t.value #>> '{before,condicionFisica}' IS DISTINCT FROM t.value #>> '{after,condicionFisica}'
          OR t.value #>> '{before,habilitado}' IS DISTINCT FROM t.value #>> '{after,habilitado}')
    ), outcomes AS MATERIALIZED (
      SELECT l.id AS loan_id, l."ejemplarId" AS copy_id, d.id AS return_id, c.id AS closure_id,
        a.id AS audit_id, COALESCE(d.fecha, c."fechaEfectiva", a.fecha) AS at,
        source.reason,
        CASE WHEN lower(c.resultado #>> '{copy,id}') = l."ejemplarId"::text THEN c.resultado #>> '{copy,condicionFisica}'
          ELSE a.condition END AS condition,
        COALESCE(source.inspection->>'condition', a.inspection_condition) AS inspection_condition,
        COALESCE(source.inspection @? '$.parts[*] ? (@.received == false)', a.missing_parts) AS missing_parts
      FROM loans l CROSS JOIN input x
      LEFT JOIN public.devoluciones d ON d."prestamoId" = l.id
      LEFT JOIN public.cierres_prestamo c ON c."prestamoId" = l.id
      LEFT JOIN legacy_closures a ON a.loan_id = l.id
      CROSS JOIN LATERAL (SELECT COALESCE(c.contexto->>'reason', c.resultado #>> '{closure,reason}', a.reason) AS reason,
        COALESCE(c.inspeccion, c.resultado #> '{closure,inspection}') AS inspection) source
      WHERE (x.event_type IS NULL OR x.event_type IN ('DEVOLUCION', 'INCIDENCIA'))
        AND (d.id IS NOT NULL OR source.reason IN ('PERDIDA', 'ROBO'))
    ), episodes AS MATERIALIZED (
      SELECT i.id, i."prestamoId" AS loan_id, l."ejemplarId" AS copy_id, i.fecha, i.origen
      FROM loans l JOIN public.incumplimientos i ON i."prestamoId" = l.id, input x
      WHERE i.origen IN ('DANO', 'PERDIDA') AND (x.event_type IS NULL OR x.event_type IN ('DEVOLUCION', 'INCIDENCIA'))
    ), closing_facts AS (
      SELECT o.*, ep.id AS episode_id,
        CASE WHEN o.return_id IS NULL THEN o.reason
          WHEN o.condition IN ('DANADO', 'DANADO_E_INCOMPLETO') OR o.inspection_condition = 'DANADO' THEN 'DANO'
          WHEN o.condition = 'INCOMPLETO' OR o.missing_parts THEN 'FALTANTE'
          WHEN ep.id IS NOT NULL THEN 'DANO' END AS incident
      FROM outcomes o LEFT JOIN episodes ep ON ep.loan_id = o.loan_id
        AND ep.origen = CASE WHEN o.return_id IS NOT NULL THEN 'DANO' ELSE 'PERDIDA' END
    ), facts AS (
      SELECT 'RESERVA' AS kind, 'reserva' AS origin, r.id AS source_id, 0::bigint AS ordinal,
        r."createdAt" AS at, r."ejemplarId" AS copy_id, r.id AS reservation_id, NULL::uuid AS loan_id,
        NULL::uuid AS return_id, NULL::uuid AS closure_id, NULL::uuid AS audit_id, NULL::uuid AS episode_id, NULL::text AS incident
      FROM reservations r
      UNION ALL
      SELECT CASE WHEN r.estado = 'CANCELADA' THEN 'CANCELACION' ELSE 'VENCIMIENTO' END,
        'reserva', r.id, 0, r."fechaCancelacion", r."ejemplarId", r.id, NULL, NULL, NULL, NULL, NULL, NULL
      FROM reservations r WHERE r.estado IN ('CANCELADA', 'VENCIDA') AND r."fechaCancelacion" IS NOT NULL
      UNION ALL
      SELECT 'ENTREGA', 'prestamo', l.id, 0, l."fechaRecogida",
        l."ejemplarId", l.reservation_id, l.id, NULL, NULL, NULL, NULL, NULL
      FROM loans l WHERE l."fechaRecogida" IS NOT NULL
      UNION ALL
      SELECT 'ENTREGA', 'reserva', r.id, 0, r."fechaRecogida", r."ejemplarId", r.id, NULL, NULL, NULL, NULL, NULL, NULL
      FROM reservations r WHERE r."fechaRecogida" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM loans l WHERE l.reservation_id = r.id)
      UNION ALL
      SELECT CASE WHEN o.return_id IS NOT NULL THEN 'DEVOLUCION' ELSE 'INCIDENCIA' END,
        'prestamo', o.loan_id, 0, o.at, o.copy_id, l.reservation_id, o.loan_id,
        o.return_id, o.closure_id, o.audit_id, o.episode_id, o.incident
      FROM closing_facts o JOIN loans l ON l.id = o.loan_id
      UNION ALL
      SELECT 'INCIDENCIA', 'incumplimiento', ep.id, 0, ep.fecha, ep.copy_id, l.reservation_id,
        ep.loan_id, NULL, NULL, NULL, ep.id, CASE WHEN ep.origen = 'PERDIDA' THEN 'PERDIDA_O_ROBO' ELSE ep.origen END
      FROM episodes ep JOIN loans l ON l.id = ep.loan_id
      WHERE NOT EXISTS (SELECT 1 FROM closing_facts o WHERE o.episode_id = ep.id)
      UNION ALL
      SELECT t.kind, 'auditoria', t.id, t.ordinality, t.fecha, t.copy_id, NULL, NULL, NULL, NULL, t.id, NULL, NULL
      FROM transitions t
    ), filtered AS MATERIALIZED (
      SELECT f.* FROM facts f, input x
      WHERE x.event_type IS NULL OR f.kind = x.event_type OR (x.event_type = 'INCIDENCIA' AND f.incident IS NOT NULL)
    ), page AS MATERIALIZED (
      SELECT * FROM filtered ORDER BY at DESC, kind, origin, source_id, ordinal
      LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}
    ), details AS (
      SELECT p.*, jsonb_strip_nulls(jsonb_build_object(
        'id', concat(p.kind, ':', p.origin, ':', p.source_id, ':', p.ordinal),
        'type', p.kind, 'at', p.at, 'copyId', p.copy_id,
        'copyCode', COALESCE(
          CASE WHEN jsonb_typeof(t.value #> '{after,codigoInventario}') = 'string' THEN NULLIF(t.value #>> '{after,codigoInventario}', '') END,
          CASE WHEN jsonb_typeof(t.value #> '{before,codigoInventario}') = 'string' THEN NULLIF(t.value #>> '{before,codigoInventario}', '') END,
          e."codigoInventario"),
        'holder', holder.nombre, 'responsible', actor.nombre,
        'requestedAt', CASE WHEN p.kind = 'RESERVA' THEN r."fechaSolicitada" END,
        'pickupDeadline', CASE WHEN p.kind IN ('RESERVA', 'VENCIMIENTO', 'CANCELACION') THEN r."fechaLimiteRecogida" END,
        'dueAt', CASE WHEN p.kind = 'ENTREGA' THEN l."fechaFin" END,
        'checkedAt', i."checkedAt",
        'condition', CASE WHEN lower(c.resultado #>> '{copy,id}') = p.copy_id::text THEN c.resultado #>> '{copy,condicionFisica}'
          ELSE CASE WHEN p.origin <> 'auditoria' THEN a.payload #>> '{copy,condicionFisica}' END END,
        'inspectionCondition', final.inspection->>'condition', 'severity', final.inspection->>'damageSeverity',
        'observation', COALESCE(d.observacion, CASE WHEN p.kind IN ('CANCELACION', 'VENCIMIENTO') THEN r."motivoCancelacion" END,
          CASE WHEN jsonb_typeof(t.value #> '{verification,reason}') = 'string' THEN t.value #>> '{verification,reason}' END,
          CASE WHEN p.origin = 'auditoria' THEN audit.motivo END, loss.note),
        'inspectionNote', CASE WHEN jsonb_typeof(final.inspection->'description') = 'string' THEN final.inspection->>'description' END,
        'incident', CASE WHEN p.incident = 'PERDIDA_O_ROBO' AND loss.condition = 'ROBADO' THEN 'ROBO'
          WHEN p.incident = 'PERDIDA_O_ROBO' AND loss.condition = 'PERDIDO' THEN 'PERDIDA' ELSE p.incident END,
        'before', CASE WHEN p.origin = 'auditoria' THEN jsonb_build_object('status', t.value #> '{before,estado}',
          'condition', t.value #> '{before,condicionFisica}', 'enabled', t.value #> '{before,habilitado}') END,
        'after', CASE WHEN p.origin = 'auditoria' THEN jsonb_build_object('status', t.value #> '{after,estado}',
          'condition', t.value #> '{after,condicionFisica}', 'enabled', t.value #> '{after,habilitado}') END,
        'references', jsonb_build_object('reservationId', p.reservation_id, 'loanId', p.loan_id,
          'returnId', p.return_id, 'closureId', p.closure_id, 'episodeId', p.episode_id, 'inspectionId', i.id)
      )) AS item
      FROM page p JOIN copies e ON e.id = p.copy_id
      LEFT JOIN public.reservas r ON r.id = p.reservation_id
      LEFT JOIN public.prestamos l ON l.id = p.loan_id
      LEFT JOIN public.devoluciones d ON d.id = p.return_id
      LEFT JOIN public.cierres_prestamo c ON c.id = p.closure_id
      LEFT JOIN public.inspecciones_devolucion i ON i."prestamoId" = p.loan_id AND p.return_id IS NOT NULL
      LEFT JOIN public.auditorias_usuario audit ON audit.id = p.audit_id
      CROSS JOIN LATERAL (SELECT CASE WHEN pg_catalog.pg_input_is_valid(audit."datosNuevos", 'jsonb')
        THEN audit."datosNuevos"::jsonb END AS payload) a
      LEFT JOIN LATERAL (SELECT (a.payload->'copyTransitions')->((p.ordinal - 1)::int) AS value WHERE p.origin = 'auditoria') t ON true
      LEFT JOIN LATERAL (
        SELECT j.contexto #>> '{loss,reason}' AS note, j.contexto #>> '{loss,condition}' AS condition
        FROM public.ajustes_incumplimiento j
        WHERE p.incident IN ('PERDIDA', 'ROBO', 'PERDIDA_O_ROBO') AND j."incumplimientoId" = p.episode_id
          AND j.contexto->>'source' = 'CLOSURE' AND lower(j.contexto->>'loanId') = p.loan_id::text
          AND j.contexto->>'origin' = 'PERDIDA' AND jsonb_typeof(j.contexto #> '{loss,reason}') = 'string'
        ORDER BY j."fechaEfectiva", j.id LIMIT 1
      ) loss ON true
      CROSS JOIN LATERAL (SELECT COALESCE(c.inspeccion, c.resultado #> '{closure,inspection}', a.payload #> '{closure,inspection}') AS inspection,
        COALESCE(c.actor->>'userId', a.payload #>> '{actor,userId}', a.payload #>> '{closure,actorUserId}') AS actor_id) final
      LEFT JOIN public.usuarios holder ON holder.id = COALESCE(l."usuarioId", r."usuarioId")
      LEFT JOIN public.usuarios actor ON actor.id = CASE
        WHEN final.actor_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN final.actor_id::uuid
        WHEN p.origin = 'auditoria' THEN audit."usuarioId" END
    )
    SELECT (EXISTS (SELECT 1 FROM public.recursos r WHERE r.id = x.resource_id))::text AS "resourceExists",
      (x.copy_id IS NULL OR EXISTS (SELECT 1 FROM copies))::text AS "copyMatches",
      (SELECT count(*)::text FROM filtered) AS total,
      (SELECT COALESCE(jsonb_agg(d.item ORDER BY d.at DESC, d.kind, d.origin, d.source_id, d.ordinal), '[]'::jsonb)::text FROM details d) AS items
    FROM input x
  `.returnsRow({ resourceExists: 'pg/text@1', copyMatches: 'pg/text@1', total: 'pg/text@1', items: 'pg/text@1' }).build();
}

function oneOf<T extends string>(value: unknown, values: readonly T[]): T | undefined {
  return values.find(candidate => candidate === value);
}

function copyState(value?: TimelineCopyState): TimelineCopyState | undefined {
  const status = oneOf(value?.status, timelineCopyStates);
  const condition = oneOf(value?.condition, timelineConditions);
  const enabled = typeof value?.enabled === 'boolean' ? value.enabled : undefined;
  return status || condition || enabled !== undefined ? { status, condition, enabled } : undefined;
}

export function decodeTimelineItems(items: string): TimelineEvent[] {
  const rows: TimelineEvent[] = JSON.parse(items);
  return rows.map(row => ({
    ...row, at: new Date(row.at).toISOString(),
    condition: oneOf(row.condition, timelineConditions),
    inspectionCondition: oneOf(row.inspectionCondition, timelineInspectionConditions),
    incident: oneOf(row.incident, timelineIncidents), severity: oneOf(row.severity, timelineSeverities),
    before: copyState(row.before), after: copyState(row.after),
    references: row.references && Object.keys(row.references).length ? row.references : undefined,
  }));
}

function isUnsupportedSchema(error: unknown): boolean {
  for (let current = error; current && typeof current === 'object';) {
    const { code, sqlState, cause } = current as { code?: string; sqlState?: string; cause?: unknown };
    if ([code, sqlState].some(state => state === '42883' || state === '42703' || state === '42P01')) return true;
    if (cause === current) break;
    current = cause;
  }
  return false;
}

@Injectable()
export class PrismaResourceTimeline implements ResourceTimelineReader {
  constructor(private readonly prisma: PrismaService) {}

  async list(resourceId: string, query: TimelineQuery): Promise<Page<TimelineEvent>> {
    const client = this.prisma.client;
    try {
      const [row] = await client.runtime().query(resourceTimelineStatement(client, resourceId, query));
      if (row?.resourceExists !== 'true') throw new NotFoundException('Recurso no encontrado.');
      if (row.copyMatches !== 'true') throw new NotFoundException('Ejemplar no encontrado en este recurso.');
      return { total: Number(row.total), page: query.page, limit: query.limit, items: decodeTimelineItems(row.items) };
    } catch (error) {
      if (isUnsupportedSchema(error))
        throw new ServiceUnavailableException('El historial unificado no está disponible con el esquema o la versión de PostgreSQL actuales.');
      throw error;
    }
  }
}
