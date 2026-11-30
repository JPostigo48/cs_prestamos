import type { Copy, Resource } from './api/inventory-api'
import type { InventoryCompatibility, RegisteredStock } from './api/compatibility-contracts'
import { isCopyEligibleForLoan } from './api/copy-contracts'

export function exampleCount(count: number) {
  return `${count} ${count === 1 ? 'ejemplar' : 'ejemplares'}`
}

export function availabilityLabel(count: number | null) {
  return count === null ? 'Disponibilidad sin verificar'
    : `${exampleCount(count)} ${count === 1 ? 'disponible' : 'disponibles'}`
}

export function verifiedAvailabilityCount(resource: Resource) {
  return resource.compatibility?.capabilities.verifiedAvailability ? resource.availableCopies : null
}

export function copyStatus(copy: Copy) {
  if (copy.estado === 'NO_DISPONIBLE') return 'Retenido / no prestable'
  if (copy.estado === 'PRESTADO') return 'Prestado'
  if (copy.estado === 'RESERVADO') return 'Reservado'
  return isCopyEligibleForLoan(copy) ? 'Disponible' : 'Registrado como libre'
}

export function copyCondition(copy: Copy) {
  const labels = { APTO: 'Apto', DANADO: 'Dañado', INCOMPLETO: 'Incompleto', DANADO_E_INCOMPLETO: 'Dañado e incompleto', PERDIDO: 'Perdido', ROBADO: 'Robado' }
  return copy.condicionFisica ? labels[copy.condicionFisica] : 'Sin verificar'
}

export function stockBreakdown(stock: RegisteredStock) {
  return [
    `${stock.libres} ${stock.libres === 1 ? 'libre registrado' : 'libres registrados'}`,
    ...([['prestados', 'prestado'], ['retenidos', 'retenido'], ['reservados', 'reservado']] as const)
      .map(([key, singular]) => `${stock[key]} ${stock[key] === 1 ? singular : key}`),
  ].join(', ')
}

export function availabilityNotice(compatibility: InventoryCompatibility | null | undefined, management = false) {
  if (compatibility?.status === 'READY') return ''
  const context = compatibility ? 'El inventario está en actualización.' : 'No se pudo verificar la capacidad del inventario.'
  return management
    ? `${context} Puedes editar datos descriptivos, pero no dar de alta o activar recursos y categorías ni gestionar ejemplares.`
    : `${context} No se puede confirmar la disponibilidad ni reservar ejemplares.`
}
