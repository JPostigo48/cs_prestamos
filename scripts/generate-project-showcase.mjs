import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { parseContract } from './project-db.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(root, 'frontend/public/generated/project')
const diagramOutput = join(output, 'diagrams')
const termsSource = 'docs/requirements/terms-and-conditions.md'
function generateCanonicalTerms() {
  json('terms.json', { source: termsSource, content: read(termsSource) })
}
if (process.argv.includes('--technical-only')) {
  generateDb()
  generateCanonicalTerms()
  writeFileSync(join(output, 'openapi.json'), readFileSync(join(root, 'backend/openapi.json')))
  process.exit(0)
}
const globalDomain = { title: 'Modelo de dominio global', source: 'docs/architecture/uml/modelo-dominio-global.puml', file: 'modelo-dominio-global.svg', type: 'Dominio' }
const detailedDomain = { title: 'Modelo de dominio · detalle por contextos', source: 'docs/architecture/uml/modelo-dominio.puml', file: 'modelo-dominio.svg', type: 'Dominio' }
if (process.argv.includes('--domain-global-only')) {
  await renderGlobalDomain()
  const manifest = JSON.parse(readFileSync(join(output, 'architecture.json'), 'utf8'))
  const views = [globalDomain, detailedDomain].map(({ title, source, type, file }) =>
    ({ title, source, image: '/generated/project/diagrams/' + file, type }))
  manifest.diagrams = [...views, ...manifest.diagrams.filter(d => !views.some(v => v.source === d.source))]
  json('architecture.json', manifest)
  process.exit(0)
}
if (process.argv.includes('--models-only')) {
  await (await import('./project-models.mjs')).generateModels()
  process.exit(0)
}
function generateDb() {
  const database = parseContract(readFileSync(join(root, 'backend/prisma/contract.prisma'), 'utf8'))
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, 'db.json'), `${JSON.stringify(database, null, 2)}\n`)
  process.stdout.write(`Project DB: ${database.models.length} modelos, ${database.enums.length} enums, ${database.relations.length} direcciones de relación.\n`)
}
if (process.argv.includes('--db-only')) {
  generateDb()
  process.exit(0)
}
// Actualización focalizada: sin diagramas, planificación ni archivos personales.
if (process.argv.includes('--openapi-only')) {
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, 'openapi.json'), readFileSync(join(root, 'backend/openapi.json')))
  process.stdout.write('Project Showcase: OpenAPI sincronizado.\n')
  process.exit(0)
}
if (process.argv.includes('--team-only')) {
  mkdirSync(output, { recursive: true })
  generateTeam()
  process.stdout.write('Project Showcase: avances académicos sincronizados.\n')
  process.exit(0)
}
mkdirSync(output, { recursive: true })

function read(path) {
  return readFileSync(join(root, path), 'utf8')
}

function sourcePath(path) {
  return relative(root, path).replaceAll('\\', '/')
}

function frontMatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return {}
  return Object.fromEntries(match[1].split(/\r?\n/).filter(Boolean).map((line) => {
    const separator = line.indexOf(':')
    return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()]
  }))
}

