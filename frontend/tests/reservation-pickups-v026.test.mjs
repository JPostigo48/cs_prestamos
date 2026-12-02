import test from 'node:test'
import assert from 'node:assert/strict'
import { load, loadComponent, session, testEnvironment } from './helpers/modules.mjs'
import { mount, flush, find, findAll, event, text } from './helpers/renderer.mjs'
import { compatibility } from './helpers/inventory-compatibility-fixtures.mjs'

const auth = await load('modules/auth/api/auth-api')
const Operations = await loadComponent('modules/loans/pages/LoanOperationsPage')

async function setup(t, { blocked = false, startOffset = 1_000, endOffset = 2_000 } = {}) {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  testEnvironment()
  const identity = { ...session('OPERADOR'), expiresAt: now + 300_000 }
  auth.saveSession(identity)
  let status = 'CONFIRMADA', blockedNow = blocked, externalTotal = 25
  const calls = []
  const item = { id: 'reservation-fixture', copyId: 'copy-fixture', userId: identity.user.id,
    status, requestedAt: new Date(now + startOffset).toISOString(), pickupDeadline: new Date(now + endOffset).toISOString(),
    categoryName: 'Audiovisuales', institutionalBlocked: blockedNow, configurationSnapshot: null }
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(url, 'http://localhost').pathname.replace(/^\/api/, '')
    calls.push(`${options.method ?? 'GET'} ${path}`)
    if (path === '/loans/active' || path === '/loans/overdue') return Response.json([])
    if (path === '/loans/reservations') return Response.json({ items: status === 'CONFIRMADA' ? [{ ...item, institutionalBlocked: blockedNow }] : [],
      total: status === 'CONFIRMADA' ? externalTotal : externalTotal - 1, page: 1, limit: 20 })
    if (path === '/inventory/copies/copy-fixture') return Response.json({ id: 'copy-fixture', recursoId: 'resource', condicionFisica: 'APTO',
      habilitado: true, codigoInventario: 'INV-1', estado: 'RESERVADO', compatibility: compatibility(), recurso: { id: 'resource', nombre: 'Cámara', categoriaId: 'cat' } })
    if (path.startsWith('/users/')) return Response.json({ id: identity.user.id, name: 'Titular' })
    if (path.endsWith('/pickup')) {
      if (blockedNow) return Response.json({ message: 'El titular tiene un bloqueo institucional vigente.' }, { status: 409 })
      status = 'RECOGIDA'
      return Response.json({ id: 'loan-fixture', userId: item.userId, copyId: item.copyId, status: 'ACTIVO' })
    }
    throw Error('Petición no simulada: ' + path)
  }
  const app = mount(Operations)
  t.after(() => app.unmount())
  await flush()
  await event(find(app.root, 'button', 'Entregas de reservas'), 'click')
  return { root: app.root, calls, item, setBlocked: value => { blockedNow = value },
    setTotal: value => { externalTotal = value }, tick: async ms => { t.mock.timers.tick(ms); await flush() } }
}

const pickup = 'POST /loans/reservations/reservation-fixture/pickup'
const cardButton = root => find(find(root, 'article'), 'button', 'Confirmar entrega')

test('entrega: total paginado, categoría, límites inclusivos y modal vencido sin HTTP de reloj', async t => {
  const { root, calls, item, tick } = await setup(t)
  assert.match(text(root), /Entregas de reservas · 25/)
  assert.match(text(root), /Categoría: Audiovisuales/)
  assert.match(text(root), /Disponible desde/)
  assert.equal(cardButton(root).props.disabled, true)
  const baseline = calls.length
  await tick(999)
  assert.equal(cardButton(root).props.disabled, true)
  await tick(1)
  assert.equal(cardButton(root).props.disabled, false)
  await event(cardButton(root), 'click')
  assert.match(text(find(root, 'dialog')), /Confirmar entrega/)
  await tick(1_000)
  assert.equal(find(find(root, 'dialog'), 'button', 'Confirmar entrega').props.disabled, false)
  await tick(1)
  assert.equal(cardButton(root).props.disabled, true)
  assert.equal(find(find(root, 'dialog'), 'button', 'Confirmar entrega').props.disabled, true)
  await event(find(find(root, 'dialog'), 'form'), 'submit')
  assert.equal(calls.length, baseline)
  assert.equal(calls.includes(pickup), false)
  assert.match(text(root), /La ventana de recogida venció/)
  assert.equal(item.pickupDeadline, new Date(Date.now() - 1).toISOString())
})

