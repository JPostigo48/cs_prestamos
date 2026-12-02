import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { load, loadComponent, testEnvironment, session } from './helpers/modules.mjs'
import { mount, flush, find, findAll, event, model, text } from './helpers/renderer.mjs'
import { compatibility, inventoryCopy, inventoryResource } from './helpers/inventory-compatibility-fixtures.mjs'

const auth = await load('modules/auth/api/auth-api')
const Users = await loadComponent('modules/users/pages/UsersManagementPage')
const Actions = await loadComponent('modules/users/components/UserActionsDialog')
const Appeals = await loadComponent('modules/trust/pages/AppealsPage')
const Editor = await loadComponent('modules/inventory/components/ResourceEditorDialog')
const Copies = await loadComponent('modules/inventory/components/CopyManager')
const user = { id: 'admin-visual-user', name: 'Usuario confirmado', userType: 'ESTUDIANTE', institutionalId: 'TEST-001', hasCurrentAffiliation: true, trustPercentage: 90 }
const resource = inventoryResource(true, { id: 'admin-visual-resource', nombre: 'Recurso confirmado', categoriaId: 'cat', descripcion: 'Descripción real', availableCopies: 1, totalCopies: 2, registeredStock: { libres: 1, prestados: 1, retenidos: 0, reservados: 0 } })
const category = { id: 'cat', nombre: 'Electrónicos', tiempoMaximoPrestamoDias: 1, tiempoMaximoPrestamoHoras: 24 }
beforeEach(() => { testEnvironment(); auth.saveSession(session('ADMINISTRADOR')) })

test('usuarios: busca en el servidor con debounce, total real, paginación y filtros exactos', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  const fixtures = Array.from({ length: 61 }, (_, index) => ({
    ...user, id: `fixture-${index}`, institutionalId: `TEST-${index}`, name: index < 40 ? `Persona ${index}` : `Ejemplo Mirador ${index}`,
  }))
  globalThis.fetch = async url => {
    const query = new URL(url, 'http://test.invalid').searchParams
    calls.push(Object.fromEntries(query))
    const matches = fixtures.filter(item =>
      (!query.has('name') || item.name.toLowerCase().includes(query.get('name').toLowerCase())) &&
      (!query.has('institutionalId') || item.institutionalId === query.get('institutionalId')) &&
      (!query.has('userType') || item.userType === query.get('userType')))
    const page = Number(query.get('page')), limit = Number(query.get('limit'))
    return Response.json({ items: matches.slice((page - 1) * limit, page * limit), total: matches.length, page, limit })
  }
  const app = mount(Users)
  try {
    await flush()
    assert.equal(findAll(app.root, n => n.tag === 'h1').length, 0)
    assert.doesNotMatch(text(app.root), /Solicitudes y alta de cuentas|F10|contrato provisional|Mirador/)
    assert.match(text(app.root), /Buscar por nombre/)
    const [idInput, nameInput] = findAll(app.root, n => n.tag === 'input')
    const next = () => findAll(app.root, n => n.tag === 'button' && n.props['aria-label'] === 'Página siguiente')[0]
    await model(nameInput, '  mi  ')
    t.mock.timers.tick(300); await flush()
    assert.equal(calls.length, 1)
    await event(next(), 'click')
    assert.equal(calls.at(-1).page, '2')
    await model(nameInput, '  RAD  ')
    t.mock.timers.tick(299); await flush()
    assert.equal(calls.length, 2)
    t.mock.timers.tick(1); await flush()
    assert.deepEqual(calls.at(-1), { name: 'RAD', page: '1', limit: '20' })
    assert.match(text(app.root), /Usuarios\s*\(21\).*Ejemplo Mirador 40/s)
    await event(next(), 'click')
    assert.equal(calls.at(-1).page, '2')
    assert.match(text(app.root), /Ejemplo Mirador 60/)

    await model(find(app.root, 'select'), 'ESTUDIANTE')
    assert.equal(calls.at(-1).page, '1')
    await model(idInput, ' TEST-45 ')
    t.mock.timers.tick(300); await flush()
    const otherFilters = { institutionalId: 'TEST-45', userType: 'ESTUDIANTE', page: '1', limit: '20' }
    assert.deepEqual(calls.at(-1), { ...otherFilters, name: 'RAD' })
    assert.match(text(app.root), /Usuarios\s*\(1\)/)
    await model(nameInput, 'Sin coincidencia')
    t.mock.timers.tick(300); await flush()
    assert.match(text(app.root), /Usuarios\s*\(0\).*No hay usuarios que coincidan/s)
    await model(nameInput, 'ra')
    assert.deepEqual(calls.at(-1), otherFilters)
    assert.match(text(app.root), /Ejemplo Mirador 45/)
    await model(nameInput, 'Mirador')
    t.mock.timers.tick(300); await flush()
    await model(nameInput, '')
    assert.deepEqual(calls.at(-1), otherFilters)
  } finally { app.unmount() }
})

