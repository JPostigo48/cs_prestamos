import { param } from '@prisma/orm-postgres/relational-core/expression';
import type { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service.js';
import {
  LoanScopeChangedError,
  lockGranularLoanScope,
  lockLoanAdministration,
} from '../../../../shared/infrastructure/prisma/lock-granular-loan-scope.js';

type Runtime = Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>;
const scopes = new WeakMap<Runtime, { userId: string; copies: Set<string> }>();

/** La guardia precede a toda fila; el titular se bloquea antes de descubrir
 * reservas confirmadas. No se amplía un scope después de bloquear sus padres.
 */
export async function lockCirculationUser(prisma: PrismaService, tx: Runtime, userId: string): Promise<boolean> {
  await lockLoanAdministration(prisma, tx, 'shared');
  const rows = await tx.query(prisma.sql.public.usuarios.update({ id: userId })
    .where((r, f) => f.eq(r.id, userId)).returning('id').build());
  return Boolean(rows[0]);
}

/** Llamar una vez, tras bloquear al titular y antes de consultar/alterar operaciones.
 * Se incluyen TODAS las reservas abiertas: mora, expiración y cierre pueden
 * convertir una sanción en la cancelación de cualquier ejemplar del usuario.
 */
export async function lockCirculationScope(
  prisma: PrismaService, tx: Runtime, userId: string, targets: readonly string[] = [],
): Promise<void> {
  const previous = scopes.get(tx);
  if (previous) {
    if (previous.userId !== userId || targets.some(id => !previous.copies.has(id)))
      throw new LoanScopeChangedError();
    return;
  }
  const reservations = await tx.query(prisma.sql.public.reservas.select('id', 'ejemplarId')
    .where((r, f) => f.eq(r.usuarioId, userId))
    .where((r, f) => f.eq(r.estado, 'CONFIRMADA')).build());
  const copyIds = [...new Set([...reservations.map(r => r.ejemplarId), ...targets])].sort();
  const copies = copyIds.length ? await tx.query<{ id: string; resourceId: string; categoryId: string }>(
    prisma.client.raw.sql`
      SELECT e.id::text AS id, e."recursoId"::text AS "resourceId", r."categoriaId"::text AS "categoryId"
      FROM public.ejemplares e JOIN public.recursos r ON r.id = e."recursoId"
      WHERE e.id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${param(JSON.stringify(copyIds), { codecId: 'pg/text@1' })}::jsonb)))
      ORDER BY e.id
    `.returnsRow({ id: 'pg/text@1', resourceId: 'pg/text@1', categoryId: 'pg/text@1' }).build(),
  ) : [];
  if (copies.length !== copyIds.length) throw new LoanScopeChangedError();
  await lockGranularLoanScope(prisma, tx, { users: [userId], copies });
  const confirmed = await tx.query(prisma.sql.public.reservas.select('id', 'ejemplarId')
    .where((r, f) => f.eq(r.usuarioId, userId))
    .where((r, f) => f.eq(r.estado, 'CONFIRMADA')).build());
  const signature = (rows: typeof reservations) => rows.map(r => `${r.id}:${r.ejemplarId}`).sort().join('|');
  if (signature(confirmed) !== signature(reservations)) throw new LoanScopeChangedError();
  scopes.set(tx, { userId, copies: new Set(copyIds) });
}

/** Los helpers anidados no adquieren hijos después de bloquear sanciones/episodios. */
export function assertCirculationScope(tx: Runtime, userId: string, copies: readonly string[]): void {
  const held = scopes.get(tx);
  if (!held || held.userId !== userId || copies.some(id => !held.copies.has(id)))
    throw new LoanScopeChangedError();
}
