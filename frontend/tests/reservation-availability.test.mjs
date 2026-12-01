import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { load, loadComponent, session, testEnvironment } from './helpers/modules.mjs'
import { mount, flush, find, findAll, event, model, text } from './helpers/renderer.mjs'
import { compatibility } from './helpers/inventory-compatibility-fixtures.mjs'

const auth = await load('modules/auth/api/auth-api')
const Detail = await loadComponent('modules/inventory/pages/ResourceDetailPage')
const deferred = () => Promise.withResolvers()
const owner = session().user.id
const copy = { id: 'copy-availability', codigoInventario: 'C-1', estado: 'DISPONIBLE', recursoId: 'resource', condicionFisica: 'APTO', habilitado: true, compatibility: compatibility() }
const category = { id: 'category', nombre: 'Libros', tiempoMaximoPrestamoDias: 1, tiempoMaximoPrestamoHoras: 24 }
const resource = { id: 'resource', categoriaId: category.id, categoria: category, nombre: 'Libro', descripcion: null, available: true,
  activo: true, durationHours: null, compatibility: compatibility(), availableCopies: 1, totalCopies: 1, registeredStock: { libres: 1, prestados: 0, retenidos: 0, reservados: 0 },
  loanPolicy: { resourceId: 'resource', categoryId: category.id, durationHours: null, effectiveDurationHours: 24, source: 'CATEGORY' } }
const reservation = { id: 'reservation-open', userId: owner, copyId: 'another-copy', status: 'CONFIRMADA',
  requestedAt: '2099-01-01T10:00:00Z', pickupDeadline: '2099-01-01T10:30:00Z', configurationSnapshot: null }
const loan = (status = 'ACTIVO', userId = owner) => ({ id: 'loan-open', copyId: 'another-copy', userId, status,
  startsAt: '2020-01-01T10:00:00Z', endsAt: '2020-01-01T12:00:00Z', configurationSnapshot: null, returnChecklist: null, return: null })
const settings = { pickupWaitMinutes: 30, weeklySchedule: null, version: 1, updatedAt: '2026-11-04T00:00:00Z',
  timeZone: 'America/Lima', scheduleStatus: 'UNCONFIGURED', pickupWindowPolicy: 'FULL_WINDOW_WITHIN_INTERVAL', warning: 'Horario sin configurar.' }
const capacityError = operation => Response.json({ code: 'SCHEMA_CAPABILITY_UNAVAILABLE', operation, message: 'Diagnóstico SQL interno' }, { status: 503 })

async function openDetail(state = {}, role = 'USUARIO', userType = 'ESTUDIANTE') {
  testEnvironment()
  auth.saveSession(session(role, userType))
  const calls = []
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options })
    if (url.includes('/loans/reservations?')) {
      if (state.reservationFailure) return Response.json({}, { status: 500 })
      const parsed = new URL(url, 'http://localhost')
      assert.equal(parsed.searchParams.get('userId'), owner)
      assert.equal(parsed.searchParams.get('status'), 'CONFIRMADA')
      const items = state.reserved ? [reservation] : []
      return Response.json({ items, total: items.length, page: 1, limit: 1 })
    }
    if (url.includes('/loans/user/')) {
      assert.equal(url, `/api/loans/user/${owner}/history`)
      if (state.waitForLoans) await state.waitForLoans
      if (state.loanFailure) return Response.json({}, { status: 503 })
      return Response.json(state.loans ?? [])
    }
    if (url.endsWith('/system/reservation-settings')) return Response.json(settings)
    if (url.endsWith('/loans/reservations') && options.method === 'POST') {
      const input = JSON.parse(options.body)
      await state.createGate?.promise
      if (state.createFailure) return Response.json({ message: 'El ejemplar dejó de estar disponible.' }, { status: 409 })
      state.reserved = true
      state.created = { ...reservation, copyId: input.copyId, requestedAt: input.requestedAt }
      return Response.json(state.created)
    }
    if (url.endsWith('/loans/reservations/' + reservation.id) && options.method === 'DELETE') {
      await state.cancelGate?.promise
      state.reserved = false
      return Response.json({ ...state.created, status: 'CANCELADA' })
    }
    if (url.includes('/loans/resource/')) return Response.json({ items: [], total: 0, page: 1, limit: 20 })
    if (url.endsWith('/accessories')) return Response.json({ items: [] })
    if (url.endsWith('/copies')) {
      if (state.waitForCopies) await state.waitForCopies
      if (state.copiesFailure) return capacityError('inventory.resourceCopies')
      return Response.json(state.noCopies ? [] : [copy])
    }
    return state.stockFailure ? capacityError('inventory.resourceDetail') : Response.json(resource)
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/app/catalog/:resourceId', component: Detail },
    { path: '/app/catalog', component: { render: () => null } },
    { path: '/app/history', component: { render: () => null } },
    { path: '/app/terms', component: { render: () => null } },
  ] })
  await router.push('/app/catalog/resource')
  const app = mount(RouterView, {}, [router])
  await flush()
  return { app, calls, router, button: () => find(app.root, 'button', 'Reservar ejemplar') }
}

