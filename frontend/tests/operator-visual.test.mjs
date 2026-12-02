import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { ref } from 'vue'
import { load, loadComponent, testEnvironment, session } from './helpers/modules.mjs'
import { mount, flush, find, findAll, event, model, text } from './helpers/renderer.mjs'
import { returnPolicy, closedLoan } from './helpers/loan-closure-fixtures.mjs'
import { compatibility } from './helpers/inventory-compatibility-fixtures.mjs'

const auth = await load('modules/auth/api/auth-api')
const Operations = await loadComponent('modules/loans/pages/LoanOperationsPage')
const Requests = await loadComponent('modules/users/pages/RegistrationRequestsPage')
const Users = await loadComponent('modules/users/pages/UsersManagementPage')
const Reservations = await loadComponent('modules/loans/components/ReservationsPanel')
const { useUserDetails } = await load('modules/users/useUserDetails')
beforeEach(() => { testEnvironment(); auth.saveSession(session('OPERADOR')) })
const loan = { id: 'loan-visual', copyId: 'copy-visual', userId: 'user-visual', status: 'ACTIVO', startsAt: '2026-01-01T10:00:00Z', endsAt: '2026-01-02T10:00:00Z' }
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jK9sAAAAASUVORK5CYII='
const request = { id: 'request-visual', name: 'Solicitante de prueba', userType: 'ESTUDIANTE', institutionalId: 'TEST-01', status: 'PENDIENTE', evidence: [{ information: png }], approvalBlockers: [], rejectionReason: null, approvedUserId: null }

for (const [name, component, param, option] of [
  ['Usuarios', Users, 'userType', 'ESTUDIANTE'],
  ['Solicitudes', Requests, 'status', 'APROBADA'],
]) test(`${name}: texto pendiente y selector generan un único GET en página 1`, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  auth.saveSession(session('ADMINISTRADOR'))
  const calls = []
  let finish
  globalThis.fetch = async url => {
    const params = Object.fromEntries(new URL(String(url), 'https://test.invalid').searchParams)
    calls.push(params)
    if (calls.length === 3) return new Promise(resolve => { finish = resolve })
    return Response.json({ items: [], total: 21, page: Number(params.page), limit: 20 })
  }
  const app = mount(component)
  try {
    await flush()
    await event(findAll(app.root, n => n.props['aria-label'] === 'Página siguiente')[0], 'click')
    await model(find(app.root, 'input'), ' REV-001 ')
    assert.equal(calls.length, 2)
    if (name === 'Solicitudes') await event(find(app.root, 'button', 'Aprobadas'), 'click')
    else await model(find(app.root, 'select'), option)
    assert.deepEqual(calls.slice(2), [{ [param]: option, institutionalId: 'REV-001', page: '1', limit: '20' }])
    assert.match(text(app.root), /Cargando/)
    t.mock.timers.tick(301)
    await flush()
    assert.equal(calls.length, 3)
    finish(Response.json({ items: [], total: 0, page: 1, limit: 20 }))
    await flush()
    await model(find(app.root, 'input'), 'REV-001')
    t.mock.timers.tick(301)
    await flush()
    assert.equal(calls.length, 3)
  } finally { app.unmount() }
})

