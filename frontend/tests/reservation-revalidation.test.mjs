import test from 'node:test'
import assert from 'node:assert/strict'
import { load, loadComponent, session, testEnvironment } from './helpers/modules.mjs'
import { mount, flush, find, event, text } from './helpers/renderer.mjs'
import { compatibility } from './helpers/inventory-compatibility-fixtures.mjs'

const auth = await load('modules/auth/api/auth-api')
const History = await loadComponent('modules/loans/pages/MyHistoryPage')
const Panel = await loadComponent('modules/loans/components/ReservationsPanel')
const Operations = await loadComponent('modules/loans/pages/LoanOperationsPage')

async function start(t, component, { deadline = 90_000, role = 'USUARIO', waitForLoans, waitForWrite, waitForRefresh, failWrite, failLoans } = {}) {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now })
  testEnvironment()
  const identity = { ...session(role), expiresAt: now + 300_000 }
  auth.saveSession(identity)
  const owner = identity.user.id, copyId = 'copy-fixture'
  const reservation = { id: 'reservation-fixture', userId: owner, copyId, status: 'CONFIRMADA',
    requestedAt: new Date(now - 100).toISOString(), pickupDeadline: new Date(now + deadline).toISOString(), configurationSnapshot: null }
  const loan = { id: 'loan-fixture', userId: owner, copyId, status: 'ACTIVO', startsAt: reservation.requestedAt,
    endsAt: new Date(now + 120_000).toISOString(), configurationSnapshot: null, returnChecklist: null }
  let status = 'CONFIRMADA', pickedUp = false, blocked = false, total = null, reads = 0
  const calls = []
  globalThis.fetch = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    const path = pathname.replace(/^\/api/, '').replace(`/loans/user/${owner}/history`, '/history')
    calls.push({ method: options.method ?? 'GET', path, params: Object.fromEntries(searchParams), signal: options.signal })
    if (path === '/loans/reservations') {
      if (++reads > 1) await waitForRefresh?.promise
      if (status === 'CONFIRMADA' && Date.now() > Date.parse(reservation.pickupDeadline)) status = 'VENCIDA'
      const items = searchParams.has('status') && searchParams.get('status') !== status ? [] : [{ ...reservation, status, ...(role !== 'USUARIO' ? { institutionalBlocked: blocked } : {}) }]
      return Response.json({ items, total: total ?? items.length, page: Number(searchParams.get('page')), limit: Number(searchParams.get('limit')) })
    }
    if (path === '/history') {
      await waitForLoans?.promise
      return failLoans ? Response.json({}, { status: 503 }) : Response.json([])
    }
    if (path === '/loans/active') return Response.json(pickedUp ? [loan] : [])
    if (path === '/loans/overdue') return Response.json([])
    if (path.startsWith('/users/')) return Response.json({ id: owner, name: 'Titular de prueba' })
    if (path === '/inventory/copies/' + copyId) return Response.json({ id: copyId, recursoId: 'resource', condicionFisica: 'APTO',
      habilitado: true, codigoInventario: 'INV-1', estado: 'RESERVADO', compatibility: compatibility(), recurso: { id: 'resource', nombre: 'Libro', categoriaId: 'cat' } })
    if (path.startsWith('/loans/reservations/' + reservation.id)) {
      await waitForWrite?.promise
      if (failWrite) return Response.json({ message: 'No se pudo completar la solicitud.' }, { status: 409 })
      if (path.endsWith('/pickup')) { status = 'RECOGIDA'; pickedUp = true; return Response.json(loan) }
      status = 'CANCELADA'
      return Response.json({ ...reservation, status })
    }
    throw new Error('Petición no simulada: ' + path)
  }
  const app = mount(component)
  t.after(() => app.unmount())
  await flush()
  return { root: app.root, calls, owner, identity, setStatus: value => { status = value },
    setBlocked: value => { blocked = value }, setTotal: value => { total = value } }
}