const trace = calls => calls.map(({ url, options }) => {
  const path = new URL(url, 'http://localhost').pathname
  return (options.method ?? 'GET') + ' ' + path.replace(`/api/loans/user/${owner}/history`, '/history').replace(/^\/api/, '')
})
const operationReads = ['GET /loans/reservations', 'GET /history']
const stockReads = ['GET /inventory/resources/resource/copies', 'GET /inventory/resources/resource']
const initialReads = ['GET /inventory/resources/resource', 'GET /inventory/resources/resource/copies', 'GET /inventory/resources/resource/accessories', ...operationReads]

for (const exit of ['catálogo', 'historial', 'cancelar y cerrar']) test(`v0.2.5 detalle: reserva real, ${exit}`, async t => {
  const state = { createGate: deferred(), cancelGate: deferred() }
  const { app, calls, router, button } = await openDetail(state)
  try {
    await event(button(), 'click')
    const dialog = () => find(app.root, 'dialog')
    await model(find(dialog(), 'select'), copy.id)
    const form = find(dialog(), 'form')
    const submitting = event(form, 'submit')
    await event(form, 'submit')
    assert.equal(calls.filter(call => call.options.method === 'POST').length, 1)
    assert.doesNotMatch(text(dialog()), /Reserva confirmada/)
    const duringPost = calls.length
    state.createGate.resolve()
    await submitting
    assert.match(text(dialog()), /Reserva confirmada/)
    assert.equal(state.reserved, true)
    if (exit === 'cancelar y cerrar') {
      await event(find(dialog(), 'button', 'Cancelar esta reserva'), 'click')
      const cancelling = event(find(dialog(), 'button', 'Cancelar reserva'), 'click')
      await flush()
      assert.doesNotMatch(text(dialog()), /Reserva cancelada/)
      assert.equal(calls.at(-1).options.method, 'DELETE')
      state.cancelGate.resolve()
      await cancelling
      assert.match(text(dialog()), /Reserva cancelada/)
      await event(find(dialog(), 'button', 'Aceptar'), 'click')
      assert.equal(button().props.disabled, false)
    } else {
      await event(find(dialog(), 'button', exit === 'catálogo' ? 'Seguir explorando' : 'Ver mis reservas'), 'click')
      assert.equal(router.currentRoute.value.fullPath, exit === 'catálogo' ? '/app/catalog' : '/app/history?filter=por-recoger')
    }
    t.diagnostic(`${calls.length} solicitudes de origen (hasta POST en vuelo: ${duringPost}): ${trace(calls).join(' → ')}`)
    assert.deepEqual(trace(calls), [...initialReads, 'GET /system/reservation-settings', 'POST /loans/reservations',
      ...(exit === 'cancelar y cerrar' ? ['DELETE /loans/reservations/' + reservation.id, ...operationReads, ...stockReads] : [])])
  } finally { state.createGate.resolve(); state.cancelGate.resolve(); app.unmount() }
})

test('v0.2.5 detalle: rechazo del servidor visible, sin revalidación de escritura confirmada', async t => {
  const { app, calls, button } = await openDetail({ createFailure: true })
  try {
    await event(button(), 'click')
    const dialog = find(app.root, 'dialog')
    await model(find(dialog, 'select'), copy.id)
    await event(find(dialog, 'form'), 'submit')
    assert.match(text(dialog), /El ejemplar dejó de estar disponible/)
    assert.doesNotMatch(text(dialog), /Reserva confirmada/)
    t.diagnostic(`${calls.length} solicitudes: ${trace(calls).join(' → ')}`)
    assert.deepEqual(trace(calls), [...initialReads, 'GET /system/reservation-settings', 'POST /loans/reservations'])
  } finally { app.unmount() }
})

