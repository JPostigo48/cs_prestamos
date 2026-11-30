import { validInstant } from '../../shared/api/calendar'

const lima = { timeZone: 'America/Lima' } as const
const civil = new Intl.DateTimeFormat('sv-SE', { ...lima, year: 'numeric', month: '2-digit', day: '2-digit' })
const longDate = new Intl.DateTimeFormat('es-PE', { ...lima, day: 'numeric', month: 'long', year: 'numeric' })
const weekday = new Intl.DateTimeFormat('es-PE', { ...lima, weekday: 'long' })
const clock = new Intl.DateTimeFormat('es-PE', { ...lima, hour: 'numeric', minute: '2-digit', hour12: true })

export function pickupWindow(requestedAt: unknown, pickupDeadline: unknown, now: number) {
  if (!validInstant(pickupDeadline)) return null
  const end = new Date(pickupDeadline)
  const start = validInstant(requestedAt) && Date.parse(requestedAt) <= end.getTime() ? new Date(requestedAt) : null
  const today = civil.format(now)
  // Advance the calendar, not the instant; UTC is only used as a calendar arithmetic carrier.
  const following = new Date(`${today}T00:00:00Z`)
  following.setUTCDate(following.getUTCDate() + 1)
  const tomorrow = following.toISOString().slice(0, 10)
  const day = (date: Date) => {
    const key = civil.format(date)
    const relative = key === today ? 'Hoy' : key === tomorrow ? 'Mañana' : weekday.format(date)
    return `${relative.charAt(0).toUpperCase()}${relative.slice(1)}`
  }
  return {
    deadlineDay: day(end),
    deadlineTime: clock.format(end),
    deadlineCalendar: longDate.format(end),
    start: start ? `${civil.format(start) === civil.format(end) ? '' : `${day(start)}, ${longDate.format(start)} · `}${clock.format(start)}` : null,
  }
}
