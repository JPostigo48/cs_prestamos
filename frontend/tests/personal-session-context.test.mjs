import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { h } from 'vue'
import { load, loadComponent, session, testEnvironment } from './helpers/modules.mjs'
import { mount, flush, find, event, text } from './helpers/renderer.mjs'
import { compatibility } from './helpers/inventory-compatibility-fixtures.mjs'

const auth = await load('modules/auth/api/auth-api')
const History = await loadComponent('modules/loans/pages/MyHistoryPage')
const Panel = await loadComponent('modules/loans/components/ReservationsPanel')
const sessionKey = 'cs-prestamos-session'
const account = (id, role = 'OPERADOR') => {
  const fixture = session(role)
  return { ...fixture, accessToken: `fixture-${id}`, user: { ...fixture.user, id } }
}
const reservation = (id, fields = {}) => ({ id: `reservation-${id}`, userId: id, copyId: `copy-${id}`, status: 'CONFIRMADA',
  requestedAt: new Date(Date.now() - 60_000).toISOString(), pickupDeadline: new Date(Date.now() + 300_000).toISOString(), configurationSnapshot: null, ...fields })
const copy = id => ({ id: `copy-${id}`, recursoId: `resource-${id}`, condicionFisica: 'APTO', habilitado: true,
  codigoInventario: `INV-${id}`, estado: 'RESERVADO', compatibility: compatibility(), recurso: { id: `resource-${id}`, nombre: `Libro de ${id}`, categoriaId: 'cat' } })
function storageChanged() {
  window.dispatchEvent(Object.assign(new Event('storage'), { key: sessionKey, storageArea: localStorage }))
}

for (const transition of ['storage pendiente', 'evento storage', 'logout local']) {
  test(`historial real: descarta respuesta de A antes del desmontaje (${transition}) y B solo ve lo propio`, async t => {
    testEnvironment()
    auth.saveSession(account('A'))
    const response = Promise.withResolvers(), navigation = Promise.withResolvers()
    const calls = []
    globalThis.fetch = async (url, options) => {
      const { pathname, searchParams } = new URL(url, 'http://localhost')
      const owner = searchParams.get('userId')
      calls.push({ pathname, owner, token: options.headers.Authorization, signal: options.signal })
      if (pathname.endsWith('/history')) return Response.json([])
      if (pathname.endsWith('/reservations')) {
        // Ignora el aborto deliberadamente, como una respuesta ya encolada.
        if (owner === 'A') await response.promise
        return Response.json({ items: [reservation(owner)], total: 1, page: 1, limit: 100 })
      }
      if (pathname.includes('/inventory/copies/')) return Response.json(copy(pathname.at(-1)))
      throw new Error(`Petición no simulada: ${pathname}`)
    }
    const historyPath = '/app/history?filter=por-recoger'
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/app/history', component: History },
      { path: '/app/catalog/:resourceId', component: { render: () => null } },
      { path: '/login', component: { render: () => h('p', 'Ingreso') }, beforeEnter: () => navigation.promise },
    ] })
    await router.push(historyPath)
    const app = mount(RouterView, {}, [router])
    t.after(() => { response.resolve(); navigation.resolve(); app.unmount() })
    await flush()
    assert.deepEqual(calls.map(c => [c.pathname, c.owner, c.token]), [
      ['/api/loans/user/A/history', null, 'Bearer fixture-A'], ['/api/loans/reservations', 'A', 'Bearer fixture-A'],
    ])
    if (transition === 'logout local') auth.clearSession()
    else {
      localStorage.setItem(sessionKey, JSON.stringify(account('B')))
      if (transition === 'evento storage') storageChanged()
    }
    const leaving = router.push('/login')
    if (transition !== 'storage pendiente') assert.equal(calls[1].signal.aborted, true)
    response.resolve()
    await flush()
    assert.equal(router.currentRoute.value.fullPath, historyPath)
    assert.deepEqual({ card: !!find(app.root, 'article'), derived: calls.slice(2).map(c => c.pathname) }, { card: false, derived: [] })
    assert.equal(calls[1].signal.aborted, true)
    assert.doesNotMatch(text(app.root), /Libro de A|No hay|Cargando|Vuelve a intentar/)
    if (transition === 'storage pendiente') storageChanged()
    navigation.resolve()
    await leaving
    await flush()
    assert.match(text(app.root), /Ingreso/)

    auth.saveSession(account('B'))
    await router.push(historyPath)
    await flush()
    assert.match(text(app.root), /Libro de B/)
    assert.doesNotMatch(text(app.root), /Libro de A/)
    assert.equal(find(app.root, 'button', 'Por recoger').props['aria-pressed'], true)
    assert.deepEqual(calls.slice(2).map(c => [c.pathname, c.owner, c.token]), [
      ['/api/loans/user/B/history', null, 'Bearer fixture-B'], ['/api/loans/reservations', 'B', 'Bearer fixture-B'],
      ['/api/inventory/copies/copy-B', null, undefined],
    ])
  })
}

