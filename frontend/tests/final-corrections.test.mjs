import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryHistory, createRouter } from 'vue-router'
import { load, loadComponent, testEnvironment, session } from './helpers/modules.mjs'
import { mount, flush, find, findAll, text, event, model } from './helpers/renderer.mjs'
import { compatibility, inventoryCopy, inventoryResource } from './helpers/inventory-compatibility-fixtures.mjs'

const auth = await load('modules/auth/api/auth-api')
const inventory = await load('modules/inventory/api/inventory-api')
const guard = await load('shared/api/mutation-guard')
const query = await load('modules/inventory/catalog-query')
beforeEach(() => { testEnvironment(); auth.saveSession(session('ADMINISTRADOR')) })
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
async function routerAt(path = '/app') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }] })
  await router.push(path); await router.isReady(); return router
}
const category = { id: 'cat-final', nombre: 'Categoría real de nombre muy largo', resourceCount: 2, tiempoMaximoPrestamoHoras: 48, tiempoMaximoPrestamoDias: 2 }
const a = { nombre: 'Original A final', categoriaId: category.id, descripcion: 'Descripción A' }

test('R1: editor recupera A, confirma renombre B y Nuevo A crea otro ID y asigna allí los ejemplares', async () => {
  const component = await loadComponent('modules/inventory/components/ResourceEditorDialog')
  globalThis.fetch = async () => { throw new TypeError('resultado incierto') }
  await assert.rejects(inventory.saveResource(null, a))
  assert.equal(guard.pendingMutation(inventory.resourceIntent(a)), true)
  globalThis.fetch = async () => Response.json({ data: [{ ...a, id: 'old-A' }], total: 1 })
  await inventory.getResources(query.catalogFilters({}))
  const calls = []
  globalThis.fetch = async (url, options) => {
    const method = options.method ?? 'GET'; calls.push([url, method])
    if (url.endsWith('/accessories')) return Response.json({ resourceId: url.includes('new-A') ? 'new-A' : 'old-A', items: [] })
    if (url.endsWith('/copies')) {
      if (method === 'POST') return Response.json(inventoryCopy(true, { id: 'new-copy', recursoId: 'new-A', codigoInventario: 'CODE-A' }))
      return Response.json([])
    }
    if (method === 'PATCH') return Response.json(inventoryResource(true, { ...a, nombre: 'Renombrado B', id: 'old-A' }))
    if (method === 'POST') return Response.json(inventoryResource(true, { ...a, id: 'new-A' }))
    const id = url.includes('new-A') ? 'new-A' : 'old-A'
    return Response.json(inventoryResource(true, { ...a, id, categoria: category, loanPolicy: { resourceId: id, categoryId: category.id, durationHours: null, effectiveDurationHours: 48, source: 'CATEGORY' } }))
  }
  async function fillEditor(mounted, name = a.nombre) {
    await model(find(mounted.root, 'input'), name)
    await model(find(mounted.root, 'textarea'), a.descripcion)
    await model(find(mounted.root, 'select'), a.categoriaId)
    await event(find(mounted.root, 'form'), 'submit'); await flush()
  }
  const recovered = mount(component, { resource: null, categories: [category], compatibility: compatibility() })
  try {
    await fillEditor(recovered)
    assert.match(text(recovered.root), /Datos básicos confirmados/)
    assert.ok(calls.some(([url, method]) => url.endsWith('/old-A') && method === 'GET'))
    assert.equal(calls.filter(([, method]) => method === 'POST').length, 0)
    await model(find(recovered.root, 'input'), 'Renombrado B')
    await event(find(recovered.root, 'form'), 'submit')
  } finally { recovered.unmount(); await flush() }
  const fresh = mount(component, { resource: null, categories: [category], compatibility: compatibility() })
  try {
    await fillEditor(fresh)
    assert.equal(calls.filter(([url, method]) => url === '/api/inventory/resources' && method === 'POST').length, 1)
    // El CopyManager montado debe consultar y enviar al ID de la nueva alta, no al renombrado B.
    assert.ok(calls.some(([url]) => url.endsWith('/new-A/copies')))
    const copyForm = findAll(fresh.root, n => n.tag === 'form' && text(n).includes('ejemplar')).find(n => n !== find(fresh.root, 'form'))
    await model(find(copyForm, 'input'), 'CODE-A')
    await event(copyForm, 'submit')
    assert.ok(calls.some(([url, method]) => url.endsWith('/new-A/copies') && method === 'POST'))
    assert.equal(calls.some(([url, method]) => url.endsWith('/old-A/copies') && method === 'POST'), false)
  } finally { fresh.unmount(); await flush() }
})

