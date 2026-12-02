import { isStaff } from '../../auth/access-policy'
import { authenticatedRequest, getSession } from '../../auth/api/auth-api'
import { physicalConditions } from '../../inventory/api/copy-contracts'
import { ApiError } from '../../../shared/api/client'
import { parsePage } from './loan-contracts'

export const timelineTypes = ['RESERVA', 'ENTREGA', 'DEVOLUCION', 'INCIDENCIA', 'CANCELACION', 'VENCIMIENTO', 'AJUSTE', 'REHABILITACION'] as const
export type TimelineType = typeof timelineTypes[number]
type CopyCondition = typeof physicalConditions[number]
const copyStatuses = ['DISPONIBLE', 'RESERVADO', 'PRESTADO', 'NO_DISPONIBLE'] as const
const inspections = ['SANO', 'DESGASTE_NORMAL', 'DANADO'] as const
const incidents = ['DANO', 'FALTANTE', 'PERDIDA', 'ROBO', 'PERDIDA_O_ROBO'] as const
const severities = ['LEVE', 'MODERADA', 'GRAVE'] as const
export const referenceKeys = ['reservationId', 'loanId', 'returnId', 'closureId', 'episodeId', 'inspectionId'] as const

export interface TimelineCopyState {
  status?: typeof copyStatuses[number]
  condition?: CopyCondition
  enabled?: boolean
}
export interface TimelineEvent {
  id: string
  type: TimelineType
  at: string
  copyId: string
  copyCode: string
  holder?: string
  responsible?: string
  requestedAt?: string
  pickupDeadline?: string
  dueAt?: string
  checkedAt?: string
  condition?: CopyCondition
  inspectionCondition?: typeof inspections[number]
  severity?: typeof severities[number]
  incident?: typeof incidents[number]
  observation?: string
  inspectionNote?: string
  before?: TimelineCopyState
  after?: TimelineCopyState
  references?: Partial<Record<typeof referenceKeys[number], string>>
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown) => typeof value === 'string'
const instant = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value))
const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value)
const member = (values: readonly string[]) => (value: unknown) => typeof value === 'string' && values.includes(value)
const state = (value: unknown) => object(value) && optional(value.status, member(copyStatuses)) &&
  optional(value.condition, member(physicalConditions)) && optional(value.enabled, v => typeof v === 'boolean')

function validEvent(row: unknown, filter: { copyId?: string; type?: TimelineType }) {
  if (!object(row) || !text(row.id) || !text(row.copyId) || !text(row.copyCode) || !instant(row.at) || !member(timelineTypes)(row.type)) return false
  if (filter.copyId && String(row.copyId).toLowerCase() !== filter.copyId.toLowerCase()) return false
  if (filter.type && row.type !== filter.type && !(filter.type === 'INCIDENCIA' && row.type === 'DEVOLUCION' && member(incidents)(row.incident))) return false
  const refs = row.references
  return ['holder', 'responsible', 'observation', 'inspectionNote'].every(key => optional(row[key], text)) &&
    ['requestedAt', 'pickupDeadline', 'dueAt', 'checkedAt'].every(key => optional(row[key], instant)) &&
    optional(row.condition, member(physicalConditions)) && optional(row.inspectionCondition, member(inspections)) &&
    optional(row.incident, member(incidents)) && optional(row.severity, member(severities)) &&
    optional(row.before, state) && optional(row.after, state) &&
    (refs === undefined || (object(refs) && referenceKeys.every(key => optional(refs[key], text))))
}

export async function getResourceTimeline(resourceId: string, filter: { page: number; copyId?: string; type?: TimelineType }, signal: AbortSignal, sessionKey: string) {
  if (!isStaff(getSession()?.user.role ?? 'USUARIO')) throw new ApiError('Historial restringido al personal.', 403)
  const limit = 20
  const params = new URLSearchParams({ page: String(filter.page), limit: String(limit) })
  if (filter.copyId) params.set('copyId', filter.copyId)
  if (filter.type) params.set('type', filter.type)
  const result = await authenticatedRequest<unknown>(`/loans/resource/${encodeURIComponent(resourceId)}/timeline?${params}`, { signal, sessionKey })
  return parsePage<TimelineEvent>(result, row => validEvent(row, filter), filter.page, limit)
}