const trace = calls => calls.map(c => `${c.method} ${c.path}`)
const report = (t, calls) => t.diagnostic(`${calls.length} solicitudes: ${trace(calls).join(' → ')}`)
const list = 'GET /loans/reservations', history = 'GET /history', copy = 'GET /inventory/copies/copy-fixture'
const cancel = 'DELETE /loans/reservations/reservation-fixture'
const focus = async () => { window.dispatchEvent(new Event('focus')); await flush() }
const tick = async (t, ms) => { t.mock.timers.tick(ms); await flush() }

for (const mode of ['reciente', 'antiguo', 'en vuelo', 'fallido', 'DELETE rechazado', 'otra sesión']) {
  test(`v0.2.5 historial: cancelación con historial ${mode}`, async t => {
    const waitForWrite = Promise.withResolvers(), waitForLoans = Promise.withResolvers()
    const { root, calls, identity } = await start(t, History, { waitForWrite,
      waitForLoans: mode === 'en vuelo' ? waitForLoans : undefined, failLoans: mode === 'fallido', failWrite: mode === 'DELETE rechazado' })
    try {
      if (mode === 'antiguo') await tick(t, 6_000)
      await event(find(root, 'button', 'Por recoger'), 'click')
      await event(find(root, 'button', 'Cancelar reserva'), 'click')
      const submit = event(find(find(root, 'dialog'), 'form'), 'submit')
      await flush()
      assert.deepEqual(trace(calls), [history, list, copy, cancel])
      assert.doesNotMatch(text(root), /Reserva cancelada/)
      if (mode === 'otra sesión') auth.saveSession({ ...identity, accessToken: 'otra-sesion-de-prueba', user: { ...identity.user, id: 'otro-titular' } })
      waitForWrite.resolve()
      await flush()
      waitForLoans.resolve()
      await submit
      await flush()
      report(t, calls)
      if (mode === 'DELETE rechazado') assert.match(text(find(root, 'dialog')), /No se pudo completar la solicitud/)
      else if (mode !== 'otra sesión') {
        assert.match(text(root), /Reserva cancelada/)
        assert.equal(find(root, 'button', 'Por recoger').props['aria-pressed'], true)
        assert.equal(find(root, 'article'), undefined)
      }
      const reads = calls.filter(c => c.path === '/loans/reservations')
      assert.ok(reads.every(c => c.params.userId === identity.user.id && c.params.limit === '100' && !c.params.status))
      assert.deepEqual(trace(calls), [history, list, copy, cancel, ...(['DELETE rechazado', 'otra sesión'].includes(mode) ? [] : [list]),
        ...(['antiguo', 'fallido'].includes(mode) ? [history] : [])])
      if (mode === 'en vuelo') assert.equal(calls[0].signal.aborted, false)
    } finally { waitForWrite.resolve(); waitForLoans.resolve() }
  })
}

for (const mode of ['foco antes del intervalo', 'foco después del intervalo', 'vencimiento']) {
  test(`v0.2.5 panel personal: ${mode}`, async t => {
    const { root, calls, owner } = await start(t, Panel, { deadline: mode === 'vencimiento' ? 2_000 : 120_000 })
    if (mode === 'foco antes del intervalo') { await tick(t, 59_000); await focus(); await tick(t, 1_000) }
    if (mode === 'foco después del intervalo') { await tick(t, 60_000); await focus() }
    if (mode === 'vencimiento') {
      await tick(t, 2_001)
      await focus()
      assert.match(text(root), /No hay reservas pendientes de recogida/)
      await event(find(root, 'button', 'Vencidas'), 'click')
      assert.match(text(root), /La reserva venció y conserva su historial/)
    }
    report(t, calls)
    const reads = calls.filter(c => c.path === '/loans/reservations')
    assert.ok(reads.every(c => c.params.userId === owner && c.params.page === '1' && c.params.limit === '20'))
    assert.deepEqual(reads.map(c => c.params.status), mode === 'vencimiento' ? ['CONFIRMADA', 'CONFIRMADA', 'VENCIDA'] : ['CONFIRMADA', 'CONFIRMADA'])
    assert.deepEqual(trace(calls), mode === 'vencimiento' ? [list, copy, list, list, copy] : [list, copy, list, copy])
    if (mode === 'foco antes del intervalo') {
      await tick(t, 59_000)
      assert.deepEqual(trace(calls), [list, copy, list, copy, list, copy])
    }
  })
}

