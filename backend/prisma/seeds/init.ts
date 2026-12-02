import { randomUUID } from 'node:crypto';
import { PendingCredentialsAdapter } from '../../src/modules/auth/infrastructure/security/pending-credentials.adapter.js';
import { normalizeAccessoryName } from '../../src/modules/inventory/domain/entities/resource-configuration.js';
import { validateSettingsPatch } from '../../src/modules/system/domain/reservation-settings.js';
import { OFFICIAL_POLICIES, describeOfficialPolicy } from '../../src/modules/rules/domain/official-policy.catalog.js';
import { termsPolicyManifest } from '../../src/modules/rules/domain/public-terms-policy.js';
import { INVENTORY } from './data/inventory.js';
import { prepareInputs, type PreparedPerson } from './inputs.js';
import { countBusiness, LOCK_TABLES, preflight, type SeedClient } from './preflight.js';
import { seedRules } from './rules.seed.js';

export const INITIAL_SCHEDULE = Array.from({ length: 7 }, (_, i) => ({
  day: i + 1, intervals: i < 5 ? [{ opens: '07:00', closes: '16:00' }] : [],
}));

export async function hashPeople(people: readonly PreparedPerson[], hash: (password: string) => Promise<string>) {
  const hashes: string[] = new Array(people.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, people.length) }, async () => {
    while (next < people.length) {
      const index = next++;
      hashes[index] = await hash(people[index].password);
    }
  }));
  return hashes;
}

export async function prepareInit() {
  const { people, terms } = await prepareInputs();
  validateSettingsPatch({ pickupWaitMinutes: 30, weeklySchedule: INITIAL_SCHEDULE });
  // Misma implementación y parámetros Argon2id del alta normal, máximo cuatro
  // hashes en vuelo; jamás se hashea ni se espera Argon dentro de la transacción.
  const credentials = new PendingCredentialsAdapter();
  const hashes = await hashPeople(people, (password) => credentials.hash(password));
  if (hashes.some((hash) => !/^\$argon2id\$v=19\$/.test(hash)))
    throw new Error('Falló la preparación de credenciales.');
  return { people, hashes, terms };
}

type Prepared = Awaited<ReturnType<typeof prepareInit>>;
export function expectedInitCounts() {
  return {
    categorias_recurso: 3, recursos: 23, ejemplares: 45, accesorios_recurso: 46,
    reglas_uso: 35, versiones_regla: 35, versiones_terminos: 1,
    usuarios: 55, cuentas_acceso: 55, aceptaciones_terminos: 55,
    auditorias_usuario: 1, configuracion_reservas: 1,
  } as const;
}

export function verifyInitCounts(counts: Record<string, number>) {
  const expected = expectedInitCounts();
  for (const [table, count] of Object.entries(counts)) {
    const desired = expected[table as keyof typeof expected] ?? 0;
    if (count !== desired) throw new Error(`Verificación de init: conteo incompatible (${table}).`);
  }
}

