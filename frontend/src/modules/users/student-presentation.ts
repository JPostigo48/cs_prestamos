import { validInstant } from '../../shared/api/calendar'
import type { Page } from '../loans/api/loan-contracts'
import type { Reservation } from '../loans/api/reservations-api'

export function homeGreeting(name?: string | null) {
  const first = typeof name === 'string' ? name.trim().split(/\s+/u)[0] : ''
  if (!first || !/^\p{L}/u.test(first) || first.includes('@') || /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(first)) return 'Hola'
  const upper = first.toLocaleUpperCase('es-PE')
  const lower = first.toLocaleLowerCase('es-PE')
  const display = first === upper && upper !== lower
    ? lower.replace(/(^|[-'’])(\p{L})/gu, (_, separator: string, letter: string) => separator + letter.toLocaleUpperCase('es-PE'))
    : first
  return `Hola, ${display}`
}

export function readError(remote: { error: { value: string }; status: { value: number | null } }, section: string) {
  if (!remote.error.value) return ''
  return remote.status.value === 403 ? `No tienes permiso para consultar ${section}.` : `No se pudo consultar ${section}.`
}

export function reservationSummary(page: Page<Reservation> | null, now = Date.now()) {
  const items = page?.items.filter(item => !validInstant(item.pickupDeadline) || Date.parse(item.pickupDeadline) >= now) ?? []
  const total = page?.total ?? 0
  const expired = (page?.items.length ?? 0) - items.length
  const incomplete = total > (page?.items.length ?? 0)
  const withDeadline = items.filter(item => validInstant(item.pickupDeadline)).length
  // The total confirms the stored status, not the deadlines outside this page.
  // If we know that it includes an expired row, report only the verified floor.
  const partial = expired > 0 && incomplete
  const confirmed = !partial && (incomplete || withDeadline < items.length)
  return { items, count: partial ? withDeadline : total - expired, partial, confirmed, expired }
}