test('v0.2.5 detalle: una lectura de foco anterior al POST no verifica el estado posterior', async () => {
  const { promise, resolve } = deferred()
  const state = { createGate: deferred() }
  const { app, calls, button } = await openDetail(state)
  try {
    await event(button(), 'click')
    const dialog = find(app.root, 'dialog')
    await model(find(dialog, 'select'), copy.id)
    const submitting = event(find(dialog, 'form'), 'submit')
    state.waitForLoans = promise
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    await flush()
    const oldRead = calls.at(-1)
    assert.match(oldRead.url, /\/history$/)
    assert.equal(oldRead.options.signal.aborted, false)
    state.createGate.resolve()
    await submitting
    state.waitForLoans = undefined
    const atClose = calls.length
    const dismiss = findAll(dialog, node => node.tag === 'button' && node.props['aria-label'] === 'Cerrar diálogo')[0]
    await event(dismiss, 'click')
    assert.equal(oldRead.options.signal.aborted, true)
    assert.deepEqual(trace(calls.slice(atClose)), [...operationReads, ...stockReads])
    resolve()
    await flush()
    assert.equal(button().props.disabled, true)
    assert.match(text(app.root), /Ya tienes una reserva activa/)
  } finally { resolve(); state.createGate.resolve(); app.unmount() }
})

test('v0.2.5 detalle: un POST pendiente no invalida el recurso siguiente ni publica un recibo anterior', async () => {
  const state = { createGate: deferred() }
  const { app, calls, router, button } = await openDetail(state)
  try {
    await event(button(), 'click')
    const dialog = find(app.root, 'dialog')
    await model(find(dialog, 'select'), copy.id)
    const submitting = event(find(dialog, 'form'), 'submit')
    await flush()
    assert.equal(calls.at(-1).options.method, 'POST')
    await router.push('/app/catalog/otro-recurso')
    await flush()
    assert.equal(find(app.root, 'dialog'), undefined)
    assert.deepEqual(trace(calls.slice(-5)), ['GET /inventory/resources/otro-recurso', 'GET /inventory/resources/otro-recurso/copies',
      'GET /inventory/resources/otro-recurso/accessories', ...operationReads])
    const count = calls.length
    state.createGate.resolve()
    await submitting
    assert.equal(calls.length, count)
    assert.equal(find(app.root, 'dialog'), undefined)
  } finally { state.createGate.resolve(); app.unmount() }
})

for (const alreadyConfirmed of [false, true]) test(`v0.2.5 detalle: oculta el comprobante de A al cambiar sesión (POST ${alreadyConfirmed ? 'respondido' : 'en vuelo'})`, async () => {
  const state = { createGate: deferred() }, lateRead = deferred()
  const { app, calls, router, button } = await openDetail(state)
  try {
    await event(button(), 'click')
    const dialog = () => find(app.root, 'dialog')
    await model(find(dialog(), 'select'), copy.id)
    const submitting = event(find(dialog(), 'form'), 'submit')
    await flush()
    assert.doesNotMatch(text(dialog()), /Reserva confirmada/)
    assert.equal(calls.at(-1).options.method, 'POST')
    if (alreadyConfirmed) {
      state.createGate.resolve()
      await submitting
      assert.match(text(dialog()), /Reserva confirmada/)
    }
    state.waitForLoans = lateRead.promise
    state.loans = [loan()]
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    const reading = calls.at(-1)
    assert.match(reading.url, /\/history$/)
    assert.equal(reading.options.signal.aborted, false)
    const count = calls.length
    if (alreadyConfirmed) auth.clearSession()
    else auth.saveSession({ ...session(), accessToken: 'fixture-B', user: { ...session().user, id: 'B' } })
    assert.equal(reading.options.signal.aborted, true)
    lateRead.resolve()
    state.createGate.resolve()
    await submitting
    await flush()
    assert.equal(router.currentRoute.value.fullPath, '/app/catalog/resource') // Todavía no se desmontó la vista.
    assert.equal(dialog(), undefined)
    assert.equal(button(), undefined)
    assert.doesNotMatch(text(app.root), /Reserva confirmada|Ya tienes una reserva|Ya tienes un préstamo|No pudimos comprobar/)
    assert.equal(calls.length, count)
  } finally { lateRead.resolve(); state.createGate.resolve(); app.unmount() }
})

