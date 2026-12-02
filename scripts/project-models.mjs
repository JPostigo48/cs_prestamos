// Render documental focalizado. No carga el backend, variables de BD ni datos.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { parseContract } from './project-db.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const uml = join(root, 'docs/architecture/uml')
const output = join(root, 'frontend/public/generated/project/diagrams')
const read = path => readFileSync(path, 'utf8')
const domain = parseContract(read(join(root, 'backend/prisma/contract.prisma')))
const { table: tables } = JSON.parse(read(join(root, 'backend/prisma/contract.json'))).storage.namespaces.public.entries
const sharp = createRequire(join(root, 'backend/package.json'))('sharp')
const nameOf = model => model.attributes.find(a => a.name === 'map').positional[0]
const physical = Object.fromEntries(domain.models.map(m => [m.name, nameOf(m)]))
const outgoing = domain.relations.filter(r => r.direction === 'outgoing')

const groups = [
  ['Inventario y configuración', '#E1F2E9', ['CategoriaRecurso', 'Recurso', 'Ejemplar', 'AccesorioRecurso', 'ObservacionEjemplar', 'ConfiguracionReservas']],
  ['Identidad y acceso', '#E4EEF9', ['SolicitudRegistro', 'EvidenciaVinculacion', 'Usuario', 'CuentaAcceso', 'AuditoriaUsuario']],
  ['Reservas y préstamos', '#FFF0D5', ['Reserva', 'Prestamo', 'Devolucion', 'InspeccionDevolucion', 'CierrePrestamo', 'EvidenciaPrestamo']],
  ['Reglas y términos', '#E2F2F1', ['ReglaUso', 'VersionRegla', 'VersionTerminos', 'AceptacionTerminos']],
  ['Incumplimientos y revisión', '#F9E8E4', ['Incumplimiento', 'AjusteIncumplimiento', 'Sancion', 'Apelacion']],
]

function databaseSource() {
  const groupNames = groups.flatMap(([, , names]) => names)
  if (new Set(groupNames).size !== groupNames.length || groupNames.length !== domain.models.length ||
      Object.keys(tables).length !== domain.models.length) throw Error('Revisar la cobertura de tablas/contextos')
  return groups.flatMap(([, color, names]) => names.map(name => {
    const model = domain.models.find(m => m.name === name)
    const table = tables[physical[name]]
    const rels = outgoing.filter(r => r.owner === name)
    const fields = model.fields.filter(f => f.kind !== 'relation')
    if (fields.length !== Object.keys(table.columns).length || rels.length !== (table.foreignKeys ?? []).length)
      throw Error('Contrato físico desalineado: ' + name)
    const lines = ['@startuml bd-' + name, '!include estilo-modelos.iuml', 'left to right direction',
      'skinparam nodesep 14', 'skinparam ranksep 78', 'entity "' + physical[name] + '" as T ' + color + ' {']
    for (const f of fields) {
      const col = table.columns[f.name]
      const keys = []
      if (table.primaryKey.columns.includes(f.name)) keys.push('PK')
      if (rels.some(r => r.fields.includes(f.name))) keys.push('FK')
      if (table.uniques?.some(u => u.columns.length === 1 && u.columns[0] === f.name)) keys.push('UQ')
      const p = col.typeParams ?? {}
      const params = [p.length ?? p.precision, p.scale].filter(k => k !== undefined)
      const type = col.nativeType.replace('character varying', 'varchar') + (params.length ? '(' + params.join(',') + ')' : '')
      lines.push('  {field} ' + f.name + ' : ' + type + (col.nullable ? ' ?' : '') + (keys.length ? '  [' + keys.join(', ') + ']' : ''))
    }
    const uniques = [
      ...(table.uniques ?? []).filter(u => u.columns.length > 1).map(u => 'UQ (' + u.columns.join(', ') + ')'),
      ...(table.indexes ?? []).filter(i => i.unique).flatMap(i => [
        'UQ (' + i.columns.join(', ') + ')',
        ...(i.where ? i.where.replaceAll('"', '').split(' AND ').map((s, j) => (j ? '  y ' : '  si ') + s) : []),
      ]),
    ]
    if (uniques.length) lines.push('  --', ...uniques.map(line => '  {field} ' + line))
    lines.push('}')
    rels.forEach((r, i) => {
      if (!table.foreignKeys.some(k => k.target.tableName === physical[r.target] &&
        k.source.columns.toString() === r.fields.toString() && k.target.columns.toString() === r.references.toString()))
        throw Error('FK desalineada: ' + name + '.' + r.field)
      lines.push('entity "' + physical[r.target] + '" as F' + i + ' <<referencia>> #F6F8FA')
      // El rol va en el destino: incluso las tablas con muchas FK se leen sin rótulos sobre las líneas.
      lines.push('T ' + (r.sourceCardinality === '0..1' ? '|o' : '}o') + '--' +
        (r.targetCardinality === '0..1' ? 'o|' : '||') + ' F' + i)
      lines.push('F' + i + ' : ' + r.fields.join(', ') + ' → ' + r.references.join(', '))
    })
    return lines.concat('@enduml').join('\n')
  })).join('\n\n') + '\n'
}

