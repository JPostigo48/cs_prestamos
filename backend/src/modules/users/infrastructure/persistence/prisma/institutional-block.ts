import { Temporal } from 'temporal-polyfill/full';
import type { PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import type { AuditActor } from '../../../../../shared/application/audit-actor.js';
import { instantToDate } from '../../../../../shared/infrastructure/prisma/instant-to-date.js';
import type { BlockReason, InstitutionalBlock } from '../../../domain/institutional-block.js';
type Runtime = Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>;

/** El último evento institucional auditado es la proyección vigente; no altera sanciones ni vinculación. */
export async function readInstitutionalBlock(prisma: PrismaService, tx: Runtime, userId: string, at?: Date): Promise<InstitutionalBlock> {
  let query = prisma.sql.public.auditorias_usuario
    .select('accion', 'fecha', 'datosNuevos')
    .where((r, f) => f.eq(r.usuarioId, userId))
    .where((r, f) => f.in(r.accion, ['BLOQUEO_INSTITUCIONAL_APLICADO', 'BLOQUEO_INSTITUCIONAL_LEVANTADO']));
  if (at) query = query.where((r, f) => f.lte(r.fecha, Temporal.Instant.from(at.toISOString())));
  const rows = await tx.query(query.orderBy(r => r.fecha, { direction: 'desc' }).limit(1).build());
  if (!rows[0]) return { blocked: false, reason: null, justification: null, actor: null, startedAt: null, changedAt: null };
  const state = JSON.parse(rows[0].datosNuevos ?? 'null') as InstitutionalBlock;
  return { ...state, changedAt: instantToDate(rows[0].fecha).toISOString() };
}

export async function writeInstitutionalBlock(
  prisma: PrismaService, tx: Runtime, userId: string, previous: InstitutionalBlock,
  blocked: boolean, reason: BlockReason | null, justification: string, actor: AuditActor,
): Promise<InstitutionalBlock> {
  // Una misma marca temporal nunca debe invertir el orden de los eventos del titular.
  const changedAt = new Date(Math.max(Date.now(), (previous.changedAt ? Date.parse(previous.changedAt) + 1 : 0))).toISOString();
  const next: InstitutionalBlock = {
    blocked, reason: blocked ? reason : null, justification,
    actor, startedAt: blocked ? changedAt : null, changedAt,
  };
  await tx.query(prisma.sql.public.auditorias_usuario.insert([{
    usuarioId: userId, accion: blocked ? 'BLOQUEO_INSTITUCIONAL_APLICADO' : 'BLOQUEO_INSTITUCIONAL_LEVANTADO',
    motivo: justification, fecha: Temporal.Instant.from(changedAt),
    datosAnteriores: JSON.stringify(previous), datosNuevos: JSON.stringify(next),
  }]).returning('id').build());
  return next;
}
