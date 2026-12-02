import { readFileSync } from 'node:fs';
import contract from '../prisma/contract.json' with { type: 'json' };
import { parseCsv, validatePeople } from '../prisma/seeds/inputs.js';
import { INVENTORY, validateInventory } from '../prisma/seeds/data/inventory.js';
import { expectedInitCounts, hashPeople, verifyInitCounts, INITIAL_SCHEDULE, initBusiness } from '../prisma/seeds/init.js';
import { PendingCredentialsAdapter } from '../src/modules/auth/infrastructure/security/pending-credentials.adapter.js';
import { BUSINESS_TABLES, LOCK_TABLES, TRUNCATE_SQL, assertContract, assertPhysical, type SeedClient } from '../prisma/seeds/preflight.js';
import { performReset, resetBusiness } from '../prisma/seeds/reset.js';
import { assertArgs, authorizeReset, authorizeWrite, inspect, parseDestination, isLoopbackAddress, safeFailure } from '../prisma/scripts/common.js';
import { inspectionParts } from '../src/modules/loans/domain/entities/return-inspection.js';
import { OFFICIAL_POLICIES } from '../src/modules/rules/domain/official-policy.catalog.js';
import { validateSettingsPatch } from '../src/modules/system/domain/reservation-settings.js';
import type { SchemaMetadata } from '../src/shared/infrastructure/prisma/schema-capability-metadata.js';
import { canonicalCheck } from '../src/shared/infrastructure/prisma/schema-check-expression.js';

const bytes = (s: string) => new TextEncoder().encode(s);
const headers = [
  ['Nro','Nombre_Completo','Correo_Institucional','Codigo_CUI','Telefono','Tipo_Institucional','Rol_Acceso'],
  ['Nombre','Correo','Identificador institucional','Rol','Contrasena inicial'],
];
function syntheticCsv() {
  const users = [headers[0]], credentials = [headers[1]];
  for (let i = 0; i < 55; i++) {
    const type = i < 48 ? 'ESTUDIANTE' : i < 53 ? 'DOCENTE' : 'ADMINISTRATIVO';
    const role = i === 53 ? 'OPERADOR' : i === 54 ? 'ADMINISTRADOR' : 'USUARIO';
    const name = `Persona Sintética ${i}`; const email = `synthetic${i}@unsa.edu.pe`;
    users.push([String(i + 1), name, email, `TEST-${i}`, '900000000', type, role]);
    credentials.push([name, email, `TEST-${i}`, role, `fake-${i}-password`]);
  }
  return { users, credentials };
}

function syntheticSchema(): SchemaMetadata {
  const entries = contract.storage.namespaces.public.entries.table;
  const columns: SchemaMetadata['columns'] = [];
  const constraints: SchemaMetadata['constraints'] = [];
  for (const [table, data] of Object.entries(entries)) {
    const base = { table, name:'synthetic', expression:null, validated:true, deferred:false,
      targetSchema:null, target:null, targetColumns:[], onDelete:' ', onUpdate:' ' };
    constraints.push({ ...base, kind:'p', columns:data.primaryKey.columns });
    for (const unique of data.uniques ?? []) constraints.push({ ...base, kind:'u', columns:unique.columns });
    for (const check of ('checks' in data ? data.checks : [])) constraints.push({ ...base, name:check.name, kind:'c', expression:check.expression,
      columns: check.name.includes('condicionFisica') ? ['condicionFisica']
        : check.name.includes('origen_check') ? ['origen']
          : table === 'prestamos' && check.name.includes('estado_check') ? ['estado'] : [] });
    for (const [name, definition] of Object.entries(data.columns)) {
      let type = definition.nativeType;
      const params = ('typeParams' in definition ? definition.typeParams : undefined) as { precision?: number; scale?: number; length?: number } | undefined;
      if (type === 'timestamptz') type = params?.precision === 3 ? 'timestamp(3) with time zone' : 'timestamp with time zone';
      if (type === 'bool') type = 'boolean';
      if (type === 'int4') type = 'integer';
      if (type === 'numeric') type = `numeric(${params?.precision},${params?.scale})`;
      if (type === 'character varying') type += `(${params?.length})`;
      columns.push({ table, name, type, nullable: definition.nullable });
    }
    for (const fk of data.foreignKeys ?? []) constraints.push({ table, name: 'synthetic_fk', kind: 'f',
      columns: fk.source.columns, targetSchema: fk.target.namespaceId, target: fk.target.tableName,
      targetColumns: fk.target.columns, onDelete: ({ restrict:'r', cascade:'c', setnull:'n' } as Record<string,string>)[fk.onDelete.toLowerCase()],
      onUpdate: 'c', expression: null, validated: true, deferred: false });
  }
  return { tables: Object.keys(entries), columns, constraints };
}

