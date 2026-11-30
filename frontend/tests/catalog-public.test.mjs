import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryHistory, createRouter } from 'vue-router'
import { load, loadComponent, testEnvironment, session } from './helpers/modules.mjs'
import { mount, flush, find, findAll, event, model, text } from './helpers/renderer.mjs'
import { compatibility, inventoryResource } from './helpers/inventory-compatibility-fixtures.mjs'

const auth = await load('modules/auth/api/auth-api')
const Catalog = await loadComponent('modules/inventory/pages/CatalogPage')
const category = { id: 'c1', nombre: 'Tecnología', tiempoMaximoPrestamoDias: 1, tiempoMaximoPrestamoHoras: 24 }
const item = inventoryResource(true, { id: 'r1', categoriaId: category.id, nombre: 'Kit educativo', descripcion: 'Una descripción útil.', availableCopies: 1, totalCopies: 3, registeredStock: { libres: 1, prestados: 1, retenidos: 0, reservados: 1 } })

beforeEach(() => { testEnvironment(); auth.saveSession(session('USUARIO')) })

async function setup(path, responder, management = false) {
  const calls = []
  globalThis.fetch = async url => { calls.push(String(url)); return responder(String(url)) }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }] })
  await router.push(path)
  const app = mount(Catalog, { management }, [router])
  await flush()
  return { ...app, router, calls, requests: () => calls.filter(url => url.includes('/resources?')) }
}

const response = (total = 1, data = [item]) => url => Response.json(url.includes('/categories') ? [category] : { data, total, page: Number(new URL(url, 'http://local').searchParams.get('page')), limit: 20, compatibility: compatibility() })

test('catálogo público compacto conserva categoría, duración y disponibilidad sin stock ni paginación trivial', async () => {
  const app = await setup('/app/catalog', response())
  try {
    const content = text(app.root)
    assert.match(content, /1 recurso encontrado/)
    assert.match(content, /Tecnología/)
    assert.match(content, /1 ejemplar disponible/)
    assert.match(content, /1 día/)
    assert.match(content, /Una descripción útil/)
    assert.doesNotMatch(content, /Stock registrado|1 ejemplares|Explorar recursos|Encuentra los recursos/)
    assert.equal(findAll(app.root, n => n.props['aria-label'] === 'Paginación del catálogo').length, 0)
    assert.equal(findAll(app.root, n => n.tag === 'select').length, 3)
  } finally { app.unmount() }
})

test('tarjetas del catálogo distinguen 0, 1 y 2 ejemplares y conservan el enlace cuando faltan datos', async () => {
  const data = [0, 1, 2].map(count => ({ ...item, id: `r${count}`, descripcion: count === 0 ? null : item.descripcion,
    categoriaId: count === 0 ? 'unknown' : category.id, available: count > 0, availableCopies: count,
    registeredStock: { libres: count, prestados: 0, retenidos: 0, reservados: 0 }, totalCopies: count,
  }))
  const app = await setup('/app/catalog', response(3, data))
  try {
    const cards = findAll(app.root, node => node.tag === 'article')
    assert.equal(cards.length, 3)
    assert.match(text(cards[0]), /Categoría no disponible.*Sin descripción registrada.*0 ejemplares disponibles/)
    assert.match(text(cards[1]), /1 ejemplar disponible/)
    assert.match(text(cards[2]), /2 ejemplares disponibles/)
    assert.match(find(cards[0], 'a').props.href, /^\/app\/catalog\/r0\b/)
    assert.equal(app.requests().length, 1)
  } finally { app.unmount() }
})

test('búsqueda pendiente se confirma con filtro y página, se restaura al volver y no repite consultas equivalentes', async () => {
  const app = await setup('/app/catalog?page=2', response(42))
  try {
    const input = find(app.root, 'input')
    await model(input, '  robot  ')
    await event(input, 'input')
    const select = findAll(app.root, n => n.tag === 'select')[0]
    select.value = category.id
    await event(select, 'change')
    assert.equal(app.router.currentRoute.value.query.search, 'robot')
    assert.equal(app.router.currentRoute.value.query.categoryId, category.id)
    assert.equal(app.router.currentRoute.value.query.page, undefined)
    const count = app.requests().length
    await new Promise(resolve => setTimeout(resolve, 330))
    assert.equal(app.requests().length, count)
    await model(input, ' robot ')
    await event(input, 'input')
    await new Promise(resolve => setTimeout(resolve, 330))
    assert.equal(app.requests().length, count)
    await model(input, ' otro ')
    await event(input, 'input')
    await event(findAll(app.root, n => n.props['aria-label'] === 'Página siguiente')[0], 'click')
    assert.equal(app.router.currentRoute.value.query.search, 'otro')
    assert.equal(app.router.currentRoute.value.query.page, undefined)
    const beforeHistory = app.requests().length
    await app.router.back()
    await flush()
    assert.equal(app.router.currentRoute.value.query.search, 'robot')
    assert.equal(find(app.root, 'input').value, 'robot')
    assert.equal(app.requests().length, beforeHistory + 1)
    await app.router.forward()
    await flush()
    assert.deepEqual(app.router.currentRoute.value.query, { categoryId: category.id, search: 'otro' })
    assert.equal(find(app.root, 'input').value, 'otro')
    assert.equal(app.requests().length, beforeHistory + 2)
  } finally { app.unmount() }
})