test('v0.2.5 panel personal: si vence entre foco e intervalo se conserva el tick original', async t => {
  const { root, calls } = await start(t, Panel, { deadline: 59_500 })
  await tick(t, 59_000)
  await focus()
  assert.ok(find(root, 'button', 'Cancelar mi reserva'))
  await tick(t, 1_000)
  assert.deepEqual(trace(calls), [list, copy, list, copy, list])
  assert.match(text(root), /No hay reservas pendientes de recogida/)
})

test('v0.2.5 operador: recoger, validar la cola y abrir Activos recién actualizado', async t => {
  const waitForWrite = Promise.withResolvers()
  const { root, calls } = await start(t, Operations, { role: 'OPERADOR', waitForWrite })
  const active = 'GET /loans/active', overdue = 'GET /loans/overdue', pickup = 'POST /loans/reservations/reservation-fixture/pickup'
  try {
    await event(find(root, 'button', 'Entregas de reservas'), 'click')
    await event(find(root, 'button', 'Confirmar entrega'), 'click')
    const submit = event(find(find(root, 'dialog'), 'form'), 'submit')
    await flush()
    assert.equal(trace(calls).at(-1), pickup)
    assert.doesNotMatch(text(root), /Entrega confirmada/)
    waitForWrite.resolve()
    await submit
    assert.match(text(root), /Entrega confirmada/)
    await event(find(root, 'button', 'Activos'), 'click')
    report(t, calls)
    assert.deepEqual(trace(calls).filter(call => [active, overdue, list, pickup].includes(call)), [active, overdue, list, pickup, active, overdue, list])
    assert.ok(calls.filter(c => c.path === '/loans/reservations').every(c => c.params.status === 'CONFIRMADA' && !c.params.userId))
  } finally { waitForWrite.resolve() }
})

test('v0.2.6 foco con modal: revalida total 25→24 y deshabilita cancelación vencida sin DELETE', async t => {
  const { root, calls, setTotal, setStatus } = await start(t, Panel)
  // El panel personal permite verificar el contador y la selección con la misma fila.
  setTotal(25)
  await event(find(root, 'button', 'Cancelar mi reserva'), 'click')
  setTotal(24)
  await tick(t, 6_000)
  await focus()
  assert.match(text(root), /24 reservas/)
  assert.ok(find(root, 'dialog'))
  assert.deepEqual(trace(calls).filter(c => c === list), [list, list])
  // Cambio de estado del servidor durante el modal.
  setStatus('VENCIDA')
  await tick(t, 6_000)
  await focus()
  assert.equal(find(find(root, 'dialog'), 'button', 'Confirmar').props.disabled, true)
  await event(find(find(root, 'dialog'), 'form'), 'submit')
  assert.equal(calls.some(c => c.method === 'DELETE'), false)
})

test('v0.2.6 409: no reintenta POST antes de revalidar fila bloqueada', async t => {
  const waitForRefresh = Promise.withResolvers()
  const { root, calls, setBlocked } = await start(t, Operations, { role: 'OPERADOR', failWrite: true, waitForRefresh })
  try {
    await event(find(root, 'button', 'Entregas de reservas'), 'click')
    await event(find(root, 'button', 'Confirmar entrega'), 'click')
    setBlocked(true)
    const submit = event(find(find(root, 'dialog'), 'form'), 'submit')
    await flush()
    assert.equal(find(find(root, 'dialog'), 'button', 'Procesando…').props.disabled, true)
    await event(find(find(root, 'dialog'), 'form'), 'submit')
    assert.equal(calls.filter(c => c.method === 'POST').length, 1)
    waitForRefresh.resolve()
    await submit
    await flush()
    assert.match(text(find(root, 'dialog')), /bloqueo institucional vigente/)
    await event(find(find(root, 'dialog'), 'form'), 'submit')
    assert.equal(calls.filter(c => c.method === 'POST').length, 1)
  } finally { waitForRefresh.resolve() }
})
