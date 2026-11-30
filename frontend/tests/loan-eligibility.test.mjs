import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope } from 'vue'
import { load, session, testEnvironment } from './helpers/modules.mjs'
import { sanction } from './helpers/trust-fixtures.mjs'

const { saveSession } = await load('modules/auth/api/auth-api')
const { readLoanEligibility } = await load('modules/users/api/loan-eligibility')
const { getEligibility } = await load('modules/users/api/student-api')
const { useOwnSanctionDetails } = await load('modules/users/useOwnSanctionDetails')
const owner = session().user.id
const id = '11111111-1111-4111-8111-111111111112'
const second = '11111111-1111-4111-8111-111111111113'
const endsAt = '2035-12-06T02:00:00.000Z'
const active = { id, status: 'ACTIVA', suspensionType: 'TEMPORAL' }
const scheduled = { ...active, id: second, status: 'PROGRAMADA' }
const base = { userId: owner, enabled: false, reasons: ['SANCION_ACTIVA', 'CONFIANZA_INSUFICIENTE'] }
const summary = (type, endsAt, sanctions) => ({ type, endsAt, sanctions })
const temporary = summary('TEMPORAL', endsAt, [active, scheduled])

test('consume el fin continuo tal como lo envía el servidor y conserva los co-motivos', async () => {
  testEnvironment()
  saveSession(session())
  globalThis.fetch = async (url, options) => {
    assert.equal(url, `/api/users/${owner}/loan-eligibility`)
    assert.equal(options.headers.Authorization, 'Bearer offline-test-token')
    return Response.json({ ...base, eligible: false, suspension: temporary, activeSanctions: [{ id: second }] })
  }
  assert.deepEqual(await getEligibility(owner), { ...base, suspension: temporary })
})

test('legacy no deduce suspensión ni permiso de activeSanctions, y NINGUNA no cambia el bloqueo', () => {
  for (const enabled of [false, true]) {
    const result = readLoanEligibility({ ...base, enabled, activeSanctions: [active] }, owner)
    assert.equal(result.suspension, null)
    assert.deepEqual(result.reasons, base.reasons)
  }
  const none = summary('NINGUNA', null, [])
  assert.deepEqual(readLoanEligibility({ ...base, reasons: ['VINCULACION_NO_VIGENTE'], suspension: none }, owner), {
    userId: owner, enabled: false, reasons: ['VINCULACION_NO_VIGENTE'], suspension: none,
  })
})

test('indefinida con temporal y tramo no confirmado conservan sólo referencias autorizadas, sin fecha', () => {
  for (const suspension of [summary('INDEFINIDA', null, [active, { ...scheduled, suspensionType: 'INDEFINIDA' }]),
    summary('NO_CONFIRMADA', null, [{ ...active, suspensionType: null }, scheduled]), summary('TEMPORAL', null, [active])]) {
    assert.deepEqual(readLoanEligibility({ ...base, suspension }, owner).suspension, suspension)
  }
})

test('proyección inválida nunca aporta un tipo, fecha o ID verificable; los motivos originales permanecen', () => {
  for (const invalid of [null, {}, summary('EXTRA', null, []), summary('NINGUNA', endsAt, []), summary('NINGUNA', null, [active]),
    summary('TEMPORAL', undefined, [active]), summary('TEMPORAL', '2035-02-30T02:00:00.000Z', [active]),
    summary('TEMPORAL', '2035-12-06T02:00:00-05:00', [active]), summary('TEMPORAL', endsAt, [scheduled]),
    summary('TEMPORAL', endsAt, [active, active]), summary('TEMPORAL', endsAt, [{ ...active, status: 'ABSUELTA' }]),
    summary('TEMPORAL', endsAt, [{ ...active, id: 'not-a-uuid' }]), summary('TEMPORAL', endsAt, [{ ...active, suspensionType: null }]),
    summary('TEMPORAL', endsAt, [active, { ...scheduled, suspensionType: 'INDEFINIDA' }]),
    summary('INDEFINIDA', endsAt, [{ ...active, suspensionType: 'INDEFINIDA' }]),
    summary('NO_CONFIRMADA', null, [active])]) {
    const result = readLoanEligibility({ ...base, suspension: invalid }, owner)
    assert.equal(result.suspension, null, JSON.stringify(invalid))
    assert.deepEqual(result.reasons, base.reasons)
  }
  assert.equal(readLoanEligibility({ ...base, enabled: true, reasons: [], suspension: temporary }, owner).suspension, null)
  assert.equal(readLoanEligibility({ ...base, suspension: summary('NINGUNA', null, []) }, owner).suspension, null)
})

test('rechaza identidad, booleanos o motivos inválidos en la respuesta base', () => {
  for (const payload of [null, { ...base, userId: second }, { ...base, enabled: 'true' }, { ...base, eligible: true }, { ...base, reasons: ['CONFIANZA_INSUFICIENTE', null] }]) {
    assert.throws(() => readLoanEligibility(payload, owner), error => error.status === 0)
  }
})

function setupDetails(t) {
  testEnvironment()
  const userSession = session('USUARIO', 'ESTUDIANTE')
  saveSession(userSession)
  const scope = effectScope()
  t.after(() => scope.stop())
  return { details: scope.run(() => useOwnSanctionDetails(userSession)), userSession }
}
const signal = () => new AbortController().signal
const detail = (changes = {}) => sanction({ id, userId: owner, ...changes })

test('deduplica lectores en vuelo y reusos; cerrar un lector sólo descarta su resultado', async t => {
  const { details } = setupDetails(t)
  let reads = 0, resolve
  globalThis.fetch = async url => {
    assert.equal(url, `/api/sanctions/${id}`)
    reads++
    return new Promise(r => { resolve = r })
  }
  const dialog = new AbortController()
  const dismissed = assert.rejects(details.load(id, dialog.signal), { name: 'AbortError' })
  const history = details.load(id, signal())
  dialog.abort()
  assert.equal(reads, 1)
  resolve(Response.json(detail()))
  await dismissed
  assert.equal((await history).id, id)
  assert.equal((await details.load(id, signal())).id, id)
  assert.equal(reads, 1)
})

test('reintenta un fallo y descarta caché al revalidar; una respuesta previa nunca sustituye la nueva', async t => {
  const { details } = setupDetails(t)
  let previous, reads = 0
  globalThis.fetch = async () => {
    switch (++reads) {
      case 1: return Response.json({ message: 'no disponible' }, { status: 404 })
      case 2: return new Promise(r => { previous = r })
      default: return Response.json(detail({ status: 'ABSUELTA' }))
    }
  }
  await assert.rejects(details.load(id, signal()), { status: 404 })
  const obsolete = assert.rejects(details.load(id, signal()), { name: 'AbortError' })
  details.reset()
  const latest = await details.load(id, signal())
  previous(Response.json(detail()))
  await obsolete
  assert.equal(latest.status, 'ABSUELTA')
  assert.equal((await details.load(id, signal())).status, 'ABSUELTA')
  assert.equal(reads, 3)
})

test('cambiar la sesión impide publicar una lectura pendiente o reutilizar la previa', async t => {
  const { details, userSession } = setupDetails(t)
  let resolve
  globalThis.fetch = async () => new Promise(r => { resolve = r })
  const response = assert.rejects(details.load(id, signal()), { status: 401 })
  saveSession({ ...userSession, accessToken: 'new-synthetic-session' })
  resolve(Response.json(detail()))
  await response
  assert.equal(details.active.value, false)
  await assert.rejects(details.load(id, signal()), { status: 401 })
})
