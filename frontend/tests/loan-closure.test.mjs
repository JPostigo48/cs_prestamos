import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { ref, defineComponent, h } from 'vue'
import { load, loadComponent, testEnvironment, session } from './helpers/modules.mjs'
import { mount, flush, find, findAll, event, model, text } from './helpers/renderer.mjs'
import { activeLoan, returnPolicy, returnBody, closedLoan, partId, requestId } from './helpers/loan-closure-fixtures.mjs'
import { compatibility } from './helpers/inventory-compatibility-fixtures.mjs'
const auth = await load('modules/auth/api/auth-api')
const api = await load('modules/loans/api/loans-api')
const policy = await load('modules/loans/return-policy')
const contracts = await load('modules/loans/api/loan-contracts')
const closureContracts = await load('modules/loans/api/closure-contracts')
const Dialog = await loadComponent('modules/loans/components/ReturnLoanDialog')
const Incident = await loadComponent('modules/loans/components/CloseIncidentDialog')
const Checklist = await loadComponent('modules/loans/components/ReturnChecklist')
const Receipt = await loadComponent('modules/loans/components/ReturnReceipt')
const history = await load('modules/loans/personal-history')
beforeEach(() => { testEnvironment(); auth.saveSession(session('OPERADOR')); api.setPendingReturn('loan', false) })
const posts = calls => calls.filter(c => c.options.method === 'POST')
const evidenceFor = (type, id = type) => ({ id, loanId: 'loan', type, originalName: 'Referencia ' + type, description: null })
function fixtureFetch(calls, response, historical = returnPolicy(), evidence = () => Response.json([])) {
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/return-policy')) return Response.json(historical)
    if (url.endsWith('/evidence')) return evidence()
    if (options.method === 'POST') return response ? response(url, options) : Response.json(closedLoan(activeLoan(), JSON.parse(options.body)))
    return Response.json(activeLoan())
  }
}
async function selectHealthy(root, received = true) {
  await event(find(root, 'select'), 'change', { target: { value: String(received) } })
  await model(findAll(root, n => n.tag === 'input' && n.props.type === 'radio')[0], 'SANO')
}
const fieldset = (root, legend) => findAll(root, n => n.tag === 'fieldset' && n.children.some(c => c.tag === 'legend' && text(c).includes(legend)))[0]
const radios = group => findAll(group, n => n.tag === 'input' && n.props.type === 'radio')
const severity = (group, value) => radios(group).find(r => r.props.value === value)
const reward = root => find(root, 'p', 'Posible recompensa')
const severityHelp = root => findAll(root, n => n.props.class === 'severity-help')
const incidentDescription = root => {
  const label = find(root, 'label', 'Descripción de la incidencia')
  return label && find(label, 'textarea')
}
test('F09 controlado: ninguna selección implícita ni red ni guardado independiente; cambios pertenecen al padre', async () => {
  const value = ref({ [partId]: null })
  const Harness = defineComponent({ setup: () => () => h(Checklist, { parts: returnPolicy().accessories, modelValue: value.value, disabled: false, 'onUpdate:modelValue': v => { value.value = v } }) })
  const app = mount(Harness)
  try {
    assert.equal(find(app.root, 'select').props.value, '')
    assert.ok(Object.hasOwn(find(app.root, 'select').props, 'required'))
    assert.equal(find(app.root, 'select').props['data-state'], 'pending')
    assert.ok(find(app.root, 'option', 'Sin verificar'))
    assert.match(text(app.root), /0 de 1 recibidos/)
    assert.equal(find(app.root, 'button'), undefined)
    await event(find(app.root, 'select'), 'change', { target: { value: 'false' } })
    assert.equal(value.value[partId], false)
    assert.equal(find(app.root, 'select').props.value, 'false')
    assert.equal(find(app.root, 'select').props['data-state'], 'missing')
    assert.match(text(app.root), /0 de 1 recibidos/)
    await event(find(app.root, 'select'), 'change', { target: { value: 'true' } })
    assert.equal(value.value[partId], true)
    assert.equal(find(app.root, 'select').props['data-state'], 'received')
    assert.match(text(app.root), /1 de 1 recibidos/)
    await event(find(app.root, 'select'), 'change', { target: { value: '' } })
    assert.equal(value.value[partId], null)
  } finally { app.unmount() }
})
test('F09: partes y condición explícitas obligatorias; UNA llamada integral sin fecha cliente ni sanción/copy independiente', async () => {
  const calls = []; fixtureFetch(calls)
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush()
    const submit = () => find(app.root, 'button', 'Confirmar devolución')
    const dialog = find(app.root, 'dialog'), form = find(dialog, 'form'), footer = find(dialog, 'footer')
    assert.match(text(find(dialog, 'header')), /Registrar devolución.*Histórico/)
    assert.equal(footer.contains(submit()), true)
    assert.equal(form.contains(submit()), false)
    assert.equal(submit().props.type, 'submit')
    assert.equal(submit().props.form, form.props.id)
    const radios = findAll(form, n => n.tag === 'input' && n.props.name === 'condition')
    assert.deepEqual(radios.map(r => [r.props.type, r.props.value, r.checked]), [
      ['radio', 'SANO', false], ['radio', 'DESGASTE_NORMAL', false], ['radio', 'DANADO', false],
    ])
    assert.deepEqual(radios.map(r => text(r.parent).trim()), ['Buen estado', 'Desgaste normal', 'Dañado'])
    const observation = find(find(form, 'label', 'Observaciones'), 'textarea')
    assert.equal(observation.props.rows, '2'); assert.equal(observation.props.maxlength, '1000')
    assert.equal(fieldset(form, 'Evidencias existentes'), undefined)
    assert.equal(submit().props.disabled, true)
    await event(find(app.root, 'form'), 'submit'); assert.equal(posts(calls).length, 0)
    await event(find(app.root, 'select'), 'change', { target: { value: 'true' } })
    assert.equal(submit().props.disabled, true)
    await selectHealthy(app.root)
    assert.equal(submit().props.disabled, false)
    await model(observation, 'Observación general')
    await event(find(app.root, 'form'), 'submit')
    const writes = posts(calls)
    assert.equal(writes.length, 1); assert.equal(writes[0].url, '/api/loans/loan/return')
    const body = JSON.parse(writes[0].options.body)
    assert.match(body.requestId, /^[\da-f-]{36}$/i)
    assert.deepEqual(body.inspection, returnBody().inspection)
    assert.equal(body.observation, 'Observación general')
    assert.doesNotMatch(JSON.stringify(body), /returnedAt|checkedAt|effectiveAt|actor|penalty|categoryId/)
    assert.ok(calls.every(c => /\/loans\/loan\/(return-policy|evidence|return)$/.test(c.url)))
    assert.match(text(find(dialog, 'header')), /Devolución registrada.*Histórico/)
    assert.match(text(app.root), /¡Devolución exitosa!/)
    assert.match(text(app.root), /\+0[.,]5 puntos/)
    assert.deepEqual(findAll(footer, node => node.tag === 'button').map(text), ['Aceptar'])
  } finally { app.unmount() }
})
test('F09: daño/faltantes exige descripción y gravedades; una sanción prevista de mayor gravedad, aparte de la mora', async () => {
  const calls = [], historical = returnPolicy()
  historical.serverNow = '2026-01-04T01:02:03.004Z'
  // Nominal y efectivo no son comparables: el contrato no acredita un incremento.
  historical.lateness.appliedPenaltyPoints = 1.25
  fixtureFetch(calls, undefined, historical)
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush()
    await event(find(app.root, 'select'), 'change', { target: { value: 'false' } })
    await model(findAll(app.root, n => n.tag === 'input' && n.props.type === 'radio')[2], 'DANADO')
    const damage = fieldset(app.root, 'Gravedad del daño'), missing = fieldset(app.root, 'Gravedad de faltantes')
    for (const group of [damage, missing]) {
      assert.deepEqual(radios(group).map(r => [r.props.value, r.checked, r.props.required]), [
        ['LEVE', false, ''], ['MODERADA', false, ''], ['GRAVE', false, ''],
      ])
    }
    assert.notEqual(radios(damage)[0].props.name, radios(missing)[0].props.name)
    await model(severity(damage, 'LEVE'), 'LEVE'); await model(severity(damage, 'MODERADA'), 'MODERADA')
    await model(severity(missing, 'GRAVE'), 'GRAVE')
    assert.deepEqual(radios(damage).filter(r => r.checked).map(r => r.props.value), ['MODERADA'])
    assert.equal(find(app.root, 'button', 'Confirmar devolución').props.disabled, true)
    assert.match(text(app.root), /Criterio histórico GRAVE/)
    const lateness = find(app.root, 'section', 'Devolución con retraso')
    assert.match(text(lateness), /Retraso al consultar:\s+2 d 1 h 2 min 3 s 4 ms/)
    assert.match(text(lateness), /Gravedad prevista\s+Moderada/)
    assert.match(text(lateness), /Descuento total previsto\s+10 puntos de confianza/)
    assert.match(text(lateness), /Suspensión total prevista\s+3 días/)
    assert.match(text(lateness), /Penalización ya aplicada\s+Leve ·\s*1.25 puntos descontados/)
    assert.doesNotMatch(text(lateness), /8.75|incremento|adicional|Devolución a tiempo|El servidor|nominal/)
    const projection = text(find(app.root, 'section', 'Sanción prevista'))
    assert.match(projection, /Daño y faltantes · Grave/)
    assert.ok(projection.includes(historical.damageOptions.find(option => option.severity === 'GRAVE').consequence))
    assert.doesNotMatch(projection, /tardanza|1.25|8.75|sin sumar/)
    assert.equal(severityHelp(app.root).length, 1)
    assert.equal(severityHelp(app.root)[0].style.display, 'none')
    assert.match(text(severityHelp(app.root)[0]), /mayor gravedad, sin sumar/)
    await model(incidentDescription(app.root), 'Cable faltante y daño físico')
    await event(find(app.root, 'form'), 'submit')
    assert.equal(posts(calls).length, 1)
    const body = JSON.parse(posts(calls)[0].options.body)
    assert.equal(body.inspection.damageSeverity, 'GRAVE')
    assert.equal(body.inspection.description, 'Cable faltante y daño físico')
    assert.equal('missingSeverity' in body.inspection, false)
  } finally { app.unmount() }
})
const noProjectedLateness = { automatic: true, currentSeverity: null, targetSeverity: null, appliedPenaltyPoints: 0, targetPenaltyPoints: 0, targetSuspensionDays: 0 }

