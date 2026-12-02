import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { h, ref } from 'vue'
import { load, loadComponent, session, testEnvironment } from './helpers/modules.mjs'
import { event, find, findAll, flush, model, mount, text } from './helpers/renderer.mjs'

const auth = await load('modules/auth/api/auth-api')
const History = await loadComponent('modules/loans/components/ResourceHistory')
const id = number => `c0000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const resource = id(1), otherResource = id(2), first = id(3), second = id(4)
const copies = [{ id: first, codigoInventario: 'LAB-A' }, { id: second, codigoInventario: 'LAB-B' }]
const returnEvent = {
  id: 'DEVOLUCION:prestamo:demo:0', type: 'DEVOLUCION', copyId: first, copyCode: 'LAB-A', at: '2026-01-08T13:00:00Z',
  holder: 'Titular de prueba', responsible: 'Operadora de prueba', condition: 'DANADO_E_INCOMPLETO',
  inspectionCondition: 'DANADO', incident: 'DANO', severity: 'MODERADA', observation: 'Falta una pieza.',
  inspectionNote: 'Falta una pieza.', references: { loanId: id(5), returnId: id(6) },
}
const restored = {
  id: 'rehab-1', type: 'REHABILITACION', copyId: second, copyCode: 'LAB-B', at: '2026-01-07T15:00:00Z',
  before: { status: 'NO_DISPONIBLE', condition: 'DANADO' }, after: { status: 'DISPONIBLE', condition: 'APTO' },
  observation: 'Prueba de aptitud registrada.',
}
const page = (number = 1, items = [returnEvent], total = items.length) => Response.json({ page: number, limit: 20, items, total })
const urlOf = url => new URL(String(url), 'https://test.invalid')
const next = root => findAll(root, node => node.tag === 'button' && node.props['aria-label'] === 'Página siguiente')[0]
const rows = root => findAll(root, node => node.tag === 'button' && node.props['aria-haspopup'] === 'dialog')
const filters = root => findAll(root, node => node.tag === 'select')

beforeEach(() => { testEnvironment(); auth.saveSession(session('OPERADOR')) })

for (const role of ['OPERADOR', 'ADMINISTRADOR', 'USUARIO']) test(`timeline de recurso: ${role}`, async () => {
  auth.saveSession(session(role))
  const paths = []
  globalThis.fetch = async url => {
    paths.push(urlOf(url).pathname + urlOf(url).search)
    return page(1, [restored, returnEvent]) // El componente respeta el orden recibido.
  }
  const { root, unmount } = mount(History, { resourceId: resource, copies })
  try {
    await flush()
    if (role === 'USUARIO') {
      assert.deepEqual(paths, [])
      assert.equal(find(root, 'section'), undefined)
      return
    }
    assert.deepEqual(paths, [`/api/loans/resource/${resource}/timeline?page=1&limit=20`])
    assert.equal(rows(root).length, 2)
    assert.match(text(rows(root)[0]), /Rehabilitación.*LAB-B.*Aptitud verificada/s)
    assert.match(text(rows(root)[1]), /Devolución.*LAB-A.*Titular de prueba.*Dañado e incompleto/s)
    assert.doesNotMatch(text(root), /Ocultar|Ver cambios auditados|DANADO|OPERADOR|c0000000/)
  } finally { unmount() }
})

test('abre detalle con pares etiqueta/valor sin otra petición, deduplica notas y restaura foco al cancelar', async () => {
  let requests = 0
  globalThis.fetch = async () => { requests++; return page(1, [returnEvent, restored]) }
  const { root, unmount } = mount(History, { resourceId: resource, copies })
  try {
    await flush()
    const trigger = rows(root)[0]
    trigger.matches = () => false // Soporte mínimo del método DOM que usa el modal.
    await event(trigger, 'click', { currentTarget: trigger })
    const dialog = find(root, 'dialog')
    assert.equal(dialog.open, true)
    assert.match(dialog.props.class, /event-detail-dialog.*scroll-body|scroll-body.*event-detail-dialog/)
    assert.match(text(dialog), /Ejemplar LAB-A.*Fechas.*Devuelto el.*Titular.*Titular de prueba.*Responsable.*Operadora de prueba/s)
    assert.match(text(dialog), /Condición del ejemplar.*Dañado e incompleto.*Gravedad del daño.*Moderada/s)
    assert.equal(text(dialog).match(/Falta una pieza\./g)?.length, 1)
    assert.equal(findAll(dialog, node => node.tag === 'time').length, 1)
    assert.doesNotMatch(text(dialog), /Referencias internas|c0000000|Antes del cambio|Después del cambio|DANADO_E_INCOMPLETO/)
    await event(dialog, 'cancel')
    assert.equal(find(root, 'dialog'), undefined)
    assert.equal(document.activeElement, trigger)
    await event(rows(root)[1], 'click')
    const rehab = text(find(root, 'dialog'))
    assert.match(rehab, /Antes del cambio.*No disponible.*Dañado.*Después del cambio.*Disponible.*Apto/s)
    assert.doesNotMatch(rehab, /Personas|Referencias internas|NO_DISPONIBLE/)
    assert.equal(requests, 1)
  } finally { unmount() }
})

test('el modal oculta identificadores técnicos en todos los tipos de evento y conserva el código y las notas útiles', async () => {
  const types = ['RESERVA', 'ENTREGA', 'DEVOLUCION', 'INCIDENCIA', 'CANCELACION', 'VENCIMIENTO', 'AJUSTE', 'REHABILITACION']
  const events = types.map(type => ({
    ...restored, id: type + id(7), type, references: { loanId: id(8), inspectionId: id(9) },
    observation: `Nota útil para el ejemplar ${id(10).toUpperCase()}.`, inspectionNote: id(11),
  }))
  globalThis.fetch = async () => page(1, events)
  const { root, unmount } = mount(History, { resourceId: resource, copies })
  try {
    await flush()
    for (const row of rows(root)) {
      await event(row, 'click')
      const dialog = find(root, 'dialog')
      assert.match(text(dialog), /Ejemplar LAB-B.*Nota útil para el ejemplar/s)
      assert.doesNotMatch(text(dialog), /Referencias internas|c0000000|Nota de inspección/i)
      await event(dialog, 'cancel')
    }
    assert.equal(rows(root).length, types.length)
  } finally { unmount() }
})

test('ambos filtros reinician la página y las respuestas fuera de orden no recuperan filas obsoletas', async () => {
  const calls = []
  let resolveNext
  globalThis.fetch = async (url, { signal }) => {
    const { pathname, searchParams } = urlOf(url)
    const number = Number(searchParams.get('page')), type = searchParams.get('type'), copy = searchParams.get('copyId')
    calls.push({ resource: pathname.split('/').at(-2), number, type, copy, signal })
    if (number === 2 && !type) return new Promise(resolve => { resolveNext = resolve })
    if (copy === second || pathname.includes(otherResource)) return page(number, [])
    return page(number, [returnEvent], 21)
  }
  const resourceId = ref(resource)
  const { root, unmount } = mount({ setup: () => () => h(History, { resourceId: resourceId.value, copies }) })
  try {
    await flush()
    assert.match(text(root), /Página 1\s+de 2/)
    await event(next(root), 'click')
    assert.match(text(root), /Cargando/)
    await model(filters(root)[1], 'INCIDENCIA')
    assert.equal(calls[1].signal.aborted, true)
    assert.match(text(rows(root)[0]), /Devolución/)
    resolveNext(page(2, [restored], 21))
    await flush()
    assert.match(text(rows(root)[0]), /Devolución/)
    await event(next(root), 'click')
    assert.match(text(root), /Página 2\s+de 2/)
    await model(filters(root)[0], second)
    assert.match(text(root), /No hay eventos registrados para estos filtros/)
    resourceId.value = otherResource
    await flush()
    assert.deepEqual(calls.map(({ resource, number, type, copy }) => [resource, number, type, copy]), [
      [resource, 1, null, null], [resource, 2, null, null], [resource, 1, 'INCIDENCIA', null],
      [resource, 2, 'INCIDENCIA', null], [resource, 1, 'INCIDENCIA', second], [otherResource, 1, 'INCIDENCIA', second],
    ])
  } finally { unmount() }
})

test('el 503 ofrece reintento sin mostrar errores internos; distingue una página vacía', async () => {
  let requests = 0
  globalThis.fetch = async () => ++requests === 1
    ? Response.json({ message: 'SQL interno para un recurso de prueba' }, { status: 503 })
    : page(1, [])
  const { root, unmount } = mount(History, { resourceId: resource })
  try {
    await flush()
    assert.match(text(root), /no está disponible temporalmente/)
    assert.doesNotMatch(text(root), /SQL interno|no tiene eventos/)
    await event(find(root, 'button', 'Volver a intentar'), 'click')
    assert.match(text(root), /no tiene eventos registrados/)
    assert.equal(requests, 2)
  } finally { unmount() }
})

test('al cambiar de sesión desaparecen las filas y el modal sin consultar con el nuevo rol', async () => {
  let requests = 0
  globalThis.fetch = async () => { requests++; return page() }
  const { root, unmount } = mount(History, { resourceId: resource })
  try {
    await flush()
    await event(rows(root)[0], 'click')
    assert.ok(find(root, 'dialog'))
    auth.saveSession(session('USUARIO'))
    await flush()
    assert.equal(find(root, 'section'), undefined)
    assert.equal(find(root, 'dialog'), undefined)
    assert.equal(requests, 1)
  } finally { unmount() }
})
