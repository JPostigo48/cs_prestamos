import type { SeedClient } from './preflight.js';
import { BUSINESS_TABLES, countBusiness, LOCK_TABLES, preflight, TRUNCATE_SQL } from './preflight.js';

/** Identificadores SQL derivados exclusivamente del contrato de 25 tablas estáticas. */
function literal(client: SeedClient, statement: string) {
  const parts = Object.assign([statement], { raw: [statement] }) as unknown as TemplateStringsArray;
  return client.raw.sql(parts).returnsRow({}).build();
}

/** Orquesta la frontera de escritura; fácil de simular sin conexión en tests. */
export async function performReset(steps: {
  count(): Promise<Record<string, number>>;
  truncate(): Promise<void>;
}) {
  const before = await steps.count();
  await steps.truncate();
  const after = await steps.count();
  if (Object.values(after).some((count) => count !== 0))
    throw new Error('Reset incompleto; transacción revertida.');
  return { before, after };
}

export async function resetBusiness(client: SeedClient) {
  return client.transaction(async (tx) => {
    await tx.query(literal(client, 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED'));
    await tx.query(literal(client, "SET LOCAL lock_timeout = '15s'"));
    await tx.query(literal(client, "SET LOCAL statement_timeout = '5min'"));
    await tx.query(client.raw.sql`SELECT pg_advisory_xact_lock(731025, 1)`.returnsRow({}).build());
    await tx.query(literal(client, `LOCK TABLE ${LOCK_TABLES} IN ACCESS EXCLUSIVE MODE`));
    await preflight(client, tx);
    // El contrato actual no declara secuencias propias: RESTART IDENTITY es un no-op.
    // Rechazar secuencias añadidas fuera del contrato para no reiniciarlas accidentalmente.
    const [owned] = await tx.query(client.raw.sql`
      SELECT count(*)::int AS sequences FROM pg_catalog.pg_depend d
      JOIN pg_catalog.pg_class seq ON seq.oid = d.objid AND seq.relkind = 'S'
      JOIN pg_catalog.pg_class tab ON tab.oid = d.refobjid
      JOIN pg_catalog.pg_namespace ns ON ns.oid = tab.relnamespace
      WHERE d.classid = 'pg_catalog.pg_class'::regclass
        AND d.refclassid = 'pg_catalog.pg_class'::regclass
        AND d.deptype IN ('a', 'i') AND ns.nspname = 'public'
        AND tab.relname IN (SELECT jsonb_array_elements_text(${JSON.stringify(BUSINESS_TABLES)}::jsonb))
    `.returnsRow({ sequences: 'pg/int4@1' }).build());
    if (!owned || owned.sequences !== 0) throw new Error('Secuencias propias fuera del contrato; reset cancelado.');
    return performReset({
      count: () => countBusiness(client, tx),
      truncate: async () => { await tx.query(literal(client, TRUNCATE_SQL)); },
    });
  });
}