test('R1: una recuperación se revalida; cambio remoto o fallo de lectura nunca envían POST alternativo', async () => {
  const body = { ...a, nombre: 'Revalidación remota final' }
  globalThis.fetch = async () => { throw new TypeError('offline') }
  await assert.rejects(inventory.saveResource(null, body))
  globalThis.fetch = async () => Response.json({ data: [{ ...body, id: 'remote-A' }], total: 1 })
  await inventory.getResources(query.catalogFilters({}))
  let writes = 0
  globalThis.fetch = async (_url, options) => { if (options.method && options.method !== 'GET') writes++; return Response.json({ ...body, nombre: 'Otra intención', id: 'remote-A' }) }
  await assert.rejects(inventory.saveResource(null, body), e => e.status === 409)
  globalThis.fetch = async (_url, options) => { if (options.method && options.method !== 'GET') writes++; throw new TypeError('offline') }
  await assert.rejects(inventory.saveResource(null, body))
  assert.equal(writes, 0)
})

test('R1: editar un ID invalida también recuperaciones aún no consumidas', async () => {
  const body = { ...a, nombre: 'Recuperación sin consumir' }
  globalThis.fetch = async () => { throw new TypeError('offline') }
  await assert.rejects(inventory.saveResource(null, body))
  globalThis.fetch = async () => Response.json({ data: [{ ...body, id: 'unconsumed-A' }], total: 1 })
  await inventory.getResources(query.catalogFilters({}))
  globalThis.fetch = async () => Response.json({ ...body, nombre: 'Ahora B', id: 'unconsumed-A' })
  await inventory.saveResource('unconsumed-A', { ...body, nombre: 'Ahora B' })
  globalThis.fetch = async (url, options) => { assert.equal(options.method, 'POST'); assert.equal(url, '/api/inventory/resources'); return Response.json({ ...body, id: 'new-unconsumed-A' }) }
  assert.equal((await inventory.saveResource(null, body)).id, 'new-unconsumed-A')
})

test('R2: entregas solo se montan al entrar, revalidan al volver y descartan lectura anterior', async () => {
  const component = await loadComponent('modules/loans/pages/LoanOperationsPage')
  const pending = deferred(); let reads = 0
  globalThis.fetch = async url => {
    if (url.includes('/reservations')) { reads++; return reads === 1 ? pending.promise : Response.json({ items: [], total: 0, page: 1, limit: 20 }) }
    return Response.json([])
  }
  const mounted = mount(component)
  try {
    await flush()
    assert.equal(findAll(mounted.root, n => n.props['data-reservations-panel'] !== undefined).length, 0); assert.equal(reads, 0)
    await event(find(mounted.root, 'button', 'Entregas de reservas'), 'click')
    await flush(); assert.equal(reads, 1)
    await event(find(mounted.root, 'button', 'En mora'), 'click')
    assert.equal(findAll(mounted.root, n => n.props['data-reservations-panel'] !== undefined).length, 0)
    await event(find(mounted.root, 'button', 'Entregas de reservas'), 'click')
    await flush(); assert.equal(reads, 2)
    pending.resolve(Response.json({ items: [], total: 0, page: 1, limit: 20 })); await flush()
    const wrapper = findAll(mounted.root, n => n.props['data-reservations-panel'] !== undefined)[0]
    assert.match(text(wrapper), /No hay reservas/); assert.equal(reads, 2)
    await event(find(mounted.root, 'button', 'Activos'), 'click')
    assert.equal(findAll(mounted.root, n => n.props['data-reservations-panel'] !== undefined).length, 0)
  } finally { mounted.unmount(); await flush() }
})

