import assert from 'node:assert/strict'
import test from 'node:test'
import { load } from './helpers/modules.mjs'

const { homeGreeting, reservationSummary } = await load('modules/users/student-presentation')
const now = Date.parse('2035-11-29T18:00:00Z')
const future = { id: 'a', pickupDeadline: '2035-11-29T18:01:00Z' }
const expired = { id: 'b', pickupDeadline: '2035-11-29T17:59:59.999Z' }
const missing = { id: 'c', pickupDeadline: '', requestedAt: '2035-11-29T18:01:00Z' }
const page = (items, total = items.length) => ({ items, total, page: 1, limit: 2 })

test('Inicio: saluda por el primer nombre propio y preserva la grafía no uniforme', () => {
  for (const [input, expected] of [
    ['  RAQUEL ÁLVAREZ ', 'Hola, Raquel'], ['MARÍA-JOSÉ Ruiz', 'Hola, María-José'],
    ['MaCayla Smith', 'Hola, MaCayla'], ['D’Angelo Robles', 'Hola, D’Angelo'],
    ['  ', 'Hola'], [null, 'Hola'], ['raquel@fixture.invalid', 'Hola'], ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Hola'],
  ]) assert.equal(homeGreeting(input), expected)
})

test('Inicio: usa el total filtrado como confirmadas, sin inferir plazos ni leer más páginas', () => {
  assert.deepEqual(reservationSummary(page([future, missing], 7), now), {
    items: [future, missing], count: 7, partial: false, confirmed: true, expired: 0,
  })
  assert.deepEqual(reservationSummary(page([missing]), now), {
    items: [missing], count: 1, partial: false, confirmed: true, expired: 0,
  })
})

test('Inicio: el límite sigue vigente en el instante exacto y una caducidad observada no cuenta por recoger', () => {
  assert.deepEqual(reservationSummary(page([future, expired]), now), {
    items: [future], count: 1, partial: false, confirmed: false, expired: 1,
  })
  assert.deepEqual(reservationSummary(page([future, expired], 7), now), {
    items: [future], count: 1, partial: true, confirmed: false, expired: 1,
  })
  assert.deepEqual(reservationSummary(page([missing, expired], 7), now), {
    items: [missing], count: 0, partial: true, confirmed: false, expired: 1,
  })
  assert.equal(reservationSummary(page([future]), Date.parse(future.pickupDeadline)).count, 1)
  assert.equal(reservationSummary(page([future]), Date.parse(future.pickupDeadline) + 1).count, 0)
})
