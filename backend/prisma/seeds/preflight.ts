import contract from '../contract.json' with { type: 'json' };
import { SchemaCapabilities } from '../../src/shared/infrastructure/prisma/schema-capabilities.js';
import { readSchemaMetadata, type SchemaMetadata } from '../../src/shared/infrastructure/prisma/schema-capability-metadata.js';
import type postgres from '@prisma/orm-postgres/runtime';
import type { Contract } from '../contract.d.ts';
import { canonicalCheck } from '../../src/shared/infrastructure/prisma/schema-check-expression.js';

export type SeedClient = ReturnType<typeof postgres<Contract>>;
export const BUSINESS_TABLES = [
  'aceptaciones_terminos', 'accesorios_recurso', 'ajustes_incumplimiento', 'apelaciones',
  'auditorias_usuario', 'categorias_recurso', 'cierres_prestamo', 'configuracion_reservas',
  'cuentas_acceso', 'devoluciones', 'ejemplares', 'evidencias_prestamo',
  'evidencias_vinculacion', 'incumplimientos', 'inspecciones_devolucion',
  'observaciones_ejemplar', 'prestamos', 'recursos', 'reglas_uso', 'reservas',
  'sanciones', 'solicitudes_registro', 'usuarios', 'versiones_regla', 'versiones_terminos',
] as const;
export const LOCK_TABLES = BUSINESS_TABLES.map((t) => `ONLY public."${t}"`).join(', ');
// Solo literales de una lista cerrada y comprobada en el contrato, nunca SQL desde argumentos.
export const TRUNCATE_SQL = `TRUNCATE TABLE ${LOCK_TABLES} RESTART IDENTITY RESTRICT`;

export type PhysicalRelation = { name: string; kind: string; partition: boolean; inherited: boolean; children: boolean; truncateTriggers: boolean };
export function assertPhysical(relations: PhysicalRelation[]) {
  if (relations.length !== BUSINESS_TABLES.length ||
      relations.some((r) => !BUSINESS_TABLES.includes(r.name as typeof BUSINESS_TABLES[number]) ||
        r.kind !== 'r' || r.partition || r.inherited || r.children || r.truncateTriggers) ||
      new Set(relations.map((r) => r.name)).size !== BUSINESS_TABLES.length)
    throw new Error('Esquema: herencia, partición, tipo físico o trigger TRUNCATE fuera del perímetro.');
}

export async function preflightPhysical(client: SeedClient, runtime: QueryRuntime = client.runtime()) {
  const [row] = await runtime.query(client.raw.sql`
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'name', c.relname, 'kind', c.relkind, 'partition', c.relispartition,
      'inherited', EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhrelid = c.oid),
      'children', EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent = c.oid),
      'truncateTriggers', EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
        WHERE t.tgrelid = c.oid AND (t.tgtype & 32) <> 0 AND t.tgenabled IN ('O','A'))
    )), '[]'::jsonb)::text AS physical
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND current_setting('session_replication_role') = 'origin'
      AND c.relname IN (SELECT jsonb_array_elements_text(${JSON.stringify(BUSINESS_TABLES)}::jsonb))
  `.returnsRow({ physical: 'pg/text@1' }).build());
  if (!row?.physical) throw new Error('Metadatos físicos no verificables.');
  assertPhysical(JSON.parse(row.physical) as PhysicalRelation[]);
}

type ContractTable = {
  columns: Record<string, { nativeType: string; nullable: boolean; typeParams?: { length?: number; precision?: number; scale?: number } }>;
  primaryKey: { columns: string[] };
  uniques?: { columns: string[] }[];
  checks?: { name: string; expression: string }[];
  foreignKeys?: { source: { columns: string[] }; target: { tableName: string; columns: string[]; namespaceId: string }; onDelete: string; onUpdate: string }[];
};
const expected = (contract.storage.namespaces.public.entries.table) as Record<string, ContractTable>;

function matchesContractCheck(expression: string, actual: string, columns: ContractTable['columns']) {
  const canonical = canonicalCheck(expression);
  if (canonical === null) return false;
  if (canonicalCheck(actual) === canonical) return true;
  // Solo los CHECK de longitud de nombre del contrato: pg_get_expr explicita
  // el cast varchar -> text que btrim ya requiere. El tipo físico se valida abajo.
  return columns.nombre?.nativeType === 'character varying' &&
    (expression === 'length(btrim("nombre")) BETWEEN 1 AND 120' || expression === 'length(btrim("nombre")) >= 2') &&
    canonicalCheck(actual.replace(/\bbtrim\(\(nombre\)::text\)/g, 'btrim(nombre)')) === canonical;
}