test('categorías fallidas no bloquean recursos, conserva selección ausente y permite reintentar', async () => {
  let tries = 0
  const app = await setup('/app/catalog?categoryId=c1', url => {
    if (url.includes('/categories')) return ++tries === 1 ? Response.json({ message: 'Sin categorías' }, { status: 503 }) : Response.json([category])
    return Response.json({ data: [item], total: null, page: 1, limit: 20 })
  })
  try {
    assert.match(text(app.root), /Kit educativo|Categoría seleccionada \(no disponible\)/)
    const select = findAll(app.root, n => n.tag === 'select')[0]
    assert.match(text(select), /Categoría seleccionada \(no disponible\)/)
    assert.equal(findAll(app.root, n => n.props['aria-label'] === 'Paginación del catálogo').length, 0)
    await event(find(app.root, 'button', 'Reintentar categorías'), 'click')
    assert.equal(tries, 2)
    assert.match(text(select), /Tecnología/)
  } finally { app.unmount() }
})

test('página fuera de rango conserva recuperación', async () => {
  const app = await setup('/app/catalog?page=4', response(1, []))
  try {
    assert.ok(find(app.root, 'button', 'Volver a la primera página'))
    await event(find(app.root, 'button', 'Volver a la primera página'), 'click')
    assert.equal(app.router.currentRoute.value.query.page, '1')
  } finally { app.unmount() }
})

test('total desconocido conserva navegación y tamaño si la página está completa', async () => {
  const items = Array.from({ length: 20 }, (_, index) => ({ ...item, id: `r${index}` }))
  const app = await setup('/app/catalog', url => Response.json(url.includes('/categories') ? [category] : { data: items, total: null, page: 1, limit: 20 }))
  try {
    assert.match(text(app.root), /Total desconocido/)
    assert.doesNotMatch(text(app.root), /de 1/)
    assert.ok(findAll(app.root, n => n.props['aria-label'] === 'Paginación del catálogo').length)
    await event(findAll(app.root, n => n.props['aria-label'] === 'Consultar página siguiente')[0], 'click')
    assert.equal(app.router.currentRoute.value.query.page, '2')
  } finally { app.unmount() }
})

test('desmontar cancela la búsqueda pendiente sin navegar ni consultar', async () => {
  const app = await setup('/app/catalog', response())
  const input = find(app.root, 'input')
  await model(input, 'pendiente')
  await event(input, 'input')
  const count = app.requests().length
  app.unmount()
  await new Promise(resolve => setTimeout(resolve, 330))
  assert.equal(app.requests().length, count)
  assert.equal(app.router.currentRoute.value.query.search, undefined)
})

test('Enter confirma de inmediato, pero no interrumpe la composición del teclado', async () => {
  const app = await setup('/app/catalog', response())
  try {
    const input = find(app.root, 'input')
    await event(input, 'compositionstart')
    await model(input, 'あ')
    await event(input, 'input')
    let prevented = false
    await event(input, 'keydown', { key: 'Enter', isComposing: true, preventDefault: () => { prevented = true } })
    await event(find(app.root, 'form'), 'submit')
    assert.ok(prevented)
    assert.equal(app.requests().length, 1)
    await event(input, 'compositionend')
    await event(find(app.root, 'form'), 'submit')
    assert.equal(app.router.currentRoute.value.query.search, 'あ')
    const count = app.requests().length
    await new Promise(resolve => setTimeout(resolve, 330))
    assert.equal(app.requests().length, count)
  } finally { app.unmount() }
})

for (const management of [false, true]) test(`el lote legado vacío conserva vuelta y selector profundo (${management ? 'gestión' : 'catálogo'})`, async () => {
  if (management) auth.saveSession(session('ADMINISTRADOR'))
  const path = management ? '/app/admin/inventory' : '/app/catalog'
  const app = await setup(`${path}?limit=37&available=false#resultados`, url => {
    if (url.includes('/categories')) return Response.json([category])
    const query = new URL(url, 'http://local').searchParams
    const count = query.get('page') === '2' ? 0 : Number(query.get('limit'))
    return Response.json({ data: Array.from({ length: count }, (_, i) => ({ ...item, id: `legacy-${i}`, compatibility: undefined })) })
  }, management)
  const byLabel = label => findAll(app.root, n => n.props['aria-label'] === label)[0]
  try {
    await event(byLabel('Consultar página siguiente'), 'click')
    assert.equal(app.router.currentRoute.value.query.page, '2')
    assert.match(text(app.root), /No hay recursos en esta página/)
    assert.match(text(app.root), /Página 2.*Total desconocido/)
    assert.equal(byLabel('Página siguiente').props.disabled, true)
    assert.equal(byLabel('Página anterior').props.disabled, false)
    await event(byLabel('Página anterior'), 'click')
    const pageSize = find(find(app.root, 'label', 'Por página'), 'select')
    assert.equal(pageSize.value, 37)
    await event(pageSize, 'change', { target: { value: '100' } })
    assert.deepEqual(app.router.currentRoute.value.query, { available: 'false', limit: '100' })
    assert.match(app.requests().at(-1), /page=1&limit=100.*available=false/)
  } finally { app.unmount() }
})

test('gestión confirma texto pendiente y filtro de categoría en una consulta, sin cambiar el alcance de categorías', async () => {
  auth.saveSession(session('ADMINISTRADOR'))
  const app = await setup('/app/admin/inventory?page=2', response(42), true)
  try {
    const input = find(app.root, 'input')
    await model(input, '  kit de laboratorio  ')
    await event(input, 'input')
    await event(find(app.root, 'button', 'Tecnología'), 'click')
    assert.deepEqual(app.router.currentRoute.value.query, { search: 'kit de laboratorio', categoryId: category.id })
    await new Promise(resolve => setTimeout(resolve, 330))
    assert.equal(app.requests().length, 2)
    assert.deepEqual(app.calls.filter(url => url.includes('/categories')), ['/api/inventory/categories'])
  } finally { app.unmount() }
})
