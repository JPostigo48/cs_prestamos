import type { Appeal } from './api/trust-api'

export const appealStatus: Record<Appeal['status'], string> = {
  PENDIENTE: 'Pendiente de revisión', ACEPTADA: 'Aceptada', RECHAZADA: 'Rechazada',
}

export function appealTone(status: Appeal['status']) {
  return status === 'PENDIENTE' ? 'warning' : status === 'ACEPTADA' ? 'success' : 'danger'
}