for (const [name, component, param, initial, option] of [
  ['Usuarios', Users, 'userType', '', 'ESTUDIANTE'],
  ['Solicitudes', Requests, 'status', 'PENDIENTE', 'RECHAZADA'],
]) for (const selectAfter of [false, true]) test(`${name}: IME suspende el temporizador previo y confirma una sola vez ${selectAfter ? 'con selector' : 'sin selector'}`, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  auth.saveSession(session('ADMINISTRADOR'))
  const calls = []
  globalThis.fetch = async (url, options) => {
    const params = Object.fromEntries(new URL(String(url), 'https://test.invalid').searchParams)
    calls.push({ method: options.method, params })
    return Response.json({ items: [], total: 21, page: Number(params.page), limit: 20 })
  }
  const app = mount(component)
  try {
    await flush()
    await event(findAll(app.root, n => n.props['aria-label'] === 'Página siguiente')[0], 'click')
    assert.deepEqual(calls.map(call => call.params.page), ['1', '2'])
    const input = find(app.root, 'input')
    await model(input, 'REV-')
    t.mock.timers.tick(50)
    await event(input, 'compositionstart')
    // El host de montaje no usa DOM real: v-model no entrega entrada parcial durante IME.
    t.mock.timers.tick(350)
    await flush()
    assert.equal(calls.length, 2)
    await model(input, ' REV-001 ')
    await event(input, 'compositionend')
    assert.equal(calls.length, 2)
    if (selectAfter) {
      if (name === 'Solicitudes') await event(find(app.root, 'button', 'Rechazadas'), 'click')
      else await model(find(app.root, 'select'), option)
    } else {
      t.mock.timers.tick(299); await flush()
      assert.equal(calls.length, 2)
      t.mock.timers.tick(1); await flush()
    }
    const choice = selectAfter ? option : initial
    assert.deepEqual(calls.slice(2), [{ method: 'GET', params: {
      ...(choice ? { [param]: choice } : {}), institutionalId: 'REV-001', page: '1', limit: '20',
    } }])
    await model(input, 'REV-001')
    t.mock.timers.tick(350); await flush()
    assert.equal(calls.length, 3)
  } finally { app.unmount() }
})

test('panel: tarjetas reales, mora, detalles y resolución de ejemplar única entre listas', async () => {
  const calls = []
  globalThis.fetch = async url => {
    calls.push(String(url))
    if (url.includes('/loans/')) return Response.json([loan])
    if (url.includes('/copies/')) return Response.json({ id: loan.copyId, recursoId: 'r', estado: 'PRESTADO', condicionFisica: 'APTO', habilitado: true, codigoInventario: 'TEST-01', recurso: { id: 'r', nombre: 'Equipo confirmado' } })
    return Response.json({ id: loan.userId, name: 'Titular confirmado' })
  }
  const app = mount(Operations)
  try {
    await flush(); await flush()
    assert.match(text(app.root), /Titular confirmado/)
    assert.match(text(app.root), /Equipo confirmado/)
    assert.match(text(app.root), /En mora/)
    assert.equal(calls.filter(url => url.includes('/copies/')).length, 1)
    assert.equal(find(app.root, 'a', 'Solicitudes'), undefined)
    for (const label of ['Activos', 'En mora', 'Entregas de reservas']) assert.ok(find(app.root, 'button', label))
    await event(find(app.root, 'button', 'En mora'), 'click')
    assert.equal(find(app.root, 'button', 'En mora').props['aria-pressed'], true)
    assert.ok(find(app.root, 'button', 'Registrar devolución'))
  } finally { app.unmount() }
})