export function assertContract(metadata: SchemaMetadata, incoming: { source: string; target: string; schema: string }[]) {
  const actual = [...metadata.tables].sort();
  if (BUSINESS_TABLES.length !== 25 || JSON.stringify(Object.keys(expected).sort()) !== JSON.stringify([...BUSINESS_TABLES].sort()) ||
      JSON.stringify(actual) !== JSON.stringify([...BUSINESS_TABLES].sort()))
    throw new Error('Esquema: conjunto de tablas de negocio distinto del contrato (25).');
  for (const table of BUSINESS_TABLES) {
    const columns = expected[table].columns;
    const physical = metadata.columns.filter((c) => c.table === table);
    const same = (a: readonly string[], b: readonly string[]) => JSON.stringify(a) === JSON.stringify(b);
    if (!metadata.constraints.some((c) => c.table === table && c.kind === 'p' && c.validated && !c.deferred && same(c.columns, expected[table].primaryKey.columns)) ||
        (expected[table].uniques ?? []).some((unique) => !metadata.constraints.some((c) => c.table === table && c.kind === 'u' && c.validated && !c.deferred && same(c.columns, unique.columns))))
      throw new Error(`Esquema: claves/únicos incompatibles (${table}).`);
    for (const check of expected[table].checks ?? []) {
      const actualCheck = metadata.constraints.find((c) => c.table === table && c.kind === 'c' && c.name === check.name && c.validated && c.expression);
      if (!actualCheck?.expression || !matchesContractCheck(check.expression, actualCheck.expression, columns))
        throw new Error(`Esquema: CHECK incompatible (${table}).`);
    }
    if (metadata.constraints.filter((c) => c.table === table && c.kind === 'f').length !== (expected[table].foreignKeys ?? []).length)
      throw new Error(`Esquema: FKs adicionales o faltantes (${table}).`);
    if (physical.length !== Object.keys(columns).length || Object.entries(columns).some(([name, definition]) => {
      const col = physical.find((c) => c.name === name);
      const type = definition.nativeType === 'character varying' && definition.typeParams?.length
        ? `character varying(${definition.typeParams.length})`
        : definition.nativeType === 'numeric' && definition.typeParams
          ? `numeric(${definition.typeParams.precision},${definition.typeParams.scale})`
          : definition.nativeType === 'timestamptz'
            ? definition.typeParams?.precision === 3 ? 'timestamp(3) with time zone' : 'timestamp with time zone'
            : ({ bool: 'boolean', int4: 'integer', int8: 'bigint' } as Record<string, string>)[definition.nativeType] ?? definition.nativeType;
      return !col || col.type !== type || col.nullable !== definition.nullable;
    })) throw new Error(`Esquema: columnas incompatibles (${table}).`);
    for (const fk of expected[table].foreignKeys ?? []) {
      if (!metadata.constraints.some((c) => c.table === table && c.kind === 'f' && c.validated && !c.deferred &&
        JSON.stringify(c.columns) === JSON.stringify(fk.source.columns) &&
        c.targetSchema === fk.target.namespaceId && c.target === fk.target.tableName &&
        JSON.stringify(c.targetColumns) === JSON.stringify(fk.target.columns) &&
        c.onDelete === ({ restrict:'r', cascade:'c', setnull:'n' } as Record<string,string>)[fk.onDelete.toLowerCase()] && c.onUpdate === 'c'))
        throw new Error(`Esquema: FK incompatible (${table}).`);
    }
  }
  if (incoming.some(({ source, target, schema }) => BUSINESS_TABLES.includes(target as typeof BUSINESS_TABLES[number]) &&
      (schema !== 'public' || !BUSINESS_TABLES.includes(source as typeof BUSINESS_TABLES[number]))))
    throw new Error('Esquema: FK entrante fuera de las 25 tablas; operación bloqueada.');
}