test('entrega: contador procede del total y se actualiza al confirmar sin lecturas adicionales', async t => {
  const { root, calls, setBlocked, tick } = await setup(t, { startOffset: -100, endOffset: 30_000 })
  await event(cardButton(root), 'click')
  await event(find(find(root, 'dialog'), 'form'), 'submit')
  assert.equal(calls.filter(call => call === pickup).length, 1)
  assert.match(text(root), /Entregas de reservas · 24/)
  assert.equal(findAll(root, node => node.tag === 'article' && text(node).includes('Categoría:')).length, 0)
  setBlocked(true)
  const baseline = calls.length
  await tick(5_000)
  assert.equal(calls.length, baseline)
})

test('entrega: variaciones externas del total aparecen solo con refetch de foco, nunca por ticks', async t => {
  const { root, calls, tick, setTotal } = await setup(t, { startOffset: -100, endOffset: 30_000 })
  setTotal(28)
  await tick(5_000)
  assert.match(text(root), /Entregas de reservas · 25/)
  assert.equal(calls.filter(call => call === 'GET /loans/reservations').length, 1)
  window.dispatchEvent(new Event('blur'))
  window.dispatchEvent(new Event('focus'))
  await flush()
  assert.match(text(root), /Entregas de reservas · 28/)
  assert.equal(calls.filter(call => call === 'GET /loans/reservations').length, 2)
})

test('entrega: foco con modal abierto actualiza total 25→24 y bloqueo sin repetir POST', async t => {
  const { root, calls, tick, setTotal, setBlocked } = await setup(t, { startOffset: -100, endOffset: 30_000 })
  await event(cardButton(root), 'click')
  setTotal(24)
  setBlocked(true)
  await tick(5_000)
  assert.equal(calls.filter(call => call === 'GET /loans/reservations').length, 1)
  window.dispatchEvent(new Event('blur'))
  window.dispatchEvent(new Event('focus'))
  await flush()
  assert.match(text(root), /Entregas de reservas · 24/)
  assert.match(text(find(root, 'dialog')), /bloqueo institucional vigente/)
  assert.equal(find(find(root, 'dialog'), 'button', 'Confirmar entrega').props.disabled, true)
  await event(find(find(root, 'dialog'), 'form'), 'submit')
  assert.equal(calls.filter(call => call === pickup).length, 0)
  assert.equal(calls.filter(call => call === 'GET /loans/reservations').length, 2)
})

test('entrega: bloqueo recibido en lote y rechazo backend nunca crean préstamo', async t => {
  const { root, calls, setBlocked } = await setup(t, { startOffset: -100, blocked: true })
  assert.equal(cardButton(root).props.disabled, true)
  assert.match(text(root), /bloqueo institucional vigente/)
  await event(cardButton(root), 'click')
  assert.equal(find(root, 'dialog'), undefined)
  setBlocked(false)
  window.dispatchEvent(new Event('blur'))
  window.dispatchEvent(new Event('focus'))
  await flush()
  assert.equal(cardButton(root).props.disabled, false)
  await event(cardButton(root), 'click')
  setBlocked(true) // Cambio externo entre la consulta y el POST: el backend decide bajo lock.
  await event(find(find(root, 'dialog'), 'form'), 'submit')
  assert.equal(calls.filter(call => call === pickup).length, 1)
  assert.match(text(find(root, 'dialog')), /bloqueo institucional vigente/)
  assert.match(text(root), /Entregas de reservas · 25/)
})

test('entrega: un cambio de sesión elimina el total y la cola de la sesión anterior', async t => {
  const { root, calls } = await setup(t)
  auth.saveSession({ ...session('OPERADOR'), accessToken: 'otra-sesion', user: { ...session('OPERADOR').user, id: 'otro-usuario' } })
  await flush()
  assert.match(text(root), /Entregas de reservas · —/)
  assert.equal(find(root, 'article'), undefined)
  assert.equal(calls.includes(pickup), false)
})
