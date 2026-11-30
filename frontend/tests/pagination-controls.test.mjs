import test from 'node:test'
import assert from 'node:assert/strict'
import { h, ref } from 'vue'
import { loadComponent } from './helpers/modules.mjs'
import { mount, flush, find, findAll, event, text } from './helpers/renderer.mjs'

const PaginationControls = await loadComponent('shared/components/PaginationControls')
const label = 'Paginación de reservas'
const setup = (t, initial) => {
  const model = ref({ page: 1, pageSize: 20, itemCount: 20, total: 42, next: 'yes', ...initial })
  const busy = ref(false)
  const intents = []
  const { root, unmount } = mount({ setup: () => () => h(PaginationControls, {
    model: model.value, label, busy: busy.value, onPageChange: page => intents.push(page),
  }) })
  t.after(unmount)
  const button = name => findAll(root, node => node.tag === 'button' && node.props['aria-label'] === name)[0]
  return { model, busy, root, intents, button }
}

test('total conocido: landmark, página actual única y navegación controlada', async t => {
  const { root, model, intents, button } = setup(t)
  assert.equal(find(root, 'nav').props['aria-label'], label)
  const status = findAll(root, node => node.props.role === 'status')
  assert.equal(status.length, 1)
  assert.equal(status[0].props['aria-atomic'], 'true')
  assert.match(text(status[0]), /Página 1\s+de 3/)
  assert.equal(findAll(root, node => node.props['aria-current']).length, 0)
  const previous = button('Página anterior'), next = button('Página siguiente')
  assert.equal(previous.props.disabled, true)
  assert.equal(next.props.type, 'button')
  assert.equal(find(next, 'svg').props['aria-hidden'], 'true')
  await event(previous, 'click')
  await event(next, 'click')
  assert.deepEqual(intents, [2])
  assert.match(text(status[0]), /Página 1\s+de 3/)
  model.value = { ...model.value, page: 2 }
  await flush()
  assert.match(text(status[0]), /Página 2\s+de 3/)
  await event(previous, 'click')
  assert.deepEqual(intents, [2, 1])
})

test('ocupado bloquea ambas intenciones sin quitar el foco de controles navegables', async t => {
  const { root, button, busy, intents } = setup(t, { page: 2 })
  busy.value = true
  await flush()
  assert.equal(find(root, 'nav').props['aria-busy'], true)
  for (const name of ['Página anterior', 'Página siguiente']) {
    const control = button(name)
    assert.equal(control.props['aria-disabled'], true)
    assert.equal(control.props.disabled, false)
    await event(control, 'click')
  }
  assert.deepEqual(intents, [])
  busy.value = false
  await flush()
  await event(button('Página siguiente'), 'click')
  assert.deepEqual(intents, [3])
})

test('límite conocido: respeta el veto explícito y no acepta un sí fuera del total', async t => {
  const { model, root, button, intents } = setup(t, { page: 2, next: 'no' })
  assert.equal(button('Página siguiente').props.disabled, true)
  model.value = { ...model.value, page: 3, next: 'yes', itemCount: 2 }
  await flush()
  assert.match(text(root), /Página 3\s+de 3/)
  assert.equal(button('Página siguiente').props.disabled, true)
  await event(button('Página siguiente'), 'click')
  assert.deepEqual(intents, [])
})

test('primera página sin navegación útil no crea un landmark inerte', async t => {
  const { model, root } = setup(t, { total: 0, itemCount: 0, next: 'no' })
  assert.equal(find(root, 'nav'), undefined)
  model.value = { ...model.value, total: 10, itemCount: 10 }
  await flush()
  assert.equal(find(root, 'nav'), undefined)
  model.value = { ...model.value, total: null, itemCount: 20 }
  await flush()
  assert.equal(find(root, 'nav'), undefined)
})

test('desconocido: avance posible sólo si el consumidor lo declara y retorno desde lote vacío', async t => {
  const { model, root, button, intents } = setup(t, { total: null, next: 'possible' })
  assert.match(text(root), /Página 1\s+Total desconocido/)
  assert.doesNotMatch(text(root), / de \d/)
  await event(button('Consultar página siguiente'), 'click')
  assert.deepEqual(intents, [2])
  model.value = { ...model.value, page: 2, itemCount: 20, next: 'no' }
  await flush()
  assert.equal(button('Página siguiente').props.disabled, true, 'un lote lleno no implica siguiente')
  model.value = { ...model.value, itemCount: 0 }
  await flush()
  assert.equal(button('Página anterior').props.disabled, false)
  await event(button('Página anterior'), 'click')
  assert.deepEqual(intents, [2, 1])
  model.value = { ...model.value, page: 1, next: 'yes' }
  await flush()
  assert.equal(button('Página siguiente').props.disabled, false, 'respeta una señal real sin contar filas')
})

test('reducción del total conserva una salida explícita sin corregir ni consultar al renderizar', async t => {
  const { model, root, busy, button, intents } = setup(t, { page: 5, total: 0, itemCount: 0, next: 'no' })
  assert.match(text(root), /Página 5\s+fuera de rango/)
  assert.doesNotMatch(text(root), / de 0/)
  assert.equal(button('Página siguiente').props.disabled, true)
  assert.deepEqual(intents, [])
  const recover = find(root, 'button', 'Volver a la primera página')
  busy.value = true
  await flush()
  await event(recover, 'click')
  assert.deepEqual(intents, [])
  busy.value = false
  await flush()
  await event(recover, 'click')
  assert.deepEqual(intents, [1])
  assert.equal(model.value.page, 5)
})