type QueryRuntime = Pick<ReturnType<SeedClient['runtime']>, 'query'>;
export async function preflight(client: SeedClient, runtime: QueryRuntime = client.runtime()) {
  // Capabilities se comprueba de nuevo en cada ejecución, no se infiere de un ledger.
  await preflightPhysical(client, runtime);
  await new SchemaCapabilities(client).preflight(runtime);
  const metadata = await readSchemaMetadata(client, runtime, BUSINESS_TABLES);
  const [row] = await runtime.query(client.raw.sql`
    SELECT COALESCE(jsonb_agg(jsonb_build_object('source', src.relname, 'target', dst.relname, 'schema', ns.nspname)), '[]'::jsonb)::text AS fks
    FROM pg_catalog.pg_constraint fk
    JOIN pg_catalog.pg_class src ON src.oid = fk.conrelid
    JOIN pg_catalog.pg_namespace ns ON ns.oid = src.relnamespace
    JOIN pg_catalog.pg_class dst ON dst.oid = fk.confrelid
    JOIN pg_catalog.pg_namespace dns ON dns.oid = dst.relnamespace
    WHERE fk.contype = 'f' AND dns.nspname = 'public'
  `.returnsRow({ fks: 'pg/text@1' }).build());
  assertContract(metadata, JSON.parse(row?.fks ?? '[]') as { source: string; target: string; schema: string }[]);
}

/** Conteos exactos; no se leen filas ni identidades. */
export async function countBusiness(client: SeedClient, runtime: QueryRuntime = client.runtime()) {
  const [row] = await runtime.query(client.raw.sql`
    SELECT jsonb_build_object(
       'aceptaciones_terminos',(SELECT count(*) FROM ONLY public.aceptaciones_terminos),
      'accesorios_recurso',(SELECT count(*) FROM ONLY public.accesorios_recurso),
      'ajustes_incumplimiento',(SELECT count(*) FROM ONLY public.ajustes_incumplimiento),
      'apelaciones',(SELECT count(*) FROM ONLY public.apelaciones),
      'auditorias_usuario',(SELECT count(*) FROM ONLY public.auditorias_usuario),
      'categorias_recurso',(SELECT count(*) FROM ONLY public.categorias_recurso),
      'cierres_prestamo',(SELECT count(*) FROM ONLY public.cierres_prestamo),
      'configuracion_reservas',(SELECT count(*) FROM ONLY public.configuracion_reservas),
      'cuentas_acceso',(SELECT count(*) FROM ONLY public.cuentas_acceso),
      'devoluciones',(SELECT count(*) FROM ONLY public.devoluciones),
      'ejemplares',(SELECT count(*) FROM ONLY public.ejemplares),
      'evidencias_prestamo',(SELECT count(*) FROM ONLY public.evidencias_prestamo),
      'evidencias_vinculacion',(SELECT count(*) FROM ONLY public.evidencias_vinculacion),
      'incumplimientos',(SELECT count(*) FROM ONLY public.incumplimientos),
      'inspecciones_devolucion',(SELECT count(*) FROM ONLY public.inspecciones_devolucion),
      'observaciones_ejemplar',(SELECT count(*) FROM ONLY public.observaciones_ejemplar),
      'prestamos',(SELECT count(*) FROM ONLY public.prestamos),
      'recursos',(SELECT count(*) FROM ONLY public.recursos),
      'reglas_uso',(SELECT count(*) FROM ONLY public.reglas_uso),
      'reservas',(SELECT count(*) FROM ONLY public.reservas),
      'sanciones',(SELECT count(*) FROM ONLY public.sanciones),
      'solicitudes_registro',(SELECT count(*) FROM ONLY public.solicitudes_registro),
      'usuarios',(SELECT count(*) FROM ONLY public.usuarios),
      'versiones_regla',(SELECT count(*) FROM ONLY public.versiones_regla),
      'versiones_terminos',(SELECT count(*) FROM ONLY public.versiones_terminos)
    )::text AS counts
  `.returnsRow({ counts: 'pg/text@1' }).build());
  const counts = JSON.parse(row?.counts ?? 'null') as Record<string, number> | null;
  if (!counts || Object.keys(counts).length !== 25 || Object.values(counts).some((n) => !Number.isSafeInteger(n)))
    throw new Error('No se pudieron verificar los conteos de negocio.');
  return counts;
}