test('T3 puntual al límite: cero accesorios confirmados, franja solo con devolución verificable y sin cifra prometida', async () => {
  const historical = returnPolicy('loan', [])
  historical.lateness = noProjectedLateness
  historical.rewardPolicy.criteria.reward = { referencePoints: 30, fraction: .1, maximumTrust: 100 }
  const calls = []; fixtureFetch(calls, undefined, historical)
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush()
    assert.match(text(app.root), /Devolución a tiempo/)
    assert.match(text(app.root), /Sin accesorios/)
    assert.equal(find(app.root, 'select'), undefined)
    assert.equal(reward(app.root), undefined)
    const conditions = findAll(app.root, n => n.tag === 'input' && n.props.type === 'radio')
    await model(conditions[1], 'DESGASTE_NORMAL')
    assert.equal(find(app.root, 'button', 'Confirmar devolución').props.disabled, false)
    assert.match(text(reward(app.root)), /Posible recompensa\s+por devolución a tiempo y completa\. Se confirma al registrar/)
    assert.doesNotMatch(text(reward(app.root)), /\d|puntos|Consecuencia histórica|versión/)
    await model(conditions[2], 'DANADO')
    assert.equal(reward(app.root), undefined)
    assert.equal(find(app.root, 'button', 'Confirmar devolución').props.disabled, true)
    assert.equal(posts(calls).length, 0)
  } finally { app.unmount() }
})