function section(markdown, heading) {
  const normalized = markdown.replaceAll('\r\n', '\n')
  const start = normalized.indexOf(`${heading}\n`)
  if (start < 0) return ''
  const body = normalized.slice(start + heading.length + 1)
  const next = body.search(/^## /m)
  return (next < 0 ? body : body.slice(0, next)).trim()
}

function plain(value) {
  return value.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`]/g, '').trim()
}

function rawTable(markdown) {
  return markdown.split(/\r?\n/)
    .filter((line) => line.startsWith('|') && !/^\|[\s:|-]+\|?$/.test(line))
    .slice(1)
    .map((line) => line.slice(1, -1).split('|').map((cell) => cell.trim()))
}

function table(markdown) {
  return rawTable(markdown).map((row) => row.map(plain))
}

function firstParagraph(markdown) {
  return plain(markdown.split(/\r?\n\s*\r?\n/)[0] ?? '').replace(/\s+/g, ' ')
}

function json(name, value) {
  writeFileSync(join(output, name), `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

const projectReadme = read('README.md')
const technologies = table(section(projectReadme, '## Tecnologías'))
  .map(([area, technology]) => ({ area, technology }))

const sprintDirectory = join(root, 'docs/planning/sprints')
const sprints = readdirSync(sprintDirectory)
  .filter((name) => /^sprint-\d\d\.md$/.test(name))
  .sort()
  .map((name) => {
    const path = join(sprintDirectory, name)
    const markdown = readFileSync(path, 'utf8')
    const meta = frontMatter(markdown)
    const result = firstParagraph(section(markdown, '## Resultado del sprint'))
    return {
      sprint: Number(meta.sprint),
      name: meta.name,
      status: meta.status,
      version: meta.version,
      objective: firstParagraph(section(markdown, '## Objetivo')),
      result: result === 'Pendiente.' ? '' : result,
      members: table(section(markdown, '## Integrantes y responsabilidades'))
        .map(([member, responsibility, branch = '']) => ({ name: member, responsibility, branch })),
      planIds: [...new Set(markdown.match(/PLAN-\d\d/g) ?? [])],
      source: sourcePath(path),
    }
  })

json('planning.json', {
  project: plain(projectReadme.match(/^# (.+)$/m)?.[1] ?? 'Sistema de gestión de préstamos universitarios'),
  technologies,
  sprints,
})

const backlog = read('docs/planning/backlog.md')
  .split(/\r?\n/)
  .filter((line) => /^\| [A-Z]+-\d\d \|/.test(line))
  .map((line) => {
    const [id, description, module, owner, priority, sprint, version, status] = line.slice(1, -1).split('|').map(plain)
    return { id, description, module, owner, priority, sprint, version, status }
  })
json('backlog.json', backlog)

const workflow = read('docs/planning/git-workflow.md')
json('git.json', {
  branchTypes: table(section(workflow, '## Ramas temporales')).map(([prefix, purpose]) => ({ prefix, purpose })),
  integrationPaths: table(section(workflow, '## Integración a develop'))
    .map(([origin, method, review]) => ({ origin, method, review })),
  versions: table(section(workflow, '## Versión objetivo por sprint'))
    .map(([sprint, version, prefix]) => ({ sprint, version, prefix })),
  source: 'docs/planning/git-workflow.md',
})

function generateTeam() {
  const source = 'docs/planning/academic-progress.md'
  const markdown = read(source)
  const members = table(section(markdown, '## Integrantes'))
    .map(([initials, name]) => ({ initials, name }))
  const milestones = rawTable(section(markdown, '## Entregas'))
    .map(([id, title, kind, date, status, outcome, ...updates]) => ({
      id, title, kind, date: date || null, status, outcome,
      progress: Object.fromEntries(members.map((member, index) => [
        member.initials, updates[index].split('<br>').map((point) => point.trim()),
      ])),
    }))
  json('team.json', {
    source,
    members,
    milestones,
  })
}
generateTeam()

if (process.argv.includes('--planning-only')) {
  process.stdout.write(`Project Showcase: planificación y equipo sincronizados (${sprints.length} sprints).\n`)
  process.exit(0)
}

generateDb()
mkdirSync(diagramOutput, { recursive: true })

const diagrams = [
  globalDomain, detailedDomain,
  { title: 'Arquitectura modular por capas', source: 'docs/architecture/uml/arquitectura-modular.puml', file: 'arquitectura-modular.svg', type: 'Arquitectura' },
]

const structurizrSource = 'docs/architecture/structurizr/workspace.dsl'
const structurizrViews = [
  ['MapaContextosDDD', 'Mapa de contextos DDD', 'mapa-contextos-ddd.svg'],
  ['InternaPrestamos', 'Préstamos — vista interna', 'interna-prestamos.svg'],
  ['InternaInventario', 'Inventario — vista interna', 'interna-inventario.svg'],
  ['InternaUsuarios', 'Usuarios — vista interna', 'interna-usuarios.svg'],
  ['InternaReglasTerminos', 'Reglas y términos — vista interna', 'interna-reglas-terminos.svg'],
  ['InternaConfianza', 'Confianza — vista interna', 'interna-confianza.svg'],
  ['InternaAutenticacion', 'Autenticación — vista interna', 'interna-autenticacion.svg'],
]

function renderPlantUml(source, destination, transform = svg => svg) {
  const svg = execFileSync('java', ['-jar', process.env.PLANTUML_JAR, '-charset', 'UTF-8', '-tsvg', '-pipe'], {
    input: source,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  if (!svg.includes('<svg') || /Syntax Error|Error line/i.test(svg)) {
    throw new Error(`PlantUML no generó un SVG válido: ${destination}`)
  }
  const rendered = transform(svg)
  writeFileSync(join(diagramOutput, destination), rendered, 'utf8')
  return rendered
}

async function renderGlobalDomain() {
  if (!process.env.PLANTUML_JAR) throw new Error('Defina PLANTUML_JAR para renderizar el UML global')
  mkdirSync(diagramOutput, { recursive: true })
  const { readableEnds } = await import('./global-domain-svg.mjs')
  const svg = renderPlantUml(read(globalDomain.source), globalDomain.file, readableEnds)
  const sharp = createRequire(join(root, 'backend/package.json'))('sharp')
  await sharp(Buffer.from(svg), { density: 144 }).flatten({ background: 'white' }).png()
    .toFile(join(diagramOutput, 'modelo-dominio-global.png'))
}

if (process.env.PLANTUML_JAR) {
  await renderGlobalDomain()
  await (await import('./project-models.mjs')).generateModels()
  for (const diagram of diagrams.filter(item => item.type !== 'Dominio')) renderPlantUml(read(diagram.source), diagram.file)
}

if (process.env.STRUCTURIZR_JAR) {
  if (!process.env.PLANTUML_JAR) throw new Error('La exportación de Structurizr requiere PLANTUML_JAR')
  const temporary = mkdtempSync(join(tmpdir(), 'project-showcase-structurizr-'))
  try {
    execFileSync('java', [
      '-jar', process.env.STRUCTURIZR_JAR,
      'export', '-workspace', join(root, structurizrSource),
      '-format', 'plantuml', '-output', temporary,
    ], { stdio: 'pipe' })
    for (const [key, title, file] of structurizrViews) {
      const exported = readdirSync(temporary).find((name) => name.endsWith(`_${key}.puml`))
      if (!exported) throw new Error(`No se exportó la vista ${title}`)
      renderPlantUml(readFileSync(join(temporary, exported), 'utf8'), file)
    }
  } finally {
    if (resolve(temporary).startsWith(`${resolve(tmpdir())}${sep}`)) rmSync(temporary, { recursive: true, force: true })
  }
}

json('architecture.json', {
  diagrams: [...diagrams, ...structurizrViews.map(([, title, file]) => ({
    title, source: structurizrSource, file, type: 'Contextos',
  }))].map(({ title, source, file, type }) => ({
    title,
    source,
    image: existsSync(join(diagramOutput, file)) ? `/generated/project/diagrams/${file}` : null,
    type,
  })),
  structurizr: structurizrSource,
})

const openApiSource = join(root, 'backend/openapi.json')
generateCanonicalTerms()
if (existsSync(openApiSource)) {
  writeFileSync(join(output, 'openapi.json'), readFileSync(openApiSource))
} else {
  rmSync(join(output, 'openapi.json'), { force: true })
}

process.stdout.write(`Project Showcase: ${sprints.length} sprints y ${backlog.length} tareas.\n`)