test('cierre integral revalida ambas listas y al volver a entregas se consulta una vez; conserva resultado y foco', async () => {
  let activeReads = 0, overdueReads = 0, reservationReads = 0, holderReads = 0, writes = 0, closed = false
  globalThis.fetch = async (url, options) => {
    if (url.includes('/reservations?')) { reservationReads++; return Response.json({ items: [], total: 0, page: 1, limit: 20 }) }
    if (url.endsWith('/active')) { activeReads++; return Response.json(closed ? [] : [loan]) }
    if (url.endsWith('/overdue')) { overdueReads++; return Response.json(closed ? [] : [loan]) }
    if (url.endsWith('/return-policy')) return Response.json(returnPolicy(loan.id, []))
    if (url.endsWith('/evidence')) return Response.json([])
    if (url.endsWith('/return')) { writes++; closed = true; return Response.json(closedLoan(loan, JSON.parse(options.body))) }
    if (url.includes('/copies/')) return Response.json({ id: loan.copyId, recursoId: 'r', codigoInventario: 'TEST-01', condicionFisica: 'APTO', habilitado: true, estado: 'PRESTADO', compatibility: compatibility(), recurso: { id: 'r', nombre: 'Equipo' } })
    holderReads++; return Response.json({ id: loan.userId, name: 'María Elena Ríos del Valle' })
  }
  const app = mount(Operations)
  try {
    await flush(); await event(find(app.root, 'button', 'Entregas de reservas'), 'click'); await flush()
    assert.equal(reservationReads, 1)
    await event(find(app.root, 'button', 'Activos'), 'click')
    await event(find(app.root, 'button', 'Registrar devolución'), 'click')
    await flush()
    const header = () => find(find(app.root, 'dialog'), 'header')
    assert.match(text(header()), /Registrar devolución.*María Elena Ríos del Valle.*Equipo · TEST-01/)
    assert.equal(holderReads, 1)
    await model(find(find(app.root, 'dialog'), 'input'), 'SANO')
    await event(find(find(app.root, 'dialog'), 'form'), 'submit'); await flush()
    assert.equal(writes, 1); assert.equal(activeReads, 3); assert.equal(overdueReads, 2); assert.equal(reservationReads, 1)
    assert.match(text(find(app.root, 'dialog')), /¡Devolución exitosa!/)
    assert.match(text(header()), /Devolución registrada.*María Elena Ríos del Valle.*Equipo · TEST-01/)
    assert.equal(holderReads, 1)
    assert.equal(document.activeElement.tag, 'h3')
    assert.match(text(app.root), /Activos · 0/)
    await event(find(find(app.root, 'footer'), 'button', 'Aceptar'), 'click'); await flush()
    assert.equal(find(app.root, 'dialog'), undefined)
    assert.equal(writes, 1); assert.equal(activeReads, 3); assert.equal(overdueReads, 2)
    await event(find(app.root, 'button', 'Entregas de reservas'), 'click'); await flush()
    assert.equal(reservationReads, 2)
  } finally { app.unmount() }
})

test('operador revalida al recuperar foco, no al enfocar dentro ni con diálogo o carga pendiente', async () => {
  let activeReads = 0, overdueReads = 0, release
  globalThis.fetch = async url => {
    if (url.endsWith('/active')) {
      activeReads++
      if (activeReads === 2) return new Promise(resolve => { release = () => resolve(Response.json([loan])) })
      return Response.json([loan])
    }
    if (url.endsWith('/overdue')) { overdueReads++; return Response.json([]) }
    if (url.includes('/copies/')) return Response.json({ id: loan.copyId, recursoId: 'r', codigoInventario: 'INV-001', condicionFisica: 'APTO', habilitado: true, estado: 'PRESTADO', compatibility: compatibility(), recurso: { id: 'r', nombre: 'Equipo' } })
    return Response.json({ id: loan.userId, name: 'Titular' })
  }
  const app = mount(Operations)
  try {
    await flush(); await flush()
    window.dispatchEvent(new Event('focus'))
    assert.equal(activeReads, 1)
    window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'))
    assert.equal(activeReads, 2); assert.equal(overdueReads, 2)
    window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'))
    assert.equal(activeReads, 2); assert.equal(overdueReads, 2)
    release(); await flush(); await flush()
    await event(find(app.root, 'button', 'Cerrar por pérdida o robo'), 'click')
    assert.match(text(find(app.root, 'dialog')), /Equipo · INV-001/)
    window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'))
    assert.equal(activeReads, 2)
    await event(find(find(app.root, 'dialog'), 'button', 'Cerrar'), 'click')
    window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'))
    await flush()
    assert.equal(activeReads, 3)
  } finally { app.unmount() }
  window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'))
  assert.equal(activeReads, 3)
})