const facets = [
  ['circulacion', 'Circulación', 'Usuario y ejemplar se vinculan por dos historiales.', '#FFF0D5'],
  ['cierre', 'Devolución, inspección y cierre', 'Como máximo un registro de cada tipo por préstamo.', '#FFF0D5'],
  ['inventario', 'Catálogo y unidades físicas', 'La plantilla de accesorios pertenece al recurso.', '#E1F2E9'],
  ['instantaneas', 'Configuración histórica', 'La operación conserva lo acordado al reservar.', '#E1F2E9'],
  ['identidad', 'Identidad y acceso', 'La cuenta y el usuario tienen identidades distintas.', '#E4EEF9'],
  ['publicaciones', 'Política publicada y aceptación', 'Aceptar términos no equivale a publicar reglas.', '#E2F2F1'],
  ['episodios', 'Origen y ajuste de una falta', 'La versión y el contexto explican cada cargo.', '#F9E8E4'],
  ['revision', 'Sanción y apelación', 'Una apelación por incumplimiento, no una colección por sanción.', '#F9E8E4'],
]
const dbSlug = ['inventario', 'identidad', 'circulacion', 'politica', 'incumplimientos']
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const txt = (x, y, size, content, weight = 400, fill = '#19354A') =>
  `<text x="${x}" y="${y}" font-family="Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(content)}</text>`

