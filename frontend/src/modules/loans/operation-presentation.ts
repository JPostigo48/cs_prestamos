import type { Loan } from './api/loans-api'
import type { Reservation } from './api/reservations-api'
import { ApiError } from '../../shared/api/client'
import { errorMessage } from '../../shared/composables/useRemote'

export const loanStatusLabel = {
  PLANIFICADO: 'Planificado', ACTIVO: 'Activo', FINALIZADO: 'Devuelto',
  CERRADO_POR_INCIDENCIA: 'Cierre por incidencia',
} satisfies Record<Loan['status'], string>

export const reservationStatusLabel = {
  CONFIRMADA: 'Confirmada', RECOGIDA: 'Recogida', CANCELADA: 'Cancelada', VENCIDA: 'Vencida',
} satisfies Record<Reservation['status'], string>

export const consequenceLabel: Record<string, string> = {
  LATENESS: 'Devolución fuera de plazo', DAMAGE: 'Daño o piezas faltantes', LOSS: 'Pérdida o robo', NO_SHOW: 'Reserva no recogida',
}

export function suspensionText(type: string | null, days: number | null): string {
  if (type === 'NINGUNA') return 'Sin suspensión'
  if (type === 'INDEFINIDA') return 'Suspensión indefinida'
  if (type === 'TEMPORAL') return days === null ? 'Suspensión temporal (duración no disponible)' : `Suspensión de ${days} ${days === 1 ? 'día' : 'días'}`
  return 'Suspensión no determinada'
}

export function severityText(severity: string | null): string {
  if (severity === 'LEVE') return 'Leve'
  if (severity === 'MODERADA') return 'Moderada'
  if (severity === 'GRAVE') return 'Grave'
  return severity ? 'Gravedad no reconocida' : 'Sin gravedad indicada'
}

export function closedCopyCondition(condition: string | null): string {
  const labels: Record<string, string> = { APTO: 'Apto', DANADO: 'Dañado', INCOMPLETO: 'Incompleto', DANADO_E_INCOMPLETO: 'Dañado e incompleto', PERDIDO: 'Perdido', ROBADO: 'Robado' }
  return condition ? labels[condition] ?? 'Condición no reconocida' : 'Sin verificar'
}

export function resourceHistoryEntry(loan: Loan) {
  if (loan.status === 'CERRADO_POR_INCIDENCIA') {
    const reason = loan.closure?.reason
    return {
      status: `${reason === 'ROBO' ? 'Robo' : reason === 'PERDIDA' ? 'Pérdida' : 'Pérdida o robo'} · sin devolución real`,
      date: reason && reason !== 'DEVOLUCION' ? loan.closure!.effectiveAt : loan.startsAt,
      dateLabel: reason && reason !== 'DEVOLUCION' ? 'Cierre' : 'Inicio del préstamo',
    }
  }
  if (loan.status === 'FINALIZADO') {
    const returnedAt = loan.return?.returnedAt ?? (loan.closure?.reason === 'DEVOLUCION' ? loan.closure.effectiveAt : null)
    return { status: returnedAt ? 'Devuelto' : 'Finalizado', date: returnedAt ?? loan.startsAt, dateLabel: returnedAt ? 'Devolución' : 'Inicio del préstamo' }
  }
  if (loan.status === 'PLANIFICADO' && loan.startsAt)
    return { status: 'Planificado', date: loan.startsAt, dateLabel: 'Inicio previsto' }
  return { status: loanStatusLabel[loan.status], date: loan.endsAt, dateLabel: 'Devolución límite' }
}

const internalReference = /\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/gi

export function operationMessage(message: string, fallback = 'No pudimos completar la operación. Consulta su estado antes de intentarlo de nuevo.'): string {
  if (/\b(?:SQL(?:STATE)?|Prisma|TypeORM|ECONN\w*|stack trace|QueryFailedError|constraint|exception|persisten\w*|backend|SCHEMA_CAPABILITY_UNAVAILABLE|P\d{4})\b|(?:^|\s)(?:SELECT|INSERT|UPDATE|DELETE)\s/i.test(message)) return fallback
  return message.replace(internalReference, 'referencia interna')
}

export function operationError(cause: unknown): string {
  if (cause instanceof ApiError && cause.status === 401) return 'La sesión terminó. Vuelve a iniciar sesión.'
  if (cause instanceof Error) {
    if (cause.message === 'No se confirmó el snapshot histórico.') return 'No pudimos comprobar las condiciones originales del préstamo. No se registró la devolución.'
    if (cause.message === 'Existe un cierre pendiente: solo se puede reenviar su mismo cuerpo y clave.') return 'Hay un cierre pendiente. Consulta su resultado; solo puedes reintentar la misma operación.'
    if (cause.message === 'Existe un envío legado pendiente sin clave recuperable. Verifica el cierre antes de actuar.') return 'Hay un cierre anterior pendiente que no se puede reenviar. Consulta el cierre antes de actuar.'
  }
  return operationMessage(errorMessage(cause, { capabilityMessage: 'Esta operación no está disponible temporalmente. Consulta su estado más tarde.' }))
}
