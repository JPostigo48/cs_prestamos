import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope } from 'vue'
import { load, loadComponent, session, testEnvironment } from './helpers/modules.mjs'
import { event, find, flush, mount, text } from './helpers/renderer.mjs'
import { compatibility, inventoryCopy } from './helpers/inventory-compatibility-fixtures.mjs'

const { ApiError } = await load('shared/api/client')
const { errorMessage, useRemote } = await load('shared/composables/useRemote')
const technical = 'Diagnóstico [SCHEMA_CAPABILITY_UNAVAILABLE: loans.list]'
const capability = Object.freeze(new ApiError(technical, 503, {
  code: 'SCHEMA_CAPABILITY_UNAVAILABLE', operation: 'loans.list', diagnostic: 'SCHEMA_INCOMPLETE',
}))
const neutral = 'No se pudo completar la solicitud. Vuelve a intentarlo más tarde.'
const options = { capabilityMessage: 'Por ahora no se puede consultar el historial. Vuelve a intentarlo más tarde.' }

test('el 503 de capacidad tiene fallback neutro, respeta el override y conserva el error original', () => {
  assert.equal(errorMessage(capability, options), options.capabilityMessage)
  assert.equal(errorMessage(capability, { capabilityMessage: ` ${options.capabilityMessage} ` }), options.capabilityMessage)
  assert.equal(errorMessage(capability), neutral)
  assert.equal(errorMessage(capability, { capabilityMessage: '  ' }), neutral)
  assert.equal(capability.message, technical)
  assert.equal(capability.status, 503)
  assert.equal(capability.code, 'SCHEMA_CAPABILITY_UNAVAILABLE')
  assert.equal(capability.operation, 'loans.list')
  assert.equal(capability.diagnostic, 'SCHEMA_INCOMPLETE')
  const reason = 'El documento no corresponde al periodo académico declarado.'
  assert.equal(errorMessage(new ApiError(reason, 422), options), reason)
  for (const error of [
    new ApiError('Sin conexión', 0), new ApiError('Sesión vencida', 401), new ApiError('Denegado', 403),
    new ApiError('Servicio temporalmente no disponible', 503), new ApiError('La reserva ya fue atendida', 409),
    new Error('El contrato del historial no coincide'),
  ]) assert.equal(errorMessage(error, options), errorMessage(error))
})

test('useRemote acepta el mensaje sin cambiar la consulta a demanda, el estado ni el reintento', async t => {
  const scope = effectScope()
  t.after(() => scope.stop())
  let calls = 0
  const remote = scope.run(() => useRemote(async () => {
    if (++calls === 1) throw capability
    return ['una fila']
  }, undefined, false, options))
  assert.equal(calls, 0)
  await remote.refresh()
  assert.equal(remote.error.value, options.capabilityMessage)
  assert.equal(remote.status.value, 503)
  await remote.refresh()
  assert.deepEqual(remote.data.value, ['una fila'])
  assert.equal(remote.error.value, '')
  assert.equal(remote.status.value, null)
  assert.equal(calls, 2)
})

const { saveSession } = await load('modules/auth/api/auth-api')
const Categories = await loadComponent('modules/inventory/pages/CategoriesPage')
const Copies = await loadComponent('modules/inventory/components/CopyManager')
for (const [name, component, props, endpoint, operation] of [
  ['Categorías', Categories, {}, '/api/inventory/resources?page=1&limit=1', 'inventory.list'],
  ['Ejemplares', Copies, { resourceId: 'r1', compatibility: compatibility(false) }, '/api/inventory/resources/r1/copies', 'inventory.listCopies'],
]) test(`${name}: 503 tipificado sin diagnóstico en UI, con reintento único y gates intactos`, async () => {
  testEnvironment(); saveSession(session('ADMINISTRADOR'))
  const reads = []
  globalThis.fetch = async (url, options) => {
    reads.push([url, options.method])
    if (url !== endpoint) return Response.json([])
    if (reads.filter(([path]) => path === endpoint).length === 1) return Response.json({
      code: 'SCHEMA_CAPABILITY_UNAVAILABLE', operation, diagnostic: 'SCHEMA_UNKNOWN',
    }, { status: 503 })
    return Response.json(name === 'Categorías' ? { compatibility: compatibility(), data: [], total: 0, page: 1, limit: 1 } : [inventoryCopy()])
  }
  const app = mount(component, props)
  try {
    await flush()
    assert.ok(text(app.root).includes(neutral))
    assert.ok(!text(app.root).includes(operation))
    assert.doesNotMatch(text(app.root), /SCHEMA_CAPABILITY_UNAVAILABLE/)
    const create = () => find(app.root, 'button', name === 'Categorías' ? 'Nueva categoría' : 'Añadir ejemplar')
    assert.equal(create().props.disabled, true)
    if (name === 'Ejemplares') assert.equal(find(app.root, 'input').props.disabled, true)
    const start = reads.length
    await event(find(app.root, 'button', 'Volver a intentar'), 'click')
    assert.deepEqual(reads.slice(start), [[endpoint, 'GET']])
    assert.ok(!text(app.root).includes(neutral))
    if (name === 'Categorías') assert.equal(create().props.disabled, false)
    else {
      assert.equal(create().props.disabled, true)
      assert.equal(find(app.root, 'button', 'Retener').props.disabled, true)
    }
  } finally { app.unmount() }
})
