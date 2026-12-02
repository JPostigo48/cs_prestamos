import { readFile } from 'node:fs/promises';
import { TextDecoder } from 'node:util';
import { validateInventory } from './data/inventory.js';
import { OFFICIAL_POLICIES } from '../../src/modules/rules/domain/official-policy.catalog.js';
import { termsPolicyManifest } from '../../src/modules/rules/domain/public-terms-policy.js';

export class SeedInputError extends Error {
  constructor(message: string) { super(`Entradas del seed: ${message}`); }
}

/** Parser CSV RFC 4180 estricto: no imprime ni incorpora contenido de filas a errores. */
export function parseCsv(bytes: Uint8Array): string[][] {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, ''); }
  catch { throw new SeedInputError('codificación UTF-8 inválida'); }
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, closed = false, atStart = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else cell += c;
    } else if (c === '"' && atStart) { quoted = true; atStart = false; }
    else if (c === ',') { row.push(cell); cell = ''; atStart = true; closed = false; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = ''; atStart = true; closed = false;
    } else if (c === '"' || closed || c === '\r') throw new SeedInputError('comillas o salto de línea CSV inválidos');
    else { cell += c; atStart = false; }
  }
  if (quoted) throw new SeedInputError('comillas CSV sin cerrar');
  if (row.length || cell || !atStart) rows.push([...row, cell]);
  if (!rows.length || rows.some((r) => r.length !== rows[0].length)) throw new SeedInputError('CSV vacío o ancho de fila inconsistente');
  return rows;
}

const USER_HEADERS = ['Nro','Nombre_Completo','Correo_Institucional','Codigo_CUI','Telefono','Tipo_Institucional','Rol_Acceso'];
const CREDENTIAL_HEADERS = ['Nombre','Correo','Identificador institucional','Rol','Contrasena inicial'];

export interface PreparedPerson {
  name: string; email: string; identifier: string; phone: string;
  type: 'ESTUDIANTE' | 'DOCENTE' | 'ADMINISTRATIVO';
  role: 'USUARIO' | 'OPERADOR' | 'ADMINISTRADOR';
  password: string;
}
function emailKey(email: string) { return email.trim().toLowerCase(); }
function idKey(id: string) { return id.trim().toUpperCase(); }

export function validatePeople(users: string[][], credentials: string[][]): PreparedPerson[] {
  if (JSON.stringify(users[0]) !== JSON.stringify(USER_HEADERS) ||
      JSON.stringify(credentials[0]) !== JSON.stringify(CREDENTIAL_HEADERS))
    throw new SeedInputError('cabeceras inesperadas');
  if (users.length !== 56 || credentials.length !== 56) throw new SeedInputError('se requieren 55 registros en cada CSV');
  const byId = new Map<string, string[]>();
  const credentialEmails = new Set<string>();
  for (const row of credentials.slice(1)) {
    const id = idKey(row[2]); const email = emailKey(row[1]);
    if (!id || !email || byId.has(id) || credentialEmails.has(email)) throw new SeedInputError('identificador o correo duplicado/vacío en credenciales');
    byId.set(id, row); credentialEmails.add(email);
  }
  const seenId = new Set<string>(), seenEmail = new Set<string>(), seenNro = new Set<string>();
  const people: PreparedPerson[] = [];
  for (const row of users.slice(1)) {
    const [nro, name, email, identifier, phone, type, role] = row;
    const id = idKey(identifier); const mail = emailKey(email);
    if (!nro || seenNro.has(nro) || !id || seenId.has(id) || !mail || seenEmail.has(mail))
      throw new SeedInputError('identificador o correo duplicado/vacío en usuarios');
    seenNro.add(nro); seenId.add(id); seenEmail.add(mail);
    const credential = byId.get(id);
    if (!credential || credential[0].trim() !== name.trim() || emailKey(credential[1]) !== mail ||
        credential[3].trim() !== role.trim() || !credential[4] || !name.trim() ||
        !['ESTUDIANTE','DOCENTE','ADMINISTRATIVO'].includes(type.trim().toUpperCase()) ||
        !['USUARIO','OPERADOR','ADMINISTRADOR'].includes(role.trim().toUpperCase()) ||
        !/^\+?[0-9 ()-]{6,20}$/.test(phone.trim()) || !/^[^\s@]+@unsa\.edu\.pe$/i.test(mail))
      throw new SeedInputError('identidad, dominio, teléfono, contraseña o rol incompatible entre CSV');
    people.push({ name: name.trim(), email: mail, identifier: identifier.trim(), phone: phone.trim(),
      type: type.trim().toUpperCase() as PreparedPerson['type'], role: role.trim().toUpperCase() as PreparedPerson['role'], password: credential[4] });
  }
  if (people.filter((p) => p.type === 'ESTUDIANTE').length !== 48 ||
      people.filter((p) => p.type === 'DOCENTE').length !== 5 ||
      people.filter((p) => p.type === 'ADMINISTRATIVO').length !== 2 ||
      people.filter((p) => p.role === 'USUARIO').length !== 53 ||
      people.filter((p) => p.role === 'OPERADOR').length !== 1 ||
      people.filter((p) => p.role === 'ADMINISTRADOR').length !== 1 ||
      people.some((p) => p.role !== 'USUARIO' && p.type !== 'ADMINISTRATIVO'))
    throw new SeedInputError('distribución de tipos y roles incompatible');
  return people;
}

export async function prepareInputs() {
  // Rutas relativas al módulo; nunca requieren cwd ni crean un cliente.
  const [users, credentials, terms] = await Promise.all([
    readFile(new URL('../../seed-private/usuarios_unsa_2026-v2.csv', import.meta.url)),
    readFile(new URL('../../seed-private/credenciales_unsa_2026.csv', import.meta.url)),
    readFile(new URL('../../../docs/requirements/terms-and-conditions.md', import.meta.url), 'utf8'),
  ]);
  const people = validatePeople(parseCsv(users), parseCsv(credentials));
  validateInventory();
  if (OFFICIAL_POLICIES.length !== 35 || new Set(OFFICIAL_POLICIES.map((p) => p.versionId)).size !== 35 || !terms.trim())
    throw new SeedInputError('catálogo o términos incompatibles');
  if (/<!--\s*epcc\.policy-versions\/v1:/i.test(terms))
    throw new SeedInputError('el Markdown editorial ya contiene un manifiesto; no duplicarlo');
  const published = `${terms.trimEnd()}\n\n<!-- epcc.policy-versions/v1: ${JSON.stringify(OFFICIAL_POLICIES.map((p) => p.versionId))} -->\n`;
  const manifest = termsPolicyManifest({ id: 'initial', number: 1, title: '', content: published });
  if (!manifest || manifest.legacy || manifest.ids.length !== 35)
    throw new SeedInputError('no se pudo verificar el manifiesto de términos');
  return { people, terms: published };
}