test('reservas oculta navegación de una sola página y recupera página fuera de rango', async () => {
  let total = 21
  const pages = []
  globalThis.fetch = async url => {
    const current = Number(new URL(String(url), 'https://test.invalid').searchParams.get('page'))
    pages.push(current)
    return Response.json({ items: [], total, page: current, limit: 20 })
  }
  const app = mount(Reservations, { staff: true })
  try {
    await flush()
    total = 1
    assert.match(text(app.root), /Página 1\s+de 2/)
    await event(findAll(app.root, n => n.props['aria-label'] === 'Página siguiente')[0], 'click')
    await flush()
    assert.deepEqual(pages, [1, 2, 1])
    assert.match(text(app.root), /1 reserva/)
    assert.equal(find(app.root, 'nav', 'Página'), undefined)
  } finally { app.unmount() }
})

test('solicitudes: evidencia imagen, filtros HTTP; aprobación crea cuenta original sin alta manual', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('data:')) return new Response(Buffer.from(String(url).split(',')[1], 'base64'), { headers: { 'content-type': 'image/png' } })
    calls.push({ url: String(url), options })
    return Response.json(options.method === 'POST' ? { request: { ...request, status: 'APROBADA' }, user: { id: 'new-user' } } : String(url).endsWith(request.id) ? request : { items: [request], total: 1, page: 1, limit: 20 })
  }
  const oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL
  URL.createObjectURL = () => 'blob:imagen-prueba'
  URL.revokeObjectURL = () => {}
  const app = mount(Requests)
  try {
    await flush()
    assert.equal(find(app.root, 'img'), undefined)
    await event(find(app.root, 'button', 'Ver evidencia'), 'click'); await flush(); await flush()
    assert.equal(find(app.root, 'img').props.src, 'blob:imagen-prueba')
    assert.doesNotMatch(text(app.root), /base64/)
    await event(find(find(app.root, 'dialog'), 'button', 'Cerrar'), 'click')
    await model(find(app.root, 'input'), ' TEST-01 ')
    t.mock.timers.tick(300)
    await flush()
    assert.ok(calls.some(call => call.url.includes('institutionalId=TEST-01')))
    await event(find(app.root, 'button', 'Aprobar vinculación'), 'click')
    assert.match(text(find(app.root, 'dialog')), /crea el usuario y su cuenta/)
    assert.match(text(find(app.root, 'dialog')), /solicitud original/)
    await event(find(find(app.root, 'dialog'), 'form'), 'submit')
    assert.match(text(app.root), /Solicitud aprobada/)
    assert.match(text(app.root), /Ya puede iniciar sesión/)
    assert.equal(calls.filter(call => call.options.method === 'POST').length, 1)
    assert.equal(calls.find(call => call.options.method === 'POST').url, `/api/users/registration-requests/${request.id}/approve`)
    assert.equal(find(app.root, 'button', 'Crear cuenta de acceso'), undefined)
  } finally { app.unmount(); URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke }
})