// Preservar los vectores y la escala tipográfica: solo se traslada cada dibujo.
// Ninguna FK atraviesa una lámina: los extremos externos nombran la tabla real.
function artwork(temp, id) {
  const svg = read(join(temp, id + '.svg'))
  const dims = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)
  if (!dims || /Syntax Error|Error line/i.test(svg)) throw Error('SVG inválido: ' + id)
  const body = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>'))
    .replace(/<!--[\s\S]*?-->/g, '')
    // El halo mantiene las multiplicidades legibles aun sobre una línea diagonal.
    .replaceAll('<text fill="#173953"', '<text style="paint-order:stroke;stroke:white;stroke-width:3px;stroke-linejoin:round" fill="#173953"')
    .replace(/\bid="([^"]+)"/g, (_, key) => 'id="' + id + '-' + key + '"')
    .replace(/url\(#([^)]*)\)/g, (_, key) => 'url(#' + id + '-' + key + ')')
  return { w: +dims[1], h: +dims[2], body }
}

function layout(title, notes, columns) {
  const margin = 28, gap = 16
  // Las láminas parciales son más angostas: envolver la leyenda, nunca recortarla.
  const notesLines = columns.length === 1 ? notes.flatMap(note => {
    const lines = ['']
    for (const word of note.split(' ')) {
      if ((lines.at(-1) + ' ' + word).length > 72) lines.push('')
      lines[lines.length - 1] = (lines.at(-1) + ' ' + word).trim()
    }
    return lines
  }) : notes
  const top = 85 + notesLines.length * 22
  let x = margin, maxY = 0, body = ''
  for (const col of columns) {
    const width = Math.max(...col.map(c => Math.max(c.w + 26, c.label.length * 10 + 54, c.detail.length * 7.8 + 30)))
    let y = top
    for (const c of col) {
      const h = c.h + (c.detail ? 77 : 54)
      body += `<rect x="${x}" y="${y}" width="${width}" height="${h}" rx="10" fill="white" stroke="#C6D5DE"/>`
      body += `<rect x="${x+1}" y="${y+1}" width="${width-2}" height="37" rx="9" fill="${c.color}"/>`
      body += txt(x+13, y+25, 16, c.label, 700)
      if (c.detail) body += txt(x+13, y+57, 14, c.detail)
      body += `<g transform="translate(${x+(width-c.w)/2},${y+(c.detail?65:43)})">${c.body}</g>`
      y += h + gap
    }
    maxY = Math.max(maxY, y)
    x += width + gap
  }
  const w = Math.ceil(Math.max(x + margin-gap, 610)), h = Math.ceil(maxY + 12)
  const heading = txt(margin, 29, 13, 'CS PRÉSTAMOS     /     v0.2.7     /     MODELOS DEL SISTEMA', 700, '#286478') + txt(margin, 65, 30, title, 700)
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><title>${esc(title)}</title><rect width="100%" height="100%" fill="#F3F7F9"/>${heading}${notesLines.map((n,i)=>txt(margin, 91+i*22, 15,n)).join('')}${body}</svg>`
}
const domainKey = ['1 = uno · 0..1 = opcional · 0..* = cero o más · 1..* = uno o más. ◆ composición · Línea punteada: vínculo sin FK.',
  'Raíz = entrada al agregado. El módulo identifica el contexto; los nombres repetidos designan la misma clase.',
  'Las multiplicidades cuentan historial, no operaciones simultáneas.']
const dbKey = ['PK primaria   ·   FK foránea   ·   UQ única   ·   ? admite NULL; los demás campos son NOT NULL.',
  'Pata de cuervo: muchos; círculo: mínimo cero; barra: uno. Leer ambos extremos. La caja «referencia» nombra el destino de la FK.']
async function publish(dir, id, svg) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, id + '.svg'), svg)
  await sharp(Buffer.from(svg), { density: 144 }).png({ palette: false }).toFile(join(dir, id + '.png'))
}

export async function generateModels() {
  const jar = process.env.PLANTUML_JAR
  if (!jar) throw Error('Defina PLANTUML_JAR para renderizar los modelos')
  const physicalSource = join(uml, 'modelo-base-datos.puml')
  writeFileSync(physicalSource, databaseSource())
  const temp = mkdtempSync(join(tmpdir(), 'cs-modelos-'))
  try {
    execFileSync('java', ['-Djava.awt.headless=true', '-jar', resolve(jar), '-charset', 'UTF-8', '-tsvg', '-o', temp,
      join(uml, 'modelo-dominio.puml'), physicalSource], { stdio: 'inherit' })
    const partial = join(output, 'contextos')
    const domains = facets.map(([id, title, detail, color], i) => ({ ...artwork(temp, 'dom-' + id), id,
      label: 'D' + (i + 1) + '   /   ' + title, detail, color }))
    await publish(output, 'modelo-dominio', layout('Modelo de dominio', [...domainKey,
      'Estudiante: una reserva confirmada O un préstamo activo. Docentes y administrativos: varias unidades distintas. Cada ejemplar: una ocupación abierta.'],
      [domains.slice(0,2), domains.slice(2,4), domains.slice(4,6), domains.slice(6,8)]))
    for (const d of domains) await publish(partial, 'dom-' + d.id, layout(d.label.slice(7), domainKey, [[d]]))
    const sections = groups.map(([label, color, names], i) => names.map((name, j) => ({
      ...artwork(temp, 'bd-' + name), color, label: (i+1) + '.' + (j+1) + '   /   ' + label, detail: '',
    })))
    await publish(output, 'modelo-base-datos', layout('Modelo físico de base de datos', [...dbKey,
      'PostgreSQL · esquema public · ' + domain.models.length + ' tablas · ' + outgoing.length + ' claves foráneas · columnas y tipos nativos del contrato Prisma 8.'], sections))
    for (const [i, section] of sections.entries()) {
      const half = Math.ceil(section.length / 2)
      await publish(partial, 'bd-' + dbSlug[i], layout(groups[i][0], dbKey, [section.slice(0,half), section.slice(half)]))
    }
    writeFileSync(join(output, 'contextos.json'), JSON.stringify({
      'modelo-dominio': facets.map(([id, title]) => ({ file: 'dom-' + id, title })),
      'modelo-base-datos': groups.map(([title], i) => ({ file: 'bd-' + dbSlug[i], title })),
    }, null, 2) + '\n')
    copyFileSync(join(output, 'modelo-dominio.png'), join(root, 'out/docs/architecture/uml/modelo-dominio/ModeloDominio.png'))
  } finally { rmSync(temp, { recursive: true, force: true }) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await generateModels()