for (const [label, state] of [
  ['reserva confirmada', { reserved: true }],
  ['préstamo activo, incluso vencido por fecha', { loans: [loan()] }],
  ['préstamo pendiente de entrega', { loans: [loan('PLANIFICADO')] }],
]) test(`bloquea reservar con ${label} de otro ejemplar`, async () => {
  const { app, button } = await openDetail(state)
  try {
    assert.equal(button().props.disabled, true)
    assert.match(text(app.root), /Ya tienes una (reserva|préstamo)|Ya tienes un préstamo/)
    await event(button(), 'click')
    assert.equal(find(app.root, 'dialog'), undefined)
  } finally { app.unmount() }
})

test('historial finalizado y ausencia de reservas confirmadas permiten reservar; el texto usa ejemplar', async () => {
  const { app, button } = await openDetail({ loans: [loan('FINALIZADO')] })
  try {
    assert.equal(button().props.disabled, false)
    assert.doesNotMatch(text(app.root), /Reservar equipo para mí/)
    await event(button(), 'click')
    await flush()
    assert.match(text(find(app.root, 'dialog')), /Reservar ejemplar/)
  } finally { app.unmount() }
})

test('sin ejemplares disponibles sigue bloqueado aunque no tenga operaciones', async () => {
  const { app, button } = await openDetail({ noCopies: true })
  try { assert.equal(button().props.disabled, true) } finally { app.unmount() }
})

for (const state of [{ reservationFailure: true }, { loanFailure: true }, { loans: [loan('ACTIVO', 'another-user')] }])
  test(`consulta fallida o ajena nunca habilita el botón: ${JSON.stringify(state)}`, async () => {
    const { app, button } = await openDetail(state)
    try {
      assert.equal(button().props.disabled, true)
      assert.match(text(app.root), /No pudimos comprobar tus reservas y préstamos/)
      state.reservationFailure = false
      state.loanFailure = false
      state.loans = []
      await event(find(app.root, 'button', 'Reintentar consulta de reservas y préstamos'), 'click')
      await flush()
      assert.equal(button().props.disabled, false)
    } finally { app.unmount() }
  })

test('permanece bloqueado mientras carga y revalida una lectura antigua antes de abrir el modal', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  let release
  const state = { waitForLoans: new Promise(resolve => { release = resolve }) }
  const { app, button } = await openDetail(state)
  try {
    assert.equal(button().props.disabled, true)
    release()
    await flush()
    assert.equal(button().props.disabled, false)
    state.reserved = true
    t.mock.timers.tick(5_001)
    await event(button(), 'click')
    await flush()
    assert.equal(button().props.disabled, true)
    assert.equal(find(app.root, 'dialog'), undefined)
    state.reserved = false
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    await flush()
    assert.equal(button().props.disabled, false)
  } finally { app.unmount() }
})

test('confirmar una reserva actualiza el bloqueo sin abandonar la página', async () => {
  const state = {}
  const { app, calls, button } = await openDetail(state)
  try {
    await event(button(), 'click')
    await flush()
    const dialog = find(app.root, 'dialog')
    await model(find(dialog, 'select'), copy.id)
    await event(find(dialog, 'form'), 'submit')
    await flush()
    assert.equal(calls.filter(call => call.options.method === 'POST').length, 1)
    assert.equal(state.reserved, true)
    assert.equal(button().props.disabled, true)
    assert.equal(calls.filter(call => call.url.endsWith('/copies')).length, 1)
    await event(findAll(dialog, node => node.tag === 'button' && node.props['aria-label'] === 'Cerrar diálogo')[0], 'click')
    await flush()
    assert.equal(button().props.disabled, true)
    assert.equal(calls.filter(call => call.url.endsWith('/copies')).length, 2)
    assert.equal(calls.filter(call => call.url.endsWith('/resources/resource')).length, 2)
  } finally { app.unmount() }
})

test('al volver a la ventana comprueba stock y ejemplares sin repetir una lectura en vuelo; un fallo permite reintentar', async () => {
  const state = {}
  const { app, calls, button } = await openDetail(state)
  let release
  try {
    assert.equal(button().props.disabled, false)
    state.waitForCopies = new Promise(resolve => { release = resolve })
    state.copiesFailure = true
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('focus'))
    await flush()
    assert.equal(calls.filter(call => call.url.endsWith('/copies')).length, 2)
    assert.equal(calls.filter(call => call.url.endsWith('/resources/resource')).length, 2)
    assert.equal(button().props.disabled, true)
    release()
    await flush()
    assert.equal(button().props.disabled, true)
    assert.match(text(app.root), /Los ejemplares de este recurso no se pueden consultar/)
    assert.doesNotMatch(text(app.root), /SCHEMA_CAPABILITY|inventory\.resourceCopies|Diagnóstico SQL/)
    state.copiesFailure = false
    await event(find(app.root, 'button', 'Volver a intentar'), 'click')
    assert.equal(button().props.disabled, false)
    assert.equal(calls.filter(call => call.url.endsWith('/copies')).length, 3)
    assert.equal(find(app.root, 'button', 'Actualizar disponibilidad'), undefined)
  } finally { release?.(); app.unmount() }
})