test('historial del personal: no pagina IDs de A con el token de B aunque storage aún no se haya emitido', async t => {
  testEnvironment()
  auth.saveSession(account('A'))
  const response = Promise.withResolvers(), calls = []
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/history')) return Response.json([])
    const params = new URL(url, 'http://localhost').searchParams
    calls.push([params.get('userId'), params.get('page'), options.headers.Authorization, options.signal])
    await response.promise
    return Response.json({ items: [reservation('A')], total: 2, page: Number(params.get('page')), limit: 100 })
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/app/history', component: History }] })
  await router.push('/app/history')
  const app = mount(RouterView, {}, [router])
  t.after(() => { response.resolve(); app.unmount() })
  await flush()
  localStorage.setItem(sessionKey, JSON.stringify(account('B')))
  response.resolve()
  await flush()
  assert.deepEqual(calls.map(c => c.slice(0, 3)), [['A', '1', 'Bearer fixture-A']])
  assert.equal(calls[0][3].aborted, true)
  assert.equal(find(app.root, 'article'), undefined)
})

test('panel personal: logout borra datos visibles y aborta ejemplar; foco y filtro rezagado no repiten la consulta', async t => {
  testEnvironment()
  auth.saveSession(account('A', 'USUARIO'))
  const response = Promise.withResolvers(), calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url, signal: options.signal })
    if (url.includes('/inventory/copies/')) { await response.promise; return Response.json(copy('A')) }
    return Response.json({ items: [reservation('A')], total: 1, page: 1, limit: 20 })
  }
  const app = mount(Panel)
  t.after(() => { response.resolve(); app.unmount() })
  await flush()
  assert.ok(find(app.root, 'article'))
  const staleFilter = find(app.root, 'button', 'Vencidas')
  auth.clearSession()
  assert.equal(calls[1].signal.aborted, true)
  auth.saveSession(account('B', 'USUARIO'))
  window.dispatchEvent(new Event('focus'))
  response.resolve()
  await event(staleFilter, 'click')
  assert.equal(find(app.root, 'article'), undefined)
  assert.doesNotMatch(text(app.root), /Libro de A|No hay reservas|Cargando|Reintentar/)
  assert.equal(calls.length, 2)
})

for (const transition of ['antes de storage', 'después de storage']) {
  test(`panel del personal: titular tardío no se filtra al cambiar A por B ${transition}`, async t => {
    testEnvironment()
    auth.saveSession(account('A'))
    const response = Promise.withResolvers(), calls = []
    globalThis.fetch = async (url, options) => {
      const { pathname } = new URL(url, 'http://localhost')
      calls.push({ pathname, signal: options.signal })
      if (pathname.endsWith('/reservations')) return Response.json({ items: [reservation(options.headers.Authorization.includes('fixture-A') ? 'A' : 'B')], total: 1, page: 1, limit: 20 })
      if (pathname.includes('/users/A')) { await response.promise; return Response.json({ id: 'A', name: 'Titular secreto A' }) }
      if (pathname.includes('/users/B')) return Response.json({ id: 'B', name: 'Titular B' })
      if (pathname.includes('/inventory/copies/')) return Response.json(copy(pathname.at(-1)))
      throw new Error(`Petición no simulada: ${pathname}`)
    }
    const app = mount(Panel, { staff: true })
    t.after(() => { response.resolve(); app.unmount() })
    await flush()
    const userRead = calls.find(c => c.pathname.includes('/users/A'))
    assert.ok(userRead, JSON.stringify(calls.map(c => c.pathname)))
    localStorage.setItem(sessionKey, JSON.stringify(account('B')))
    if (transition === 'después de storage') storageChanged()
    response.resolve()
    await flush()
    assert.equal(userRead.signal.aborted, true)
    assert.equal(find(app.root, 'article'), undefined)
    assert.doesNotMatch(text(app.root), /Titular secreto A|Libro de A|Ejemplar INV-A/)
    if (transition === 'antes de storage') storageChanged()
    await flush()
    assert.doesNotMatch(text(app.root), /Titular secreto A/)
    app.unmount()
    auth.saveSession(account('B'))
    const next = mount(Panel, { staff: true })
    t.after(() => next.unmount())
    await flush()
    assert.match(text(next.root), /Titular B/)
    assert.doesNotMatch(text(next.root), /Titular secreto A/)
  })
}