for (const available of [1, 0]) test(`R3: detalle con ${available} disponible y reservado presenta total completo y reserva segura`, async () => {
  const component = await loadComponent('modules/inventory/pages/ResourceDetailPage')
  const copies = [inventoryCopy(true, { id: 'reserved', recursoId: 'r-final', codigoInventario: 'RES', estado: 'RESERVADO' }), ...(available ? [inventoryCopy(true, { id: 'free', recursoId: 'r-final', codigoInventario: 'FREE' })] : [])]
  globalThis.fetch = async url => Response.json(url.includes('/loans/user/') ? [] : url.includes('/loans/reservations?') ? { items: [], total: 0, page: 1, limit: 1 } : url.endsWith('/accessories') ? { items: [] } : url.endsWith('/copies') ? copies : inventoryResource(true, { ...a, id: 'r-final', available: !!available, availableCopies: available, totalCopies: copies.length, registeredStock: { libres: available, prestados: 0, retenidos: 0, reservados: 1 } }))
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/app/catalog/:resourceId', component: { template: '<div />' } }] })
  await router.push('/app/catalog/r-final'); await router.isReady()
  const mounted = mount(component, {}, [router])
  try {
    await flush(); await flush()
    assert.match(text(mounted.root).replace(/\s+/g, ' '), available ? /1 ejemplar disponible\s+2 ejemplares en inventario/ : /0 ejemplares disponibles\s+1 ejemplar en inventario/)
    const reserve = find(mounted.root, 'button', 'Reservar ejemplar')
    assert.equal(reserve.props.disabled, !available)
    if (available) {
      await event(reserve, 'click')
      const dialog = find(mounted.root, 'dialog')
      assert.equal(findAll(dialog, n => n.tag === 'option' && n.props.value === 'reserved').length, 0)
      assert.ok(findAll(dialog, n => n.tag === 'option' && n.props.value === 'free').length)
    }
  } finally { mounted.unmount(); await flush() }
})

test('R3: inventario agregado incompleto no anuncia total exacto ni consulta copias por fila', async () => {
  const component = await loadComponent('modules/inventory/pages/CatalogPage'), router = await routerAt('/app/admin/catalog')
  const calls = []
  // Legacy: el total omitido queda desconocido, no se sustituye por el stock libre.
  globalThis.fetch = async url => { calls.push(url); return Response.json(url.includes('/categories') ? [category] : { data: [{ ...a, id: 'r-final', availableCopies: 0 }], total: 1 }) }
  const mounted = mount(component, { management: true }, [router])
  try {
    await flush(); await flush()
    assert.match(text(find(mounted.root, 'table')), /Total en inventario sin verificar/)
    assert.doesNotMatch(text(find(mounted.root, 'table')), /disponibles de 0/)
    assert.equal(calls.some(url => url.endsWith('/copies')), false)
  } finally { mounted.unmount(); await flush() }
})