test('solicitudes incompletas: bloquear aprobación y mostrar motivos seguros, nunca base64 crudo; rechazo sigue disponible', async () => {
  const incomplete = [
    { ...request, id: 'missing-credentials', approvalBlockers: ['MISSING_CREDENTIALS'] },
    { ...request, id: 'missing-contract', approvalBlockers: undefined },
    { ...request, id: 'unsafe-reason', approvalBlockers: ['passwordHash=NO-DIVULGAR'] },
    { ...request, id: 'unsafe-evidence', evidence: [{ information: 'data:image/png;base64,NO-DIVULGAR' }] },
    { ...request, id: 'legacy', evidence: [{ information: 'EVIDENCIA-TEXTO-ANTIGUA' }] },
  ]
  let posts = 0
  globalThis.fetch = async (_url, options) => {
    if (options.method === 'POST') { posts++; return Response.json({ ...incomplete[0], status: 'RECHAZADA' }) }
    return Response.json({ items: incomplete, total: incomplete.length, page: 1, limit: 20 })
  }
  const app = mount(Requests)
  try {
    await flush()
    assert.doesNotMatch(text(app.root), /NO-DIVULGAR|EVIDENCIA-TEXTO-ANTIGUA|base64/)
    assert.match(text(app.root), /Faltan los datos originales de acceso/)
    const approvals = findAll(app.root, node => node.tag === 'button' && text(node).includes('Aprobar vinculación'))
    assert.equal(approvals.length, incomplete.length)
    assert.ok(approvals.every(node => node.props.disabled))
    for (const button of approvals) await event(button, 'click')
    assert.equal(find(app.root, 'dialog'), undefined)
    assert.equal(posts, 0)
    await event(find(app.root, 'button', 'Rechazar'), 'click')
    await event(find(find(app.root, 'dialog'), 'form'), 'submit')
    assert.equal(posts, 1)
    assert.match(text(app.root), /Rechazo confirmado/)
  } finally { app.unmount() }
})

test('imagen no decodificable bloquea aprobación; cuenta aprobada nunca ofrece alta manual incluso al administrador', async () => {
  auth.saveSession(session('ADMINISTRADOR'))
  globalThis.fetch = async url => String(url).startsWith('data:')
    ? new Response(Buffer.from(String(url).split(',')[1], 'base64'), { headers: { 'content-type': 'image/png' } })
    : Response.json(String(url).endsWith(request.id) ? request : { items: [request, { ...request, id: 'approved', status: 'APROBADA', approvedUserId: 'user-created' }], total: 2, page: 1, limit: 20 })
  const oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL
  URL.createObjectURL = () => 'blob:imagen-prueba'
  URL.revokeObjectURL = () => {}
  const app = mount(Requests)
  try {
    await flush()
    assert.equal(find(app.root, 'button', 'Crear cuenta de acceso'), undefined)
    await event(find(app.root, 'button', 'Ver evidencia'), 'click'); await flush(); await flush()
    await event(find(app.root, 'img'), 'error'); await flush()
    assert.match(text(app.root), /no pudo visualizarse/)
    assert.equal(find(app.root, 'button', 'Aprobar vinculación').props.disabled, true)
  } finally { app.unmount(); URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke }
})

test('aprobación incierta: cerrar y reabrir no permite duplicar la decisión', async () => {
  let posts = 0, checks = 0
  globalThis.fetch = async (url, options) => {
    if (options.method === 'POST') { posts++; return Response.json({}, { status: 500 }) }
    if (new URL(String(url), 'https://test.invalid').searchParams.get('institutionalId') === request.institutionalId) {
      if (++checks === 1) return Response.json({}, { status: 403 })
    }
    return Response.json({ items: [request], total: 1, page: 1, limit: 20 })
  }
  const app = mount(Requests)
  try {
    await flush()
    await event(find(app.root, 'button', 'Aprobar vinculación'), 'click')
    await event(find(find(app.root, 'dialog'), 'form'), 'submit')
    assert.match(text(find(app.root, 'dialog')), /No se confirmó la decisión/)
    await event(find(find(app.root, 'dialog'), 'button', 'Cerrar'), 'click')
    assert.equal(find(app.root, 'dialog'), undefined)
    assert.equal(find(app.root, 'button', 'Aprobar vinculación'), undefined)
    assert.equal(find(app.root, 'button', 'Rechazar'), undefined)
    await event(find(app.root, 'button', 'Ver resultado incierto'), 'click')
    const dialog = find(app.root, 'dialog')
    for (const expectation of [/Acceso denegado/, /La consulta no confirmó una decisión/]) {
      await event(find(dialog, 'button', 'Consultar estado de la solicitud'), 'click')
      assert.match(text(dialog), expectation)
      assert.equal(find(dialog, 'button', 'Confirmar decisión'), undefined)
      await event(find(dialog, 'form'), 'submit')
      assert.equal(posts, 1)
    }
    assert.equal(checks, 2)
    assert.equal(posts, 1)
  } finally { app.unmount() }
})