test('T3 atraso sin proyección de cargo: distingue el retraso exacto, no inventa incremento ni recompensa', async () => {
  const historical = returnPolicy('loan', [])
  historical.serverNow = '2026-01-02T00:00:00.001Z'
  historical.lateness = noProjectedLateness
  fixtureFetch([], undefined, historical)
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush()
    const lateness = find(app.root, 'section', 'Devolución con retraso')
    assert.match(text(lateness), /Sin penalización ni suspensión previstas/)
    assert.match(text(lateness), /Retraso al consultar:\s+1 ms/)
    assert.doesNotMatch(text(lateness), /Devolución a tiempo|0 puntos|0 días|adicional|incremento/)
    await model(severity(fieldset(app.root, 'Condición física'), 'SANO'), 'SANO')
    assert.equal(reward(app.root), undefined)
  } finally { app.unmount() }
})

test('T3 datos de puntualidad discordantes: muestra incertidumbre y conserva gravedad histórica aun sin descuento efectivo', async () => {
  const historical = returnPolicy('loan', [])
  historical.lateness = { ...noProjectedLateness, currentSeverity: 'LEVE' }
  fixtureFetch([], undefined, historical)
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush()
    const lateness = find(app.root, 'section', 'Puntualidad por confirmar')
    assert.match(text(lateness), /Penalización ya aplicada\s+Leve ·\s*Sin descuento efectivo/)
    assert.doesNotMatch(text(lateness), /Devolución a tiempo|Retraso al consultar|0 puntos/)
    await model(severity(fieldset(app.root, 'Condición física'), 'SANO'), 'SANO')
    assert.equal(reward(app.root), undefined)
  } finally { app.unmount() }
})

test('T3 faltante con Buen estado: mantiene verificación completa, exige gravedad y descripción y conserva el payload', async () => {
  const secondPart = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const historical = returnPolicy()
  historical.accessories.push({ id: secondPart, nombre: 'Adaptador histórico' })
  historical.lateness = noProjectedLateness
  const calls = []; fixtureFetch(calls, undefined, historical)
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush()
    const submit = () => find(app.root, 'button', 'Confirmar devolución')
    await model(findAll(app.root, n => n.tag === 'input' && n.props.type === 'radio')[0], 'SANO')
    const checklist = findAll(app.root, n => n.tag === 'select' && Object.hasOwn(n.props, 'required'))
    assert.deepEqual(checklist.map(n => n.props.value), ['', ''])
    assert.equal(reward(app.root), undefined)
    await event(checklist[0], 'change', { target: { value: 'false' } })
    assert.equal(reward(app.root), undefined)
    const missing = fieldset(app.root, 'Gravedad de faltantes')
    assert.ok(missing)
    assert.equal(fieldset(app.root, 'Gravedad del daño'), undefined)
    await event(checklist[1], 'change', { target: { value: 'true' } })
    assert.match(text(app.root), /1 de 2 recibidos/)
    assert.equal(submit().props.disabled, true)
    await model(severity(missing, 'LEVE'), 'LEVE')
    assert.equal(submit().props.disabled, true)
    await model(incidentDescription(app.root), 'No llegó el cable.')
    assert.equal(submit().props.disabled, false)
    await event(find(app.root, 'form'), 'submit')
    assert.equal(posts(calls).length, 1)
    assert.deepEqual(JSON.parse(posts(calls)[0].options.body).inspection, {
      parts: [{ accessoryId: partId, received: false }, { accessoryId: secondPart, received: true }],
      condition: 'SANO', damageSeverity: 'LEVE', description: 'No llegó el cable.', evidenceIds: [],
    })
  } finally { app.unmount() }
})