test('503 de stock al volver: historial intacto, reserva bloqueada y reintento solo de disponibilidad', async () => {
  const state = {}
  const { app, calls, button } = await openDetail(state, 'OPERADOR')
  const reads = suffix => calls.filter(({ url }) => url.includes(suffix)).length
  try {
    assert.equal(button().props.disabled, false)
    state.stockFailure = true
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    await flush()
    assert.match(text(app.root), /La disponibilidad del recurso no se puede comprobar/)
    assert.doesNotMatch(text(app.root), /SCHEMA_CAPABILITY|inventory\.resourceDetail|Diagnóstico SQL/)
    assert.equal(button().props.disabled, true)
    assert.equal(reads('/loans/resource/'), 1)
    state.stockFailure = false
    await event(find(app.root, 'button', 'Volver a intentar'), 'click')
    assert.equal(button().props.disabled, false)
    assert.equal(calls.filter(({ url }) => url.endsWith('/resources/resource')).length, 3)
    assert.equal(reads('/copies'), 2)
    assert.equal(reads('/loans/resource/'), 1)
    assert.ok(calls.every(({ options }) => (options.method ?? 'GET') === 'GET'))
  } finally { app.unmount() }
})

test('volver a una pestaña visible revalida una vez aunque también se recupere el foco', async () => {
  const { app, calls } = await openDetail()
  const reads = () => calls.filter(call => call.url.endsWith('/copies')).length
  try {
    document.hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    await flush()
    assert.equal(reads(), 1)

    document.hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    window.dispatchEvent(new Event('focus'))
    await flush()
    assert.equal(reads(), 2)
    assert.equal(calls.filter(call => call.url.endsWith('/resources/resource')).length, 2)
    assert.equal(calls.filter(call => call.url.includes('/loans/reservations?')).length, 2)
    assert.ok(calls.every(call => (call.options.method ?? 'GET') === 'GET'))
  } finally { delete document.hidden; app.unmount() }
})

test('volver con el diálogo abierto mantiene sus ejemplares y comprueba stock al cerrar sin enviar', async () => {
  const state = {}
  const { app, calls, button } = await openDetail(state)
  const reads = () => calls.filter(call => call.url.endsWith('/copies')).length
  try {
    await event(button(), 'click')
    const dialog = find(app.root, 'dialog')
    assert.ok(dialog)
    state.noCopies = true
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    await flush()
    assert.equal(reads(), 1)
    assert.ok(find(app.root, 'dialog'))
    assert.match(text(dialog), /C-1/)

    await event(findAll(dialog, node => node.tag === 'button' && (node.props['aria-label'] === 'Cerrar' || text(node) === 'Cerrar'))[0], 'click')
    await flush()
    assert.equal(find(app.root, 'dialog'), undefined)
    assert.equal(reads(), 2)
    assert.equal(calls.filter(call => call.url.endsWith('/resources/resource')).length, 2)
    assert.equal(button().props.disabled, true)
    assert.ok(calls.every(call => (call.options.method ?? 'GET') === 'GET'))
  } finally { app.unmount() }
})

for (const userType of ['ESTUDIANTE', 'DOCENTE', 'ADMINISTRATIVO']) {
  for (const role of ['USUARIO', 'OPERADOR', 'ADMINISTRADOR']) {
    test(`normativa cupo institucional ${userType} cruzado con rol ${role}`, async () => {
      const { app, button } = await openDetail({ reserved: true, loans: [loan()] }, role, userType)
      try {
        assert.equal(button().props.disabled, userType === 'ESTUDIANTE')
        if (userType !== 'ESTUDIANTE') {
          await event(button(), 'click'); assert.ok(find(app.root, 'dialog'))
        }
      } finally { app.unmount() }
    })
  }
}
for (const userType of ['DOCENTE', 'ADMINISTRATIVO']) test(`${userType}: operaciones fallidas siguen fail-closed sin excepción por tipo`, async () => {
  const { app, button } = await openDetail({ loanFailure: true }, 'USUARIO', userType)
  try { assert.equal(button().props.disabled, true); assert.match(text(app.root), /No pudimos comprobar/) } finally { app.unmount() }
})