describe('inputs exclusivamente sintéticos', () => {
  it('acepta BOM, CRLF, comillas escapadas y rechaza comillas/codificación inválida', () => {
    expect(parseCsv(bytes('\uFEFFa,b\r\n"uno,dos","tres""cuatro"\r\n'))).toEqual([['a','b'],['uno,dos','tres"cuatro']]);
    for (const value of ['a,b\n"mal', 'a,b\nmal"dato,x', 'a,b\nc,d,e'])
      expect(() => parseCsv(bytes(value))).toThrow();
    expect(() => parseCsv(Uint8Array.from([0xff]))).toThrow('UTF-8');
  });
  it('vincula por ID sin depender del orden; no corrige contraseñas', () => {
    const { users, credentials } = syntheticCsv();
    const people = validatePeople(users, [credentials[0], ...credentials.slice(1).reverse()]);
    expect(people).toHaveLength(55);
    expect(people[0].password).toBe('fake-0-password');
    expect(people[54].role).toBe('ADMINISTRADOR');
    credentials[1] = [...credentials[2]];
    expect(() => validatePeople(users, credentials)).toThrow('duplicado');
  });
  it('rechaza inconsistencias de dominio, nombres, roles y cardinalidad sin revelar fila', () => {
    const { users, credentials } = syntheticCsv();
    for (const [index, value] of [[2, 'outsider@other.invalid'], [1, 'Otro nombre'], [6, 'OPERADOR']] as const) {
      const modified = users.map((row) => [...row]); modified[1][index] = value;
      expect(() => validatePeople(modified, credentials)).toThrow();
    }
    expect(() => validatePeople(users.slice(0, -1), credentials)).toThrow('55');
  });
  it('hashea exactamente contraseñas originales con Argon2id y máximo cuatro en vuelo', async () => {
    const people = validatePeople(...Object.values(syntheticCsv()) as [string[][],string[][]]);
    let running = 0, maximum = 0;
    const hashes = await hashPeople(people, async (password) => {
      running++; maximum = Math.max(maximum, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      return `synthetic:${password}`;
    });
    expect(maximum).toBeLessThanOrEqual(4);
    expect(hashes).toEqual(people.map((p) => `synthetic:${p.password}`));
    const adapter = new PendingCredentialsAdapter();
    const original = 'Only-Synthetic-Password!';
    const realHash = await adapter.hash(original);
    expect(realHash).toMatch(/^\$argon2id\$v=19\$/);
    expect(await adapter.matches(original, realHash)).toBe(true);
    expect(await adapter.matches('different-synthetic-password', realHash)).toBe(false);
  });
});

describe('inventario, catálogo y devolución', () => {
  it('usa exactamente 23/45/46 y códigos literales por categoría', () => {
    expect(validateInventory()).toEqual({ resources: 23, copies: 45, parts: 46, resourcesWithParts: 15 });
    expect(INVENTORY.filter((r) => r.category === 'Electrónicos')).toHaveLength(14);
    expect(INVENTORY.filter((r) => r.category === 'Libros')).toHaveLength(4);
    expect(INVENTORY.filter((r) => r.category === 'Deportes')).toHaveLength(5);
    for (const [category, prefix, count] of [['Electrónicos','EPCC-EL-',25],['Libros','EPCC-LIB-',9],['Deportes','EPCC-DEP-',11]] as const)
      expect(INVENTORY.filter((r) => r.category === category).flatMap((r) => r.codes)).toEqual(
        Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1).padStart(3,'0')}`));
    expect(OFFICIAL_POLICIES).toHaveLength(35);
  });
  it('los elementos individuales del snapshot se exigen en inspección posterior', () => {
    const resource = INVENTORY.find((r) => r.name === 'Tablero de ajedrez')!;
    const snapshot = { schemaVersion: 1 as const, copyId:'synthetic-copy', resourceId:'synthetic-resource',
      policy: { resourceId:'synthetic-resource', categoryId:'synthetic-category', durationHours:null, effectiveDurationHours:48, source:'CATEGORY' as const },
      accessories: resource.parts.map((nombre, i) => ({ id:`synthetic-part-${i}`, nombre })) };
    expect(inspectionParts(snapshot, snapshot.accessories.map((p) => ({ accessoryId:p.id, received:true })))).toHaveLength(6);
    expect(() => inspectionParts(snapshot, snapshot.accessories.slice(1).map((p) => ({ accessoryId:p.id, received:true })))).toThrow();
  });
  it('horario, periodo, versión y conteos verificables antes del commit', () => {
    expect(() => validateSettingsPatch({ pickupWaitMinutes:30, weeklySchedule:INITIAL_SCHEDULE })).not.toThrow();
    expect(INITIAL_SCHEDULE.slice(5).every((day) => day.intervals.length === 0)).toBe(true);
    const expected = Object.fromEntries(BUSINESS_TABLES.map((t) => [t, expectedInitCounts()[t as keyof ReturnType<typeof expectedInitCounts>] ?? 0]));
    expect(() => verifyInitCounts(expected)).not.toThrow();
    expect(() => verifyInitCounts({ ...expected, sanciones:1 })).toThrow('sanciones');
  });
});

describe('reset: guards y preflight offline sin DB', () => {
  it('la CLI reset no importa ni valida entradas privadas de init', () => {
    const source = readFileSync(new URL('../prisma/scripts/reset.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/seeds\/inputs|prepareInputs/);
  });
  it('inspección dry-run solo consulta catálogos y conteos, sin locks ni DML', async () => {
    const queries: string[] = [];
    const sql = (strings: TemplateStringsArray) => ({ returnsRow: () => ({ build: () => strings.join('?') }) });
    const runtime = { query: vi.fn(async (statement: string) => {
      queries.push(statement);
      if (statement.includes('AS physical')) return [{ physical: JSON.stringify(BUSINESS_TABLES.map(name =>
        ({ name, kind:'r', partition:false, inherited:false, children:false, truncateTriggers:false }))) }];
      if (statement.includes('AS metadata')) return [{ metadata: JSON.stringify(syntheticSchema()) }];
      if (statement.includes('AS fks')) return [{ fks: '[]' }];
      if (statement.includes('AS counts')) return [{ counts: JSON.stringify(Object.fromEntries(BUSINESS_TABLES.map(t => [t, 2]))) }];
      throw new Error('consulta inesperada');
    }) };
    const client = { raw: { sql }, runtime: () => runtime,
      transaction: () => { throw new Error('dry-run no abre transacciones'); } } as unknown as SeedClient;
    expect(Object.values(await inspect(client))).toEqual(Array(25).fill(2));
    expect(queries.some(q => /\bTRUNCATE\s+TABLE|\bLOCK\s+TABLE|pg_advisory|\bINSERT\s+INTO|\bDELETE\s+FROM|\bUPDATE\s+public\.|AS sequences/i.test(q))).toBe(false);
  });
  it.each(['init', 'reset'] as const)('%s inspecciona capabilities en la sesión bloqueada y falla cerrado sin otra sesión', async (operation) => {
    const queries: string[] = [];
    const sql = (strings: TemplateStringsArray) => ({
      returnsRow: () => ({ build: () => strings.join('?') }),
    });
    const tx = { query: vi.fn(async (statement: string) => {
      queries.push(statement);
      if (statement.includes('AS physical')) return [{ physical: JSON.stringify(BUSINESS_TABLES.map(name =>
        ({ name, kind: 'r', partition: false, inherited: false, children: false, truncateTriggers: false }))) }];
      // Metadata incompleta: capabilities debe cerrar antes de contar o escribir.
      if (statement.includes('AS metadata')) return [{ metadata: JSON.stringify({ tables: [], columns: [], constraints: [] }) }];
      return [];
    }) };
    const client = {
      raw: { sql },
      runtime: () => { throw new Error('runtime externo prohibido'); },
      transaction: (work: (runtime: typeof tx) => Promise<unknown>) => work(tx),
    } as unknown as SeedClient;
    const action = operation === 'init'
      ? initBusiness(client, { people: [], hashes: [], terms: '' })
      : resetBusiness(client);
    await expect(action).rejects.toThrow('SCHEMA_INCOMPLETE');
    expect(queries.filter(q => q.includes('AS metadata'))).toHaveLength(1);
    expect(queries.some(q => q.includes('LOCK TABLE'))).toBe(true);
    expect(queries.some(q => /TRUNCATE|AS counts|AS sequences/.test(q))).toBe(false);
  });
  it('rechaza físicamente herencia en ambas direcciones, partición, relkind y triggers TRUNCATE activos', () => {
    const physical = BUSINESS_TABLES.map((name) => ({ name, kind:'r', partition:false, inherited:false, children:false, truncateTriggers:false }));
    expect(() => assertPhysical(physical)).not.toThrow();
    expect(LOCK_TABLES.match(/ONLY public\./g)).toHaveLength(25);
    expect(TRUNCATE_SQL.match(/ONLY public\./g)).toHaveLength(25);
    for (const change of [{ inherited:true },{ children:true },{ partition:true },{ kind:'p' },{ kind:'v' },{ truncateTriggers:true }])
      expect(() => assertPhysical([{ ...physical[0], ...change }, ...physical.slice(1)])).toThrow('perímetro');
    expect(() => assertPhysical(physical.slice(1))).toThrow('perímetro');
  });
  it('CHECK homónimo no acepta IN no parseable ni valor alterado; admite deparse ANY literal', () => {
    const schema = syntheticSchema();
    const expected = '"estado" IN (\'PENDIENTE\', \'ACEPTADA\', \'RECHAZADA\')';
    const deparsed = "(estado = ANY (ARRAY['PENDIENTE'::text, 'ACEPTADA'::text, 'RECHAZADA'::text]))";
    expect(canonicalCheck(expected)).toBe(canonicalCheck(deparsed));
    const check = schema.constraints.find((c) => c.table === 'apelaciones' && c.kind === 'c')!;
    check.expression = deparsed;
    expect(() => assertContract(schema, [])).not.toThrow();
    check.expression = "estado IN ('PENDIENTE', 'ACEPTADA', 'INTRUSO')";
    expect(() => assertContract(schema, [])).toThrow('CHECK');
    check.expression = "estado IN ('PENDIENTE', now())";
    expect(() => assertContract(schema, [])).toThrow('CHECK');
  });
  it.each([
    ['accesorios_recurso', 'accesorios_nombre_check_a992a93f', '((length(btrim((nombre)::text)) >= 1) AND (length(btrim((nombre)::text)) <= 120))'],
    ['solicitudes_registro', 'solicitudes_registro_nombre_length_check_7b391dd1', '(length(btrim((nombre)::text)) >= 2)'],
    ['usuarios', 'usuarios_nombre_length_check_7b391dd1', '(length(btrim((nombre)::text)) >= 2)'],
  ])('CHECK de nombre en %s: solo acepta el deparse equivalente y validado', (table, name, deparsed) => {
    const schema = syntheticSchema();
    const check = schema.constraints.find(c => c.table === table && c.name === name)!;
    check.expression = deparsed;
    expect(() => assertContract(schema, [])).not.toThrow();
    for (const changed of [deparsed.replace('>=', '>'), deparsed.replaceAll('nombre', 'otro'), deparsed.replaceAll('::text', '::bpchar')]) {
      check.expression = changed;
      expect(() => assertContract(schema, [])).toThrow(`CHECK incompatible (${table})`);
    }
    check.expression = deparsed;
    check.validated = false;
    expect(() => assertContract(schema, [])).toThrow(`CHECK incompatible (${table})`);
    expect(() => assertContract({ ...schema, constraints: schema.constraints.filter(c => c !== check) }, [])).toThrow(`CHECK incompatible (${table})`);
  });
  it.each(['success', 'incompatible', 'not-empty', 'sequence'] as const)('%s: advisory, lock, preflight, conteos y rollback en la misma sesión', async (scenario) => {
    const events: string[] = [];
    const sql = (strings: TemplateStringsArray) => ({ returnsRow: () => ({ build: () => strings.join('?') }) });
    const tx = { query: vi.fn(async (statement: string) => {
      if (statement.includes('pg_advisory_xact_lock')) events.push('advisory');
      if (statement.includes('LOCK TABLE')) events.push('lock');
      if (statement.includes('AS physical')) {
        events.push('physical');
        return [{ physical: JSON.stringify(BUSINESS_TABLES.map(name =>
          ({ name, kind:'r', partition:false, inherited:false, children:false, truncateTriggers:false }))) }];
      }
      if (statement.includes('AS metadata')) {
        events.push('capabilities');
        return [{ metadata: JSON.stringify(scenario === 'incompatible' ? { tables:[], columns:[], constraints:[] } : syntheticSchema()) }];
      }
      if (statement.includes('AS fks')) return [{ fks: '[]' }];
      if (statement.includes('AS sequences')) { events.push('sequences'); return [{ sequences: scenario === 'sequence' ? 1 : 0 }]; }
      if (statement.includes('AS counts')) {
        events.push('count');
        const value = scenario === 'not-empty' && events.filter(event => event === 'count').length === 2 ? 1 : 0;
        return [{ counts: JSON.stringify(Object.fromEntries(BUSINESS_TABLES.map(t => [t, value]))) }];
      }
      if (statement.includes('TRUNCATE TABLE')) events.push('truncate');
      return [];
    }) };
    const client = { raw: { sql }, runtime: () => { throw new Error('otra sesión prohibida'); },
      transaction: async (work: (runtime: typeof tx) => Promise<unknown>) => {
        try { const result = await work(tx); events.push('commit'); return result; }
        catch (error) { events.push('rollback'); throw error; }
      } } as unknown as SeedClient;
    if (scenario === 'success') await expect(resetBusiness(client)).resolves.toBeDefined();
    else await expect(resetBusiness(client)).rejects.toThrow();
    expect(events.slice(0, 4)).toEqual(['advisory','lock','physical','capabilities']);
    if (scenario === 'incompatible' || scenario === 'sequence') expect(events).not.toContain('truncate');
    else expect(events.slice(-4)).toEqual(['count','truncate','count',scenario === 'success' ? 'commit' : 'rollback']);
  });
  it('25 tablas exactas, sin CASCADE ni infraestructura; DDL/FKs externos abortan', () => {
    const schema = syntheticSchema();
    expect(BUSINESS_TABLES).toHaveLength(25);
    expect(TRUNCATE_SQL).toContain(' RESTART IDENTITY RESTRICT');
    expect(TRUNCATE_SQL.match(/ONLY public\./g)).toHaveLength(25);
    expect(Object.values(contract.storage.namespaces.public.entries.table).some(t =>
      Object.values(t.columns).some(c => /serial|identity|nextval/i.test(JSON.stringify(c))))).toBe(false);
    expect(TRUNCATE_SQL).not.toMatch(/CASCADE|DROP|ledger|migration|marker/i);
    expect(() => assertContract(schema, [])).not.toThrow();
    expect(() => assertContract(schema, [{ source:'tabla_ajena', target:'usuarios', schema:'public' }])).toThrow('FK entrante');
    expect(() => assertContract({ ...schema, columns: schema.columns.filter((c) => c.name !== 'passwordHash') }, [])).toThrow('columnas');
    expect(() => assertContract({ ...schema, constraints: [...schema.constraints, { ...schema.constraints.find((c) => c.kind === 'f')!, table:'usuarios' }] }, [])).toThrow('FKs');
  });
  it('confirmación reset única y exacta, sin secretos; init retiene su interfaz', () => {
    const local = parseDestination('postgresql://synthetic:fake@127.0.0.1/test');
    const remote = parseDestination('postgresql://synthetic:fake@ep-synthetic.us-east-2.aws.neon.tech/test?sslmode=require');
    expect(() => parseDestination('postgresql://synthetic:fake@other.invalid/test')).toThrow();
    expect(() => parseDestination('postgresql://synthetic:fake@ep-synthetic-pooler.us-east-2.aws.neon.tech/test?sslmode=require')).toThrow();
    expect(() => assertArgs(['--dry-run','--apply'], ['--dry-run'])).toThrow();
    expect(() => assertArgs(['--confirm-target=x', '--confirm-target=y'], ['--dry-run','--confirm-target'])).toThrow();
    expect(() => authorizeWrite(['--apply',`--target=${remote.fingerprint}`,`--writers-stopped=${remote.fingerprint}`], remote, false)).toThrow();
    expect(() => authorizeWrite(['--apply',`--target=${local.fingerprint}`,`--writers-stopped=${remote.fingerprint}`], local, false)).toThrow();
    for (const target of [local, remote]) {
      expect(target.label).toMatch(/:5432\/test\/public$/);
      expect(target.label).not.toMatch(/synthetic:|fake|\?|postgresql:/);
      expect(() => authorizeReset([], target)).toThrow(target.label);
      expect(() => authorizeReset(['--confirm-target=any'], target)).toThrow(target.label);
      expect(() => authorizeReset([`--confirm-target=${target.label}`], target)).not.toThrow();
      expect(() => authorizeReset([`--confirm-target=${target.label}`, '--apply'], target)).toThrow();
    }
    expect(safeFailure(new Error('postgresql://synthetic:fake@127.0.0.1/test'))).not.toMatch(/fake|synthetic/);
  });
  it('loopback inet sin máscara', () => {
    expect(parseDestination('postgresql://synthetic:fake@[::1]/test').kind).toBe('local');
    expect(isLoopbackAddress('::1')).toBe(true);
    expect(isLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::1/128')).toBe(false);
    expect(isLoopbackAddress('127.0.0.1/32')).toBe(false);
  });
  it('no ejecuta TRUNCATE si preflight falla y exige vaciado; un fallo se propaga a la tx', async () => {
    const truncate = vi.fn(async () => {}), count = vi.fn().mockResolvedValueOnce({ usuarios: 1 }).mockResolvedValueOnce({ usuarios: 0 });
    await expect(performReset({ count, truncate })).resolves.toEqual({ before:{ usuarios:1 }, after:{ usuarios:0 } });
    expect(truncate).toHaveBeenCalledOnce();
    await expect(performReset({ count: async () => ({ usuarios:1 }), truncate })).rejects.toThrow('revertida');
    await expect(performReset({ count: async () => ({ usuarios:1 }), truncate: async () => { throw new Error('driver'); } })).rejects.toThrow('driver');
  });
});