test('T4 conserva el detalle mientras queda una causa y limpia selecciones incompatibles del borrador', async () => {
  const calls = []; fixtureFetch(calls)
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush()
    const condition = value => model(severity(fieldset(app.root, 'Condición física'), value), value)
    const received = value => event(find(app.root, 'select'), 'change', { target: { value: String(value) } })
    const damage = () => fieldset(app.root, 'Gravedad del daño')
    const missing = () => fieldset(app.root, 'Gravedad de faltantes')
    await received(false); await condition('DANADO')
    await model(severity(damage(), 'GRAVE'), 'GRAVE')
    await model(severity(missing(), 'MODERADA'), 'MODERADA')
    await model(incidentDescription(app.root), 'Daño y faltante del mismo hecho')
    await model(find(find(app.root, 'label', 'Observaciones'), 'textarea'), 'Nota independiente')
    await condition('SANO')
    assert.equal(damage(), undefined)
    assert.equal(severity(missing(), 'MODERADA').checked, true)
    assert.equal(incidentDescription(app.root).value, 'Daño y faltante del mismo hecho')
    await condition('DANADO')
    assert.equal(radios(damage()).some(r => r.checked), false)
    await model(severity(damage(), 'LEVE'), 'LEVE')
    await received(true)
    assert.equal(missing(), undefined)
    assert.equal(incidentDescription(app.root).value, 'Daño y faltante del mismo hecho')
    await received(false)
    assert.equal(radios(missing()).some(r => r.checked), false)
    assert.equal(find(app.root, 'button', 'Confirmar devolución').props.disabled, true)
    await received(true); await condition('SANO')
    assert.equal(incidentDescription(app.root), undefined)
    await condition('DANADO')
    assert.equal(incidentDescription(app.root).value, '')
    assert.match(incidentDescription(app.root).props.placeholder, /qué se dañó/)
    await condition('DESGASTE_NORMAL')
    await event(find(app.root, 'form'), 'submit')
    const [write] = posts(calls)
    assert.equal(posts(calls).length, 1)
    const body = JSON.parse(write.options.body)
    assert.deepEqual(body.inspection, { parts: [{ accessoryId: partId, received: true }], condition: 'DESGASTE_NORMAL', evidenceIds: [] })
    assert.equal(body.observation, 'Nota independiente')
  } finally { app.unmount() }
})