test('usuarios: no publica respuestas previas y cancela el debounce al desmontar', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  globalThis.fetch = (url, { signal }) => new Promise(resolve => calls.push({ url, signal, resolve }))
  const app = mount(Users)
  try {
    const name = findAll(app.root, n => n.tag === 'input' && n.props.type === 'search')[0]
    const result = name => Response.json({ items: [{ ...user, name }], total: 1, page: 1, limit: 20 })
    await model(name, 'Gama')
    assert.equal(calls[0].signal.aborted, true)
    calls[0].resolve(result('Resultado inicial obsoleto'))
    await flush()
    assert.doesNotMatch(text(app.root), /Resultado inicial obsoleto/)
    t.mock.timers.tick(300); await flush()
    await model(name, 'Delta')
    assert.equal(calls[1].signal.aborted, true)
    t.mock.timers.tick(300); await flush()
    calls[2].resolve(result('Resultado Delta'))
    await flush()
    calls[1].resolve(result('Resultado Gama obsoleto'))
    await flush()
    assert.match(text(app.root), /Resultado Delta/)
    assert.doesNotMatch(text(app.root), /Resultado Gama obsoleto/)
    await model(name, 'Borrador sin confirmar')
  } finally { app.unmount() }
  t.mock.timers.tick(300); await flush()
  assert.equal(calls.length, 3)
})

test('cuenta y rol: lectura al abrir el diálogo, permiso confirmado y cambio con accountId', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options })
    if (url.includes('/sanctions')) return Response.json([])
    const account = { id: 'admin-visual-account', userId: user.id, email: 'visual@example.invalid', role: options.method === 'PATCH' ? 'OPERADOR' : 'USUARIO', enabled: true }
    return Response.json(options.method === 'PATCH' ? account : { items: [account] })
  }
  const app = mount(Actions, { user })
  try {
    await flush()
    assert.equal(calls.filter(c => c.url.includes('/auth/accounts')).length, 1)
    assert.ok(!calls.some(c => c.url.includes('/sanctions') || c.url.includes('/rules')))
    assert.match(text(app.root), /visual@example.invalid/)
    assert.doesNotMatch(text(app.root), /admin-visual-account/)
    assert.doesNotMatch(text(app.root), /F10|F11|F12/)
    const role = findAll(app.root, n => n.tag === 'select')[0]
    await model(role, 'OPERADOR')
    await event(find(app.root, 'form'), 'submit')
    const write = calls.find(c => c.options.method === 'PATCH')
    assert.ok(write.url.endsWith('/auth/accounts/admin-visual-account'))
    assert.deepEqual(JSON.parse(write.options.body), { role: 'OPERADOR' })
    assert.match(text(app.root), /Rol actualizado/)
  } finally { app.unmount() }
})

