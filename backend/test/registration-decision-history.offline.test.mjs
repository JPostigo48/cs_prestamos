import test from 'node:test'
import assert from 'node:assert/strict'
import { registrationDecisionHistory } from '../src/modules/users/infrastructure/persistence/prisma/registration-decision-history.ts'

test('historial offline: actor y fecha reales, históricos incompletos permanecen desconocidos', () => {
  const rows = [{ id: 'a', estado: 'APROBADA' }, { id: 'b', estado: 'RECHAZADA' }, { id: 'c', estado: 'PENDIENTE' }]
  const result = registrationDecisionHistory(rows, [
    { id: '1', solicitudRegistroId: 'a', fecha: '2026-10-01T12:00:00Z', datosNuevos: JSON.stringify({ estado: 'APROBADA', actor: { userId: 'staff' } }) },
    { id: '2', solicitudRegistroId: 'a', fecha: '2026-10-02T12:00:00Z', datosNuevos: JSON.stringify({ estado: 'RECHAZADA', actor: { userId: 'wrong' } }) },
    { id: '3', solicitudRegistroId: 'b', fecha: '2026-10-03T12:00:00Z', datosNuevos: JSON.stringify({ estado: 'RECHAZADA' }) },
    { id: '4', solicitudRegistroId: 'c', fecha: '2026-10-04T12:00:00Z', datosNuevos: '{invalid' },
  ])
  assert.deepEqual(result.get('a'), { at: new Date('2026-10-01T12:00:00Z'), actorId: 'staff' })
  assert.deepEqual(result.get('b'), { at: new Date('2026-10-03T12:00:00Z'), actorId: null })
  assert.equal(result.has('c'), false)
})
