import { param } from '@prisma/orm-postgres/relational-core/expression';
import type { PrismaService } from './prisma.service.js';
import { LoanInventoryContentionException } from './lock-loan-inventory.js';

type Runtime = Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>;
type Mode = 'reader' | 'writer';
export type InventoryScope = {
  /** Descubrimiento previo, no confiable hasta la relectura bajo locks. */
  copies: readonly { id: string; resourceId: string; categoryId: string }[];
  /** Padres adicionales para operaciones administrativas sin ejemplares. */
  resources?: readonly { id: string; categoryId: string }[];
  categories?: readonly string[];
  users?: readonly string[];
  categoryMode?: Mode;
  resourceMode?: Mode;
  copyMode?: Mode;
  /** Solo borrado/cambio excepcional de referencias JSON sin FK. */
  administration?: 'shared' | 'exclusive';
};

export class LoanScopeChangedError extends Error {
  constructor() { super('El conjunto o las asociaciones cambiaron; abortar y redescubrir.'); }
}

const states = new WeakMap<Runtime, { key: string; pending: Promise<void> }>();
const guardStates = new WeakMap<Runtime, { mode: 'shared' | 'exclusive'; pending: Promise<void> }>();

function sorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function ids(values: readonly string[]) {
  // El driver parametriza un único valor; nunca interpolar IDs en SQL.
  return param(JSON.stringify(sorted(values)), { codecId: 'pg/text@1' });
}

/** Guardia de transacción: compartida entre circulación; exclusiva para cambios
 * excepcionales sin FK. Debe adquirirse antes de cualquier lock de fila.
 * No se permite upgrade ni downgrade dentro de la misma transacción.
 */
export function lockLoanAdministration(prisma: PrismaService, tx: Runtime, mode: 'shared' | 'exclusive'): Promise<void> {
  const previous = guardStates.get(tx);
  if (previous) {
    if (previous.mode !== mode) throw new Error('No cambiar el modo de la guardia en una transacción');
    return previous.pending;
  }
  const pending = (async () => {
    const sql = mode === 'shared'
      ? prisma.client.raw.sql`SELECT pg_advisory_xact_lock_shared(731025, 1)`
      : prisma.client.raw.sql`SELECT pg_advisory_xact_lock(731025, 1)`;
    await tx.query(sql.returnsRow({}).build());
  })();
  guardStates.set(tx, { mode, pending });
  void pending.catch(() => { if (guardStates.get(tx)?.pending === pending) guardStates.delete(tx); });
  return pending;
}

/** Orden: guardia → usuarios → categorías → recursos → ejemplares.
 * Lectores de padres usan SHARE (bloquea reparentado/UPDATE); escritores usan
 * NO KEY UPDATE (no obstaculiza KEY SHARE de FK de hijos). No mezclar modos
 * ni ampliar conjuntos dentro de una tx: abortar y reconstruir el scope.
 * El caller revalida estados y UPDATE condicionados antes de escribir.
 */