test('I7: inicio conserva estado y catálogo en Inicio, historiales solo en Personal y perfil compartido', async () => {
  const component = await loadComponent('modules/users/pages/StudentAppPage')
  const layout = await loadComponent('shared/layouts/AppLayout')
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/app', component, meta: { institutionalTitle: 'Panel institucional' } }, { path: '/app/personal', component, props: { personalOnly: true } }, { path: '/:pathMatch(.*)*', component: { render: () => null } }] })
  await router.push('/app'); await router.isReady()
  const owner = `/api/users/${session().user.id}`
  const sanctionId = '11111111-1111-4111-8111-111111111112'
  let profileCalls = 0
  const calls = []
  globalThis.fetch = async url => {
    const { pathname, searchParams } = new URL(url, 'https://offline.invalid')
    calls.push(pathname)
    if (pathname === `${owner}/trust`) return Response.json({ percentage: 90, level: 'CONFIABLE' })
    if (pathname === `${owner}/loan-eligibility`) return Response.json({ userId: session().user.id, enabled: false, reasons: ['SANCION_ACTIVA'], suspension: { type: 'INDEFINIDA', endsAt: null, sanctions: [{ id: sanctionId, status: 'ACTIVA', suspensionType: 'INDEFINIDA' }] } })
    if (pathname === `${owner}/sanctions`) return Response.json([{ id: sanctionId, status: 'ACTIVA', startsAt: new Date().toISOString(), endsAt: null }])
    if (pathname === `/api/loans/user/${session().user.id}/history` || pathname === '/api/inventory/availability') return Response.json([])
    if (pathname === '/api/inventory/categories' && searchParams.get('active') === 'true') return Response.json([category])
    if (pathname === '/api/loans/reservations') return Response.json({ items: [], total: 0, page: 1, limit: 2 })
    if (pathname === '/api/appeals' && searchParams.get('userId') === session().user.id) return Response.json({ items: [], total: 0, page: 1, limit: 20 })
    if (pathname === owner) return ++profileCalls === 1 ? Response.json(null, { status: 503 }) : Response.json({ id: session().user.id, name: 'Persona recuperada', userType: 'ESTUDIANTE' })
    return Response.json(null, { status: 404 })
  }
  const mounted = mount(layout, {}, [router])
  try {
    await flush(); await flush()
    assert.equal(profileCalls, 1)
    assert.equal(find(mounted.root, 'details', 'Mi perfil'), undefined)
    assert.match(text(mounted.root), /Suspensión indefinida/)
    assert.match(text(mounted.root), /90 %/)
    assert.match(text(mounted.root), /Confiable/)
    const headings = findAll(mounted.root, n => n.tag === 'h2').map(n => text(n).trim())
    assert.deepEqual(headings, ['Mis reservas', 'Mis préstamos', 'Explorar catálogo'])
    assert.ok(!calls.some(path => /sanctions|appeals/.test(path)))
    assert.ok(find(mounted.root, 'p', 'Hola'))
    assert.ok(find(mounted.root, 'a', category.nombre))
    assert.equal(findAll(mounted.root, n => n.tag === 'input' && n.props.type === 'search').length, 0)
    const trigger = findAll(mounted.root, n => n.props['aria-label'] === 'Mi perfil')[0]
    await event(trigger, 'click', { currentTarget: trigger })
    const dialog = find(mounted.root, 'dialog')
    assert.match(text(dialog), /No pudimos consultar los datos de tu perfil/)
    const retry = find(dialog, 'button', 'Reintentar')
    await event(retry, 'click', { currentTarget: { closest: () => dialog } })
    await event(dialog, 'cancel')
    assert.deepEqual(findAll(mounted.root, n => n.tag === 'h1').map(text), ['Panel institucional'])
    assert.equal(text(findAll(mounted.root, n => n.props.class === 'student-name')[0]), 'Hola, Persona')
    assert.match(text(find(mounted.root, 'header')), /Persona recuperada/)
    assert.equal(profileCalls, 2)
    assert.equal(find(mounted.root, 'details', 'Suspensión indefinida'), undefined)
    const help = findAll(mounted.root, n => n.props['aria-label'] === '¿Cómo se calcula? Habilitación para préstamos')[0]
    await event(help, 'click')
    const eligibilityDialog = find(mounted.root, 'dialog', 'Estado de habilitación para préstamos')
    assert.match(text(eligibilityDialog), /No indica el estado de tu cuenta de acceso/)
    await event(eligibilityDialog, 'cancel')
    const beforePersonal = calls.length
    await router.push('/app/personal'); await flush(); await flush()
    assert.ok(find(mounted.root, 'h2', 'Historial de sanciones'))
    assert.ok(find(mounted.root, 'h2', 'Estado de mis apelaciones'))
    assert.equal(find(mounted.root, 'h2', 'Explorar catálogo'), undefined)
    assert.ok(calls.slice(beforePersonal).includes(`${owner}/sanctions`))
    assert.ok(calls.slice(beforePersonal).includes('/api/appeals'))
    assert.ok(calls.slice(beforePersonal).every(path => /sanctions|appeals/.test(path)))
    assert.equal(profileCalls, 2)
    const beforeHome = calls.length
    await router.push('/app'); await flush(); await flush()
    assert.ok(find(mounted.root, 'h2', 'Explorar catálogo'))
    assert.ok(!calls.slice(beforeHome).some(path => /users|sanctions|appeals/.test(path)))
  } finally { mounted.unmount(); await flush() }
})

test('REFLOW: layout añade estado contextual y lo limpia al desmontar; Más conserva todos los destinos ADMIN', async () => {
  const component = await loadComponent('shared/layouts/AppLayout'), router = await routerAt()
  const mounted = mount(component, {}, [router])
  try {
    assert.equal(document.body.classList.contains('real-app-active'), true)
    const nav = findAll(mounted.root, n => n.props.id === 'app-navigation')[0]
    assert.equal(findAll(nav, n => n.tag === 'a').length, 11)
    const more = find(mounted.root, 'button', 'Más')
    assert.equal(more.props['aria-expanded'], false)
    await event(more, 'click')
    assert.equal(more.props['aria-expanded'], true)
    await router.push('/app/admin/users'); await flush()
    assert.equal(more.props['aria-expanded'], false)
  } finally { mounted.unmount(); await flush() }
  assert.equal(document.body.classList.contains('real-app-active'), false)
})