test('entregas: consulta automática y error comprensible con reintento, sin entrega ficticia', async () => {
  let calls = 0
  globalThis.fetch = async () => { calls++; return Response.json({ message: 'Cannot GET /loans/reservations' }, { status: 404 }) }
  const app = mount(Reservations, { staff: true })
  try {
    await flush(); assert.equal(calls, 1)
    assert.equal(find(app.root, 'button', 'Consultar / actualizar'), undefined)
    assert.doesNotMatch(text(app.root), /F14|Cannot GET|contrato provisional/)
    assert.equal(find(app.root, 'button', 'Confirmar entrega'), undefined)
    assert.ok(find(app.root, 'button', 'Volver a intentar'))
    await event(find(app.root, 'button', 'Volver a intentar'), 'click'); assert.equal(calls, 2)
  } finally { app.unmount() }
})

test('faltan detalles de titular y ejemplar: no aparecen identificadores en filas ni diálogo', async () => {
  globalThis.fetch = async url => {
    if (url.endsWith('/active')) return Response.json([loan])
    if (url.endsWith('/overdue')) return Response.json([])
    return Response.json({}, { status: 404 })
  }
  const app = mount(Operations)
  try {
    await flush(); await flush()
    assert.match(text(app.root), /Datos del titular no disponibles/)
    assert.match(text(app.root), /Datos del recurso no disponibles/)
    assert.doesNotMatch(text(app.root), /copy-visual|user-visual|loan-visual/)
    await event(find(app.root, 'button', 'Registrar devolución'), 'click'); await flush()
    const header = find(find(app.root, 'dialog'), 'header')
    assert.match(text(header), /Datos del titular no disponibles.*Datos del ejemplar no disponibles/)
    assert.doesNotMatch(text(header), /copy-visual|user-visual|loan-visual/)
    await event(find(find(app.root, 'dialog'), 'button', 'Cancelar'), 'click')
    await event(find(app.root, 'button', 'Cerrar por pérdida o robo'), 'click'); await flush()
    assert.match(text(find(app.root, 'dialog')), /Datos del ejemplar no disponibles/)
    assert.doesNotMatch(text(find(app.root, 'dialog')), /copy-visual|user-visual|loan-visual/)
  } finally { app.unmount() }
})

test('entrega confirmada: revalida reservas y ambas listas sin repetir Activos recién consultado', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const reservation = { id: 'reservation-visual', copyId: loan.copyId, userId: loan.userId, requestedAt: new Date(Date.now() - 60_000).toISOString(), pickupDeadline: new Date(Date.now() + 3_600_000).toISOString(), configurationSnapshot: null, status: 'CONFIRMADA' }
  let activeReads = 0, overdueReads = 0, reservationReads = 0, writes = 0
  globalThis.fetch = async (url, options) => {
    if (url.includes('/reservations?')) { reservationReads++; return Response.json({ items: writes ? [] : [reservation], total: writes ? 0 : 1, page: 1, limit: 20 }) }
    if (url.endsWith('/pickup')) { writes++; return Response.json(loan) }
    if (url.endsWith('/active')) { activeReads++; return Response.json(writes ? [loan] : []) }
    if (url.endsWith('/overdue')) { overdueReads++; return Response.json([]) }
    if (url.includes('/copies/')) return Response.json({ id: loan.copyId, recursoId: 'r', codigoInventario: 'TEST-01', condicionFisica: 'APTO', habilitado: true, estado: 'RESERVADO', compatibility: compatibility(), recurso: { id: 'r', nombre: 'Equipo' } })
    return Response.json({ id: loan.userId, name: 'Titular' })
  }
  const app = mount(Operations)
  try {
    await flush(); assert.equal(activeReads, 1); assert.equal(overdueReads, 1); assert.equal(reservationReads, 0)
    await event(find(app.root, 'button', 'Entregas de reservas'), 'click'); await flush(); await flush()
    assert.equal(reservationReads, 1)
    await event(find(app.root, 'button', 'Confirmar entrega'), 'click')
    await event(find(find(app.root, 'dialog'), 'form'), 'submit'); await flush()
    assert.equal(writes, 1); assert.equal(reservationReads, 2); assert.equal(activeReads, 2); assert.equal(overdueReads, 2)
    assert.match(text(app.root), /Entrega confirmada/)
    await event(find(app.root, 'button', 'Activos'), 'click'); await flush()
    assert.equal(activeReads, 2); assert.equal(reservationReads, 2)
    assert.match(text(app.root), /Titular/)
  } finally { app.unmount() }
})