export function lockGranularLoanScope(prisma: PrismaService, tx: Runtime, scope: InventoryScope): Promise<void> {
  const copies = [...scope.copies].sort((a, b) => a.id.localeCompare(b.id));
  const resources = [...(scope.resources ?? []), ...copies.map(c => ({ id: c.resourceId, categoryId: c.categoryId }))];
  if (copies.length !== new Set(copies.map(c => c.id)).size ||
      resources.some(r => resources.some(other => other.id === r.id && other.categoryId !== r.categoryId)))
    throw new LoanScopeChangedError();
  const resourceIds = sorted(resources.map(r => r.id));
  const categoryIds = sorted([...(scope.categories ?? []), ...resources.map(r => r.categoryId)]);
  const copyIds = sorted(copies.map(c => c.id));
  const userIds = sorted(scope.users ?? []);
  const modes = [scope.categoryMode ?? 'reader', scope.resourceMode ?? 'reader', scope.copyMode ?? 'writer'] as const;
  const guard = scope.administration ?? 'shared';
  const key = JSON.stringify({ copies, resources: [...resources].sort((a, b) => a.id.localeCompare(b.id)), categoryIds, userIds, modes, guard });
  const previous = states.get(tx);
  if (previous) {
    if (previous.key !== key) throw new LoanScopeChangedError();
    return previous.pending;
  }

  const pending = (async () => {
    await lockLoanAdministration(prisma, tx, guard);
    const lock = async (table: 'usuarios' | 'categorias_recurso' | 'recursos' | 'ejemplares', values: string[], mode: Mode) => {
      if (!values.length) return;
      const set = ids(values);
      const raw = prisma.client.raw;
      // Solo nombres y modos estáticos; ningún identificador de usuario forma SQL.
      const sql = table === 'usuarios'
        ? raw.sql`SELECT id::text AS id FROM public.usuarios WHERE id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${set}::jsonb))) ORDER BY id FOR NO KEY UPDATE`
        : table === 'categorias_recurso' && mode === 'reader'
          ? raw.sql`SELECT id::text AS id FROM public.categorias_recurso WHERE id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${set}::jsonb))) ORDER BY id FOR SHARE`
          : table === 'categorias_recurso'
            ? raw.sql`SELECT id::text AS id FROM public.categorias_recurso WHERE id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${set}::jsonb))) ORDER BY id FOR NO KEY UPDATE`
            : table === 'recursos' && mode === 'reader'
              ? raw.sql`SELECT id::text AS id FROM public.recursos WHERE id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${set}::jsonb))) ORDER BY id FOR SHARE`
              : table === 'recursos'
                ? raw.sql`SELECT id::text AS id FROM public.recursos WHERE id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${set}::jsonb))) ORDER BY id FOR NO KEY UPDATE`
                : mode === 'reader'
                  ? raw.sql`SELECT id::text AS id FROM public.ejemplares WHERE id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${set}::jsonb))) ORDER BY id FOR SHARE`
                  : raw.sql`SELECT id::text AS id FROM public.ejemplares WHERE id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${set}::jsonb))) ORDER BY id FOR NO KEY UPDATE`;
      let rows: { id: string }[];
      try {
        rows = await tx.query<{ id: string }>(sql.returnsRow({ id: 'pg/text@1' }).build());
      } catch (error) {
        // Solo la consulta de adquisición de fila: un 55P03 en DML posterior
        // no autoriza reintentar/cambiar la respuesta de negocio.
        if ((error as { code?: string; cause?: { code?: string } })?.code === '55P03' ||
            (error as { cause?: { code?: string } })?.cause?.code === '55P03')
          throw new LoanInventoryContentionException('Scope ocupado; reintente.', { cause: error });
        throw error;
      }
      if (JSON.stringify(sorted(rows.map(row => row.id))) !== JSON.stringify(values)) throw new LoanScopeChangedError();
    };
    await lock('usuarios', userIds, 'writer');
    await lock('categorias_recurso', categoryIds, modes[0]);
    await lock('recursos', resourceIds, modes[1]);
    await lock('ejemplares', copyIds, modes[2]);

    // Relectura bajo locks: FK evita borrar padres y SHARE impide moverlos;
    // el propio conjunto de filas también debe coincidir exactamente.
    if (resourceIds.length) {
      const rows = await tx.query<{ id: string; categoryId: string }>(prisma.client.raw.sql`
        SELECT id::text AS id, "categoriaId"::text AS "categoryId" FROM public.recursos
        WHERE id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${ids(resourceIds)}::jsonb)))
        ORDER BY id
      `.returnsRow({ id: 'pg/text@1', categoryId: 'pg/text@1' }).build());
      if (rows.length !== resourceIds.length || rows.some(row => !resources.some(r => r.id === row.id && r.categoryId === row.categoryId)))
        throw new LoanScopeChangedError();
    }
    if (copyIds.length) {
      const rows = await tx.query<{ id: string; resourceId: string }>(prisma.client.raw.sql`
        SELECT id::text AS id, "recursoId"::text AS "resourceId" FROM public.ejemplares
        WHERE id = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${ids(copyIds)}::jsonb)))
        ORDER BY id
      `.returnsRow({ id: 'pg/text@1', resourceId: 'pg/text@1' }).build());
      if (rows.length !== copyIds.length || rows.some(row => !copies.some(c => c.id === row.id && c.resourceId === row.resourceId)))
        throw new LoanScopeChangedError();
    }
  })();
  states.set(tx, { key, pending });
  void pending.catch(() => { if (states.get(tx)?.pending === pending) states.delete(tx); });
  return pending;
}

/** Para operaciones que solo afectan titulares. Si hay ejemplares, pasar todos
 * los usuarios y padres a lockGranularLoanScope en una única adquisición.
 */
export function lockLoanUsers(prisma: PrismaService, tx: Runtime, users: readonly string[]): Promise<void> {
  return lockGranularLoanScope(prisma, tx, { users, copies: [] });
}

/** Invocar únicamente después de comprobar rollback (o fallo antes de BEGIN).
 * Nunca después de COMMIT incierto, ni para conflictos de negocio/esquema.
 */
export function canRetryLoanScope(error: unknown, rollbackConfirmed: boolean): boolean {
  if (!rollbackConfirmed) return false;
  const seen = new Set<object>();
  while (error && typeof error === 'object' && !seen.has(error)) {
    if (error instanceof LoanScopeChangedError) return true;
    seen.add(error);
    const current = error as { code?: unknown; cause?: unknown };
    if (current.code === '40P01' || current.code === '40001' || current.code === '55P03') return true;
    error = current.cause;
  }
  return false;
}