export async function initBusiness(client: SeedClient, prepared: Prepared) {
  return client.transaction(async (tx) => {
    await tx.query(client.raw.sql`SELECT pg_advisory_xact_lock(731025, 1)`.returnsRow({}).build());
    const statement = `LOCK TABLE ${LOCK_TABLES} IN ACCESS EXCLUSIVE MODE`;
    const strings = Object.assign([statement], { raw: [statement] }) as unknown as TemplateStringsArray;
    await tx.query(client.raw.sql(strings).returnsRow({}).build());
    await preflight(client, tx);
    if (Object.values(await countBusiness(client, tx)).some((count) => count !== 0))
      throw new Error('Init exige 25 tablas de negocio vacías; no se modificó ningún dato.');
    const sql = client.sql.public;
    await tx.query(sql.configuracion_reservas.insert([{
      id: 1, pickupWaitMinutes: 30, weeklySchedule: INITIAL_SCHEDULE, version: 1,
    }]).build());
    const seeded = await seedRules(client, prepared.terms, { transaction: tx });
    if (seeded.createdCategories !== 3 || seeded.createdRules !== 35 || seeded.createdTerms !== 1)
      throw new Error('Inicialización de políticas incompleta.');
    const categories = await tx.query(sql.categorias_recurso.select('id', 'nombre').build());
    const categoryIds = new Map<string, string>(categories.map((r) => [String(r.nombre), r.id]));
    if (categoryIds.size !== 3) throw new Error('Categorías inconsistentes.');
    for (const item of INVENTORY) {
      const categoryId = categoryIds.get(item.category);
      if (!categoryId) throw new Error('Categoría de inventario sin vínculo.');
      const resourceId = randomUUID();
      await tx.query(sql.recursos.insert([{
        id: resourceId, categoriaId: categoryId, nombre: item.name, descripcion: item.description,
        activo: true, duracionPrestamoHoras: null,
      }]).build());
      if (item.parts.length) await tx.query(sql.accesorios_recurso.insert(item.parts.map((name) => ({
        id: randomUUID(), recursoId: resourceId, nombre: name,
        nombreNormalizado: normalizeAccessoryName(name), activo: true,
      }))).build());
      await tx.query(sql.ejemplares.insert(item.codes.map((code) => ({
        id: randomUUID(), recursoId: resourceId, codigoInventario: code,
        estado: 'DISPONIBLE' as const, condicionFisica: 'APTO' as const, habilitado: true,
      }))).build());
    }
    const [terms] = await tx.query(sql.versiones_terminos.select('id', 'numero', 'titulo', 'contenido').build());
    if (!terms || terms.numero !== 1 || terms.contenido !== prepared.terms ||
        termsPolicyManifest({ id: terms.id, number: terms.numero, title: terms.titulo, content: terms.contenido })?.ids.length !== OFFICIAL_POLICIES.length)
      throw new Error('Publicación de términos inconsistente.');
    const identities = prepared.people.map((p, i) => ({ person: p, id: randomUUID(), accountId: randomUUID(), hash: prepared.hashes[i] }));
    await tx.query(sql.usuarios.insert(identities.map(({ person, id }) => ({
      id, nombre: person.name, tipoUsuario: person.type,
      identificadorInstitucional: person.identifier, telefono: person.phone,
      vinculacionVigente: true, confianza: '75.00',
    }))).build());
    await tx.query(sql.cuentas_acceso.insert(identities.map(({ person, id, accountId, hash }) => ({
      id: accountId, usuarioId: id, email: person.email, passwordHash: hash, rol: person.role, habilitada: true,
    }))).build());
    await tx.query(sql.aceptaciones_terminos.insert(identities.map(({ id }) => ({
      id: randomUUID(), usuarioId: id, versionTerminosId: terms.id,
    }))).build());
    const administrator = identities.find(({ person }) => person.role === 'ADMINISTRADOR');
    if (!administrator) throw new Error('No hay administrador inicial.');
    await tx.query(sql.auditorias_usuario.insert([{
      usuarioId: administrator.id, accion: 'SEED_ADMINISTRADOR_PRUEBA',
      motivo: 'Cuenta administrativa de prueba creada por inicialización; no acredita aprobación institucional ni consentimiento personal.',
    }]).build());
    const counts = await countBusiness(client, tx);
    verifyInitCounts(counts);
    // Verificar estados, IDs y correspondencias sin imprimir filas personales.
    const [verification] = await tx.query(client.raw.sql`
      SELECT
        (SELECT count(*) FROM public.ejemplares WHERE estado = 'DISPONIBLE' AND "condicionFisica" = 'APTO' AND habilitado) AS copies,
        (SELECT count(*) FROM public.recursos WHERE activo AND "duracionPrestamoHoras" IS NULL) AS resources,
        (SELECT count(*) FROM public.categorias_recurso WHERE activo) AS categories,
        (SELECT count(*) FROM public.versiones_regla v JOIN public.reglas_uso r ON r.id = v."reglaId" AND r."versionVigenteId" = v.id WHERE v.numero = 1 AND v.estado = 'ACTIVA') AS policies,
        (SELECT count(*) FROM public.cuentas_acceso a JOIN public.usuarios u ON u.id = a."usuarioId" WHERE a.habilitada AND u."vinculacionVigente" AND u.confianza = 75.00) AS accounts,
        (SELECT count(*) FROM public.aceptaciones_terminos a JOIN public.usuarios u ON u.id = a."usuarioId" WHERE a."versionTerminosId" = ${terms.id}::uuid) AS acceptances
    `.returnsRow({ copies: 'pg/int8@1', resources: 'pg/int8@1', categories: 'pg/int8@1', policies: 'pg/int8@1', accounts: 'pg/int8@1', acceptances: 'pg/int8@1' }).build());
    if (!verification || Number(verification.copies) !== 45 || Number(verification.resources) !== 23 ||
        Number(verification.categories) !== 3 || Number(verification.policies) !== 35 ||
        Number(verification.accounts) !== 55 || Number(verification.acceptances) !== 55)
      throw new Error('Verificación interna del init fallida; transacción revertida.');
    const versions = await tx.query(sql.versiones_regla.select('id', 'reglaId', 'numero', 'descripcion', 'estado').build());
    const rules = await tx.query(sql.reglas_uso.select('id', 'versionVigenteId').build());
    for (const policy of OFFICIAL_POLICIES) {
      const version = versions.find((row) => row.id === policy.versionId);
      if (!version || version.reglaId !== policy.ruleId || version.numero !== 1 || version.estado !== 'ACTIVA' ||
          version.descripcion !== describeOfficialPolicy(policy, policy.category ? categoryIds.get(
            ({ ELECTRONICOS: 'Electrónicos', LIBROS: 'Libros', DEPORTES: 'Deportes' } as Record<string, string>)[policy.category],
          )! : null) || rules.find((row) => row.id === policy.ruleId)?.versionVigenteId !== version.id)
        throw new Error('Verificación de IDs/metadatos de políticas fallida.');
    }
    const copies = await tx.query(sql.ejemplares.select('recursoId', 'codigoInventario', 'estado', 'condicionFisica', 'habilitado').build());
    const resources = await tx.query(sql.recursos.select('id', 'nombre', 'categoriaId', 'duracionPrestamoHoras', 'activo').build());
    const parts = await tx.query(sql.accesorios_recurso.select('recursoId', 'nombre', 'activo').build());
    for (const item of INVENTORY) {
      const resource = resources.find((r) => r.nombre === item.name && r.categoriaId === categoryIds.get(item.category));
      if (!resource || !resource.activo || resource.duracionPrestamoHoras !== null ||
          JSON.stringify(copies.filter((c) => c.recursoId === resource.id).map((c) => c.codigoInventario).sort()) !== JSON.stringify([...item.codes].sort()) ||
          JSON.stringify(parts.filter((p) => p.recursoId === resource.id && p.activo).map((p) => p.nombre).sort()) !== JSON.stringify([...item.parts].sort()))
        throw new Error('Verificación interna de inventario fallida.');
    }
    const schedule = await tx.query(sql.configuracion_reservas.select('id','version','pickupWaitMinutes','weeklySchedule').build());
    if (schedule.length !== 1 || schedule[0].id !== 1 || schedule[0].version !== 1 ||
        schedule[0].pickupWaitMinutes !== 30 || JSON.stringify(schedule[0].weeklySchedule) !== JSON.stringify(INITIAL_SCHEDULE))
      throw new Error('Verificación interna de horario/revisión fallida.');
    return counts;
  });
}