test('apelaciones: bandeja automática, titular real, resolución con fundamento y lectura posterior', async () => {
  const calls = []
  const appeal = { id: 'admin-visual-appeal', violationId: 'violation-real', userId: user.id, sanctionId: null, status: 'PENDIENTE', reason: 'Argumento confirmado', submittedAt: '2026-10-20T10:00:00Z', resolution: null, resolvedAt: null, resolvedByAccountId: null }
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options })
    if (url.includes('/users/')) return Response.json(user)
    if (options.method === 'PATCH') return Response.json({ ...appeal, status: 'ACEPTADA', resolution: 'Fundamento de prueba' })
    return Response.json({ items: [appeal], total: 1, page: 1, limit: 20 })
  }
  const app = mount(Appeals)
  try {
    await flush()
    assert.equal(calls.filter(c => c.url.includes('/appeals?')).length, 1)
    assert.equal(calls.filter(c => c.url.includes('/sanctions/')).length, 0)
    assert.match(text(app.root), /Usuario confirmado/)
    assert.match(text(app.root), /Argumento del apelante/)
    await event(find(app.root, 'button', 'Aprobar apelación'), 'click')
    const dialog = find(app.root, 'dialog')
    assert.equal(find(dialog, 'button', 'Confirmar resolución').props.disabled, true)
    await model(find(dialog, 'textarea'), 'Fundamento de prueba')
    await event(find(dialog, 'form'), 'submit')
    assert.deepEqual(JSON.parse(calls.find(c => c.options.method === 'PATCH').options.body), { status: 'ACEPTADA', resolution: 'Fundamento de prueba' })
    assert.equal(calls.filter(c => c.url.includes('/appeals?')).length, 2)
    assert.match(text(app.root), /Resolución confirmada/)
  } finally { app.unmount() }
})

test('editor: artículo, ejemplares, accesorios y duración conservan guardados separados', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options })
    if (url.includes('/copies')) return Response.json([])
    if (url.endsWith('/accessories')) return Response.json({ items: [] })
    return Response.json({ ...resource, loanPolicy: { resourceId: resource.id, categoryId: 'cat', durationHours: null, effectiveDurationHours: 24, source: 'CATEGORY' } })
  }
  const app = mount(Editor, { resource, categories: [category] })
  try {
    await flush()
    assert.doesNotMatch(text(app.root), /F07|F13|pendiente de backend/)
    assert.match(text(app.root), /Duración predeterminada de la categoría: 1 día/)
    await event(find(app.root, 'form'), 'submit')
    assert.equal(calls.filter(c => c.options.method === 'PATCH').length, 1)
    // Guardar ahora reconsulta el detalle: verificar la escritura, no el GET posterior.
    assert.deepEqual(JSON.parse(calls.find(c => c.options.method === 'PATCH').options.body), { nombre: resource.nombre, categoriaId: 'cat', descripcion: resource.descripcion })
    assert.ok(!calls.some(c => /accessories|loan-policy/.test(c.url) && c.options.method !== 'GET'))
    await event(find(app.root, 'button', 'Duración'), 'click')
    assert.equal(find(app.root, 'button', 'Duración').props['aria-pressed'], true)
  } finally { app.unmount() }
})

test('ejemplares: no ofrece alterar ocupados y confirma antes de cambiar disponibilidad', async () => {
  const calls = [], copy = inventoryCopy(true, { id: 'visual-copy', recursoId: resource.id, codigoInventario: 'TEST-COPY' })
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options })
    if (url.endsWith('/state')) return Response.json({ ...copy, estado: 'NO_DISPONIBLE' })
    if (url.includes('/resources/')) return Response.json([copy, { ...copy, id: 'occupied-copy', estado: 'PRESTADO' }])
    return Response.json(copy)
  }
  const app = mount(Copies, { resourceId: resource.id, compatibility: compatibility() })
  try {
    await flush()
    assert.equal(findAll(app.root, n => n.tag === 'button' && text(n).includes('Retener')).length, 1)
    await event(find(app.root, 'button', 'Retener'), 'click')
    assert.equal(calls.length, 1)
    await event(find(app.root, 'button', 'Confirmar cambio'), 'click')
    assert.equal(calls.filter(c => c.options.method === 'PATCH').length, 1)
    assert.match(text(app.root), /Ejemplar retenido.*No se ofrecerá para préstamo/)
  } finally { app.unmount() }
})