test('T4 presenta campos históricos explícitos, sin deducir efectos de ceros ni repetir aclaraciones', async () => {
  const historical = returnPolicy()
  const shared = 'Excluir desgaste normal. Mayor gravedad acreditada del mismo incidente; no duplicar descripciones equivalentes.'
  const continuation = 'La revisión debe dejar constancia del alcance del daño antes de asignar gravedad, de acuerdo con la descripción acreditada de este ejemplar y el registro que conserva la publicación histórica.'
  const [light, medium, severe] = historical.damageOptions
  Object.assign(light, { penaltyPoints: 0, suspensionType: 'EN_REVISION', suspensionDays: 0 })
  Object.assign(medium, { penaltyPoints: 1, suspensionType: 'TEMPORAL', suspensionDays: 9 })
  Object.assign(severe, { trustEffect: 'SET_ZERO', penaltyPoints: 0, suspensionType: 'INDEFINIDA', suspensionDays: null,
    consequence: 'Establecer confianza en 0; bloqueo indefinido hasta resolución interna o absolución.' })
  for (const option of historical.damageOptions) option.criteria.condition += '. ' + (option === medium ? continuation + ' ' : '') + shared
  historical.damageOptions.reverse()
  fixtureFetch([], undefined, historical)
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush()
    await model(severity(fieldset(app.root, 'Condición física'), 'DANADO'), 'DANADO')
    const group = fieldset(app.root, 'Gravedad del daño')
    assert.deepEqual(radios(group).map(r => r.props.value), ['LEVE', 'MODERADA', 'GRAVE'])
    assert.match(text(severity(group, 'LEVE').parent), /Criterio histórico LEVE.*0\s+Puntos de confianza.*Días de suspensión: no disponibles/)
    assert.match(text(severity(group, 'MODERADA').parent), /Criterio histórico MODERADA.*−1\s+Puntos de confianza.*9\s+Días de suspensión/)
    assert.match(text(severity(group, 'GRAVE').parent), /Criterio histórico GRAVE.*0 %\s+Confianza final prevista.*Suspensión indefinida/)
    const cards = findAll(group, n => n.props.class === 'severity-card')
    assert.ok(cards.every(card => !/nominal|−0|resolución interna|debe dejar constancia|no duplicar/i.test(text(card))))
    const [normative] = severityHelp(app.root)
    const helpTrigger = findAll(group, n => n.tag === 'button' && n.props['aria-controls'] === normative.props.id)[0]
    assert.equal(normative.style.display, 'none')
    await event(helpTrigger, 'click')
    assert.equal(helpTrigger.props['aria-expanded'], true)
    assert.notEqual(normative.style.display, 'none')
    assert.match(text(normative), /Criterio histórico MODERADA\. La revisión debe dejar constancia/)
    assert.ok(text(normative).includes(continuation))
    assert.doesNotMatch(text(normative), /Días de suspensión|Puntos de confianza/)
    assert.equal(find(app.root, 'section', 'Sanción prevista'), undefined)
    await model(severity(group, 'GRAVE'), 'GRAVE')
    assert.ok(text(find(app.root, 'section', 'Sanción prevista')).includes(severe.consequence))
    await event(find(app.root, 'select'), 'change', { target: { value: 'false' } })
    assert.equal(text(app.root).split(shared).length, 2)
  } finally { app.unmount() }
})
for (const condition of ['SANO', 'DESGASTE_NORMAL']) test(`${condition}: comentario no es daño y no envía gravedad ni descripción sancionadora`, () => {
  const body = policy.returnInput(requestId, returnPolicy(), { [partId]: true }, condition, 'GRAVE', 'GRAVE', 'Comentario antiguo', [], 'Observación sana')
  assert.equal(body.inspection.damageSeverity, undefined); assert.equal(body.inspection.description, undefined)
  assert.equal(body.observation, 'Observación sana')
})
for (const damage of ['LEVE', 'MODERADA', 'GRAVE']) for (const missing of ['LEVE', 'MODERADA', 'GRAVE']) test(`normativa daño ${damage} + faltantes ${missing}: un solo daño con máxima gravedad`, () => {
  const levels = ['LEVE', 'MODERADA', 'GRAVE']
  const body = policy.returnInput(requestId, returnPolicy(), { [partId]: false }, 'DANADO', damage, missing, 'Daño y componente faltante', [])
  assert.equal(body.inspection.damageSeverity, levels[Math.max(levels.indexOf(damage), levels.indexOf(missing))])
  assert.equal(Object.keys(body.inspection).filter(k => /severity/i.test(k)).length, 1)
  assert.equal('violations' in body, false)
})
test('faltantes sin daño físico: exige gravedad/descripcion y conserva condición sana, sin inventar segundo hecho', () => {
  const input = (severity, description) => policy.returnInput(requestId, returnPolicy(), { [partId]: false }, 'SANO', '', severity, description, [])
  assert.throws(() => input('', 'Falta cable'))
  assert.throws(() => input('MODERADA', '  '))
  const body = input('MODERADA', 'Falta cable')
  assert.equal(body.inspection.condition, 'SANO'); assert.equal(body.inspection.damageSeverity, 'MODERADA')
})
for (const values of [{}, { [partId]: null }, { [partId]: true, extra: true }]) test(`snapshot completo: rechaza partes incompletas/ajenas ${JSON.stringify(values)}`, () => {
  assert.throws(() => policy.returnInput(requestId, returnPolicy(), values, 'SANO', '', '', '', []))
})
test('snapshot vacío confirmado admite []; snapshot ausente no equivale a vacío', () => {
  assert.deepEqual(policy.returnInput(requestId, returnPolicy('loan', []), {}, 'SANO', '', '', '', []).inspection.parts, [])
  assert.throws(() => policy.returnInput(requestId, { ...returnPolicy(), accessories: undefined }, {}, 'SANO', '', '', '', []))
  assert.equal(closureContracts.validReturnPolicy({ ...returnPolicy(), accessories: undefined }, 'loan'), false)
})
for (const status of ['PLANIFICADO', 'FINALIZADO', 'CERRADO_POR_INCIDENCIA']) test(`${status}: no ofrece una nueva devolución`, async () => {
  const calls = []; fixtureFetch(calls)
  const app = mount(Dialog, { compatibility: compatibility(), loan: { ...activeLoan(), status }, copyLabel: 'No activo' })
  try { await flush(); await selectHealthy(app.root); assert.equal(find(app.root, 'button', 'Confirmar devolución').props.disabled, true); await event(find(app.root, 'form'), 'submit'); assert.equal(posts(calls).length, 0) }
  finally { app.unmount() }
})
test('política fallida: no devolución básica, no snapshot supuesto; lectura se puede reintentar', async () => {
  let fail = true, writes = 0
  globalThis.fetch = async (url, o) => { if (o.method === 'POST') writes++; return url.endsWith('/evidence') ? Response.json([]) : fail ? Response.json({}, { status: 503 }) : Response.json(returnPolicy()) }
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush(); assert.match(text(app.root), /Reintenta la consulta antes de registrar la devolución/)
    assert.equal(find(app.root, 'form'), undefined); assert.doesNotMatch(text(app.root), /Continuar con devolución básica|Sin accesorios|Devolución a tiempo/)
    fail = false; await event(find(app.root, 'button', 'Reintentar consulta'), 'click')
    assert.ok(find(app.root, 'form')); assert.equal(writes, 0)
  } finally { app.unmount() }
})
test('resultado incierto: conserva UUID/cuerpo, prohíbe alteración, GET activo no demuestra fallo; reintento idéntico recupera cierre', async () => {
  const calls = [], body = returnBody(); let fail = true
  fixtureFetch(calls, (_url, options) => fail ? Promise.reject(new Error('timeout')) : Response.json(closedLoan(activeLoan(), JSON.parse(options.body))))
  await assert.rejects(api.returnLoan('loan', body))
  assert.deepEqual(api.getPendingClosure('loan'), body)
  const original = api.getPendingClosure('loan'); original.inspection.condition = 'DANADO'
  assert.equal(api.getPendingClosure('loan').inspection.condition, 'SANO')
  await assert.rejects(api.returnLoan('loan', original), e => e.status === 409)
  assert.equal(posts(calls).length, 1)
  assert.equal(await api.reconcileClosure('loan'), null)
  assert.equal(api.hasPendingReturn('loan'), true)
  fail = false; const result = await api.returnLoan('loan', api.getPendingClosure('loan'))
  assert.equal(result.closure.requestId, body.requestId)
  assert.equal(posts(calls).length, 2); assert.equal(posts(calls)[0].options.body, posts(calls)[1].options.body)
  assert.equal(api.hasPendingReturn('loan'), false)
})
test('GET finalizado sin cierre o cierre de otra operación/actor no constituye éxito', async () => {
  const body = returnBody()
  globalThis.fetch = async () => Response.json({}, { status: 503 })
  await assert.rejects(api.returnLoan('loan', body))
  const original = closedLoan(activeLoan(), body)
  for (const result of [{ ...original, closure: null, reward: null, copy: null }, { ...original, closure: { ...original.closure, requestId: 'other' } }, { ...original, closure: { ...original.closure, actorUserId: 'other' } }]) {
    globalThis.fetch = async () => Response.json(result)
    assert.equal(await api.reconcileClosure('loan'), null)
    assert.equal(api.hasPendingReturn('loan'), true)
  }
  globalThis.fetch = async () => Response.json(original)
  assert.equal((await api.reconcileClosure('loan')).closure.id, 'closure')
})
test('modal incierto: reabrir conserva cuerpo; solo habilita retry exacto tras consulta, no cambios', async () => {
  const calls = []; fixtureFetch(calls, () => Promise.reject(new Error('timeout')), returnPolicy(), () => Response.json([evidenceFor('DEVOLUCION', partId)]))
  const first = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  await flush(); await selectHealthy(first.root)
  await model(findAll(first.root, n => n.tag === 'input' && n.props.type === 'checkbox')[0], [partId])
  await event(find(first.root, 'form'), 'submit')
  assert.deepEqual(api.getPendingClosure('loan').inspection.evidenceIds, [partId])
  assert.match(text(find(first.root, 'footer')), /Resultado incierto/); first.unmount()
  const second = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush(); assert.equal(find(second.root, 'form'), undefined)
    assert.equal(find(second.root, 'button', 'Reintentar la misma operación'), undefined)
    await event(find(second.root, 'button', 'Consultar cierre'), 'click')
    assert.match(text(second.root), /Que el préstamo siga activo no significa que el cierre haya fallado/)
    assert.ok(find(second.root, 'button', 'Reintentar la misma operación'))
    await event(find(second.root, 'button', 'Reintentar la misma operación'), 'click')
    assert.equal(posts(calls).length, 2); assert.equal(posts(calls)[0].options.body, posts(calls)[1].options.body)
  } finally { second.unmount() }
})
for (const status of [400, 409, 503]) test(`error ${status}: no éxito; conserva envío incierto/conflicto y permite corregir rechazo definitivo`, async () => {
  const body = returnBody(); globalThis.fetch = async () => Response.json({ message: 'Rechazado' }, { status })
  await assert.rejects(api.returnLoan('loan', body), e => e.status === status)
  assert.equal(api.hasPendingReturn('loan'), status !== 400)
})
for (const kind of ['PERDIDA', 'ROBO']) test(`${kind}: confirmación/descr obligatorias, UNA llamada contextual; no devolución/inspección/fecha/recompensa`, async () => {
  const calls = []; fixtureFetch(calls)
  const app = mount(Incident, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Incidente' })
  try {
    await flush(); assert.equal(find(app.root, 'button', 'Confirmar cierre por incidencia').props.disabled, true)
    await model(find(app.root, 'textarea'), 'Hecho acreditado')
    await model(find(app.root, 'input'), true)
    assert.equal(find(app.root, 'option', 'Selecciona el tipo de incidente').props.value, '')
    assert.equal(find(app.root, 'button', 'Confirmar cierre por incidencia').props.disabled, true)
    await event(find(app.root, 'form'), 'submit'); assert.equal(posts(calls).length, 0)
    await model(find(app.root, 'select'), kind)
    await model(find(app.root, 'input'), false)
    await event(find(app.root, 'form'), 'submit'); assert.equal(posts(calls).length, 0)
    await model(find(app.root, 'input'), true)
    await event(find(app.root, 'form'), 'submit')
    const writes = posts(calls); assert.equal(writes.length, 1); assert.equal(writes[0].url, '/api/loans/loan/close-incident')
    const body = JSON.parse(writes[0].options.body)
    assert.deepEqual(Object.keys(body).sort(), ['confirmed', 'description', 'evidenceIds', 'kind', 'requestId'])
    assert.equal(body.kind, kind); assert.equal(body.confirmed, true)
    assert.match(text(app.root), kind === 'ROBO' ? /Cierre por robo/ : /Cierre por pérdida/)
    assert.match(text(app.root), /Sin recompensa/)
    const result = closedLoan(activeLoan(), body)
    assert.equal(contracts.validLoan(result), true)
    assert.equal(history.historyState(result), 'CERRADO_POR_INCIDENCIA')
    assert.match(history.combineHistory([result], [])[0].dateLabel, /incidencia/)
    assert.equal(contracts.validLoan({ ...result, return: { returnedAt: result.closure.effectiveAt } }), false)
  } finally { app.unmount() }
})
test('incidencia no disponible: aviso específico, conserva la misma clave y no ofrece devolución alternativa', async () => {
  const calls = []
  fixtureFetch(calls, () => Response.json({ message: 'Temporal' }, { status: 503 }))
  const app = mount(Incident, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Incidente' })
  try {
    await flush()
    await model(find(app.root, 'textarea'), 'Hecho acreditado')
    await model(find(app.root, 'select'), 'PERDIDA')
    await model(find(app.root, 'input'), true)
    await event(find(app.root, 'form'), 'submit'); await flush()
    assert.equal(posts(calls).length, 1)
    assert.ok(api.getPendingClosure('loan')?.requestId)
    assert.match(text(app.root), /El cierre por incidencia no está disponible temporalmente/)
    assert.doesNotMatch(text(app.root), /devolución básica alternativa/)
    assert.equal(find(app.root, 'form'), undefined)
  } finally { app.unmount(); api.setPendingReturn('loan', false) }
})
test('comprobante: faltantes y daño confirmados, retención, descontado real e indefinida sin inferir confianza a cero', () => {
  const body = returnBody()
  body.inspection.condition = 'DANADO'; body.inspection.parts[0].received = false
  const result = closedLoan(activeLoan(), body)
  result.copy = { ...result.copy, estado: 'NO_DISPONIBLE', condicionFisica: 'DANADO_E_INCOMPLETO', habilitado: false }
  result.consequences = [{ violationId: 'v', sanctionId: 's', kind: 'DAMAGE', severity: 'GRAVE', ruleVersionId: 'version', configuredPenaltyPoints: 0,
    effectivePenaltyTotal: 13, suspensionType: 'INDEFINIDA', suspensionDays: null, startsAt: result.closure.effectiveAt, endsAt: null }]
  result.reward = null
  assert.equal(contracts.validLoan(result), true)
  const app = mount(Receipt, { loan: result })
  try {
    assert.match(text(app.root), /A tiempo/)
    assert.match(text(app.root), /Dañado e incompleto.*Deshabilitado.*Retenido/)
    assert.match(text(app.root), /Daño y faltantes de gravedad grave.*13 puntos.*Suspensión indefinida/)
    assert.doesNotMatch(text(app.root), /volverá a estar disponible|DANADO_E_INCOMPLETO|Confianza|Recompensa|Fin registrado|reservas canceladas/)
  }
  finally { app.unmount() }
})

test('recompensa efectiva: singular solo para un punto, sin alterar importes', () => {
  for (const [points, wording] of [[1, '+1 punto'], [2, '+2 puntos']]) {
    const result = closedLoan(activeLoan(), returnBody())
    result.reward = { ...result.reward, calculatedPoints: 3, effectivePoints: points, previousTrust: 100 - points }
    assert.equal(contracts.validLoan(result), true)
    const app = mount(Receipt, { loan: result })
    try {
      assert.equal(text(find(app.root, 'strong', wording)), wording)
      assert.match(text(app.root), new RegExp(`Confianza:.*de.*${100 - points} %.*a.*100 %`))
      assert.match(text(app.root), /Devolución puntual y completa.*tope de confianza/)
      assert.doesNotMatch(text(app.root), /calculados|3 puntos|PUNTUAL_Y_COMPLETO|reservas canceladas/)
    }
    finally { app.unmount() }
  }
})

test('comprobante: no deduce puntualidad de los cargos ni inventa ajustes, fin de suspensión o motivos de cancelación', () => {
  const result = closedLoan(activeLoan(), returnBody())
  result.endsAt = '2026-01-01T23:59:59Z'
  result.reward = { ...result.reward, eligible: false, reason: 'MORA', calculatedPoints: 0, effectivePoints: 0, previousTrust: 0, resultingTrust: 0 }
  result.consequences = [{ violationId: 'v', sanctionId: 's', kind: 'LATENESS', severity: 'MODERADA', ruleVersionId: 'r', configuredPenaltyPoints: 20,
    effectivePenaltyTotal: 6, suspensionType: 'TEMPORAL', suspensionDays: null, startsAt: '2026-01-03T00:00:00Z', endsAt: null }]
  result.cancelledReservationIds = ['no-mostrar-esta-referencia']
  assert.equal(contracts.validLoan(result), true)
  const app = mount(Receipt, { loan: result })
  try {
    assert.match(text(app.root), /Con retraso.*Tardanza moderada.*Descuento efectivo acumulado:.*6 puntos.*Suspensión temporal programada/)
    assert.match(text(app.root), /Confianza al cierre:.*0 %.*1 reserva cancelada/)
    assert.doesNotMatch(text(app.root), /Recompensa|20 puntos|Fin registrado|no-mostrar-esta-referencia|Confianza a 0/)
  } finally { app.unmount() }
})

test('evidencias disponibles: solo devolución/daño del préstamo; selección explícita se incluye en el único cierre', async () => {
  const calls = [], evidenceId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  fixtureFetch(calls, undefined, returnPolicy(), () => Response.json([
    evidenceFor('DANO', evidenceId), evidenceFor('DEVOLUCION', partId), evidenceFor('ENTREGA'), evidenceFor('PERDIDA'),
  ]))
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Evidencias' })
  try {
    await flush(); await selectHealthy(app.root)
    const group = fieldset(app.root, 'Evidencias existentes')
    assert.ok(group)
    assert.equal(find(app.root, 'button', 'Confirmar devolución').props.disabled, false)
    assert.equal(findAll(app.root, n => n.tag === 'input' && n.props.type === 'file').length, 0)
    const boxes = findAll(group, n => n.tag === 'input')
    assert.deepEqual(boxes.map(r => [r.props.type, r.props.value, r.checked]), [['checkbox', evidenceId, false], ['checkbox', partId, false]])
    await model(boxes[0], [evidenceId]); await event(find(app.root, 'form'), 'submit')
    assert.deepEqual(JSON.parse(posts(calls)[0].options.body).inspection.evidenceIds, [evidenceId])
    assert.equal(posts(calls).length, 1)
  } finally { app.unmount() }
})
test('evidencia ajena provoca lectura fallida, nunca habilita devolución silenciosamente sin evidencias', async () => {
  const calls = []; let reads = 0
  fixtureFetch(calls, undefined, returnPolicy(), () => Response.json(++reads === 1
    ? [evidenceFor('DEVOLUCION'), { ...evidenceFor('DANO', 'id-ajeno'), loanId: 'prestamo-ajeno', originalName: 'Nombre ajeno' }]
    : []))
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Evidencias' })
  try {
    await flush()
    assert.equal(find(app.root, 'form'), undefined)
    assert.equal(find(app.root, 'button', 'Confirmar devolución'), undefined)
    assert.match(text(app.root), /No se pudo verificar la evidencia del préstamo\. Reintenta la consulta antes de registrar la devolución/)
    assert.doesNotMatch(text(app.root), /No pudimos comunicarnos|Nombre ajeno|id-ajeno|prestamo-ajeno|Referencia DEVOLUCION/)
    await event(find(app.root, 'button', 'Reintentar consulta'), 'click'); await flush()
    assert.equal(reads, 2)
    assert.equal(find(app.root, 'button', 'Reintentar consulta'), undefined)
    assert.equal(fieldset(app.root, 'Evidencias existentes'), undefined)
    assert.doesNotMatch(text(app.root), /No se pudo verificar la evidencia del préstamo/)
    await selectHealthy(app.root)
    assert.equal(find(app.root, 'button', 'Confirmar devolución').props.disabled, false)
    assert.equal(posts(calls).length, 0)
  } finally { app.unmount() }
})
for (const fault of ['transporte', '503']) test(`T4 evidencia ${fault}: carga y fallo bloquean; reintento con solo excluidas permite []`, async () => {
  const calls = []; let settle, reads = 0
  fixtureFetch(calls, undefined, returnPolicy(), () => ++reads === 1
    ? new Promise((resolve, reject) => { settle = () => fault === '503' ? resolve(Response.json({}, { status: 503 })) : reject(new Error('offline')) })
    : Response.json([evidenceFor('ENTREGA'), evidenceFor('PERDIDA')]))
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Evidencias' })
  try {
    await flush()
    assert.match(text(app.root), /Cargando datos de la devolución/)
    assert.equal(find(app.root, 'form'), undefined)
    settle(); await flush()
    assert.match(text(app.root), /Reintenta la consulta antes de registrar la devolución/)
    if (fault === 'transporte') assert.match(text(app.root), /No pudimos comunicarnos con el servicio/)
    assert.doesNotMatch(text(app.root), /No se pudo verificar la evidencia del préstamo/)
    assert.equal(find(app.root, 'form'), undefined)
    assert.equal(posts(calls).length, 0)
    await event(find(app.root, 'button', 'Reintentar consulta'), 'click')
    await selectHealthy(app.root)
    assert.equal(fieldset(app.root, 'Evidencias existentes'), undefined)
    await event(find(app.root, 'form'), 'submit')
    assert.equal(reads, 2)
    assert.equal(posts(calls).length, 1)
    assert.deepEqual(JSON.parse(posts(calls)[0].options.body).inspection.evidenceIds, [])
  } finally { app.unmount() }
})

test('T4 política histórica con gravedad desconocida no habilita tarjetas ni devolución', async () => {
  const historical = returnPolicy(), calls = []
  historical.damageOptions[2].severity = 'DESCONOCIDA'
  fixtureFetch(calls, undefined, historical)
  const app = mount(Dialog, { compatibility: compatibility(), loan: activeLoan(), copyLabel: 'Histórico' })
  try {
    await flush()
    assert.match(text(app.root), /La política histórica del préstamo está incompleta o no se reconoce/)
    assert.equal(find(app.root, 'form'), undefined)
    assert.equal(find(app.root, 'button', 'Confirmar devolución'), undefined)
    assert.equal(posts(calls).length, 0)
  } finally { app.unmount() }
})
test('restaura UUID y cuerpo desde almacenamiento de sesión tras recarga; actor distinto no recupera esta operación', () => {
  const id = 'restored', body = returnBody()
  const owner = session().user.id
  sessionStorage.setItem('cs-return-pending:' + owner + ':' + id, '1')
  sessionStorage.setItem('cs-return-pending:' + owner + ':' + id + ':body', JSON.stringify(body))
  assert.equal(api.hasPendingReturn(id), true)
  assert.deepEqual(api.getPendingClosure(id), body)
  const other = session('OPERADOR'); other.user.id = 'other-actor'; auth.saveSession(other)
  assert.equal(api.hasPendingReturn(id), false); assert.equal(api.getPendingClosure(id), null)
})