test('reserva de personal: fallo de detalles no revela claves y el diálogo usa código físico', async () => {
  const reservation = { id: 'reservation-visual', copyId: loan.copyId, userId: loan.userId, requestedAt: new Date(Date.now() - 60_000).toISOString(), pickupDeadline: new Date(Date.now() + 3_600_000).toISOString(), configurationSnapshot: null, status: 'CONFIRMADA' }
  let copyAvailable = false
  globalThis.fetch = async url => {
    if (url.includes('/reservations?')) return Response.json({ items: [reservation], total: 1, page: 1, limit: 20 })
    if (url.includes('/copies/')) return copyAvailable
      ? Response.json({ id: loan.copyId, recursoId: 'r', codigoInventario: 'INV-001', condicionFisica: 'APTO', habilitado: true, estado: 'RESERVADO', compatibility: compatibility(), recurso: { id: 'r', nombre: 'Equipo' } })
      : Response.json({}, { status: 404 })
    return Response.json({}, { status: 404 })
  }
  let app = mount(Reservations, { staff: true })
  try {
    await flush(); await flush()
    assert.match(text(app.root), /Datos del titular no disponibles/)
    assert.match(text(app.root), /Datos del ejemplar no disponibles/)
    assert.doesNotMatch(text(app.root), /reservation-visual|copy-visual|user-visual/)
    assert.equal(find(app.root, 'button', 'Confirmar entrega').props.disabled, true)
    app.unmount(); copyAvailable = true; app = mount(Reservations, { staff: true })
    await flush(); await flush()
    await event(find(app.root, 'button', 'Confirmar entrega'), 'click')
    assert.match(text(find(app.root, 'dialog')), /INV-001/)
    assert.doesNotMatch(text(find(app.root, 'dialog')), /reservation-visual|copy-visual|user-visual/)
  } finally { app.unmount() }
})

test('titulares compartidos: consulta solo fuentes recibidas, deduplica, conserva fallback y aborta', async () => {
  const source = ref(null), calls = []
  globalThis.fetch = (url, options) => new Promise(resolve => calls.push({ url: String(url), options, resolve }))
  let users
  const app = mount({ setup() { users = useUserDetails(source); return () => null } })
  try {
    await flush(); assert.equal(calls.length, 0)
    source.value = [{ userId: 'person' }, { userId: 'person' }]; await flush()
    assert.equal(calls.length, 1)
    source.value = [{ userId: 'person' }]; await flush(); assert.equal(calls.length, 1)
    calls[0].resolve(Response.json({ id: 'person', name: 'Nombre confirmado' })); await flush()
    assert.equal(users.value.person.name, 'Nombre confirmado')
    source.value = [{ userId: 'missing' }]; await flush()
    calls[1].resolve(Response.json({}, { status: 404 })); await flush()
    assert.equal(users.value.missing, undefined)
    source.value = [{ userId: 'pending' }]; await flush()
  } finally { app.unmount() }
  assert.equal(calls[2].options.signal.aborted, true)
})
