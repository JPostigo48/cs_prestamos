import { closedCopyCondition, severityText } from './operation-presentation'
import type { TimelineCopyState, TimelineEvent, TimelineType } from './api/resource-timeline-api'
import { dateTime } from '../../shared/format'

export const timelineLabels: Record<TimelineType, string> = {
  RESERVA: 'Reserva', ENTREGA: 'Entrega', DEVOLUCION: 'Devolución', INCIDENCIA: 'Incidencia',
  CANCELACION: 'Cancelación', VENCIMIENTO: 'Vencimiento', AJUSTE: 'Ajuste de ejemplar', REHABILITACION: 'Rehabilitación',
}
const dateLabels: Record<TimelineType, string> = {
  RESERVA: 'Confirmada el', ENTREGA: 'Entregado el', DEVOLUCION: 'Devuelto el', INCIDENCIA: 'Registrada el',
  CANCELACION: 'Cancelada el', VENCIMIENTO: 'Vencimiento registrado el', AJUSTE: 'Auditado el', REHABILITACION: 'Verificada el',
}
const incidentLabels = { DANO: 'Daño', FALTANTE: 'Faltante', PERDIDA: 'Pérdida', ROBO: 'Robo', PERDIDA_O_ROBO: 'Pérdida o robo' }
const inspectionLabels = { SANO: 'Sano', DESGASTE_NORMAL: 'Desgaste normal', DANADO: 'Dañado' }
const statusLabels = { DISPONIBLE: 'Disponible', RESERVADO: 'Reservado', PRESTADO: 'Prestado', NO_DISPONIBLE: 'No disponible' }
const enabledLabel = (value: boolean) => value ? 'Habilitado' : 'Deshabilitado'

function visibleNote(note?: string) {
  const value = note?.trim().replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '…')
  return value === '…' ? undefined : value
}

export function timelineResult(row: TimelineEvent) {
  switch (row.type) {
    case 'RESERVA': return 'Confirmada'
    case 'CANCELACION': return 'Cancelada'
    case 'VENCIMIENTO': return 'Vencida'
    case 'ENTREGA': return 'Recogido'
    case 'INCIDENCIA': return row.incident ? incidentLabels[row.incident] : 'Registrada'
    case 'DEVOLUCION': return row.incident
      ? (row.condition && row.condition !== 'APTO' ? closedCopyCondition(row.condition) : incidentLabels[row.incident])
      : (row.inspectionCondition ? inspectionLabels[row.inspectionCondition] : row.condition ? closedCopyCondition(row.condition) : 'Recibida')
    case 'REHABILITACION': return 'Aptitud verificada'
    case 'AJUSTE':
      if (row.after?.condition && row.after.condition !== row.before?.condition) return closedCopyCondition(row.after.condition)
      if (row.after?.status && row.after.status !== row.before?.status) return statusLabels[row.after.status]
      if (row.after?.enabled !== undefined && row.after.enabled !== row.before?.enabled) return enabledLabel(row.after.enabled)
      return 'Cambio registrado'
  }
}

type Field = { label: string; value: string; at?: string }
type Section = { title: string; fields: Field[] }

export function timelineSections(row: TimelineEvent): Section[] {
  const sections: Section[] = []
  const add = (title: string, values: [string, string | undefined, 'date'?][]) => {
    const fields = values.flatMap(([label, value, kind]): Field[] => value?.trim()
      ? [kind === 'date' ? { label, value: dateTime(value), at: value } : { label, value }]
      : [])
    if (fields.length) sections.push({ title, fields })
  }
  const extraDate = (value?: string) => value && Date.parse(value) !== Date.parse(row.at) ? value : undefined
  add('Fechas', [
    [dateLabels[row.type], row.at, 'date'], ['Recogida solicitada', extraDate(row.requestedAt), 'date'],
    ['Límite de recogida', extraDate(row.pickupDeadline), 'date'], ['Devolución prevista', extraDate(row.dueAt), 'date'],
    ['Checklist previo', extraDate(row.checkedAt), 'date'],
  ])
  add('Personas', [['Titular', row.holder], ['Responsable', row.responsible]])
  const condition = row.condition && closedCopyCondition(row.condition)
  const inspected = row.inspectionCondition && inspectionLabels[row.inspectionCondition]
  const conditionExplainsIncident = (row.incident === 'DANO' && (row.condition === 'DANADO' || row.condition === 'DANADO_E_INCOMPLETO')) ||
    (row.incident === 'FALTANTE' && row.condition === 'INCOMPLETO')
  const redundantCondition = (row.incident === 'PERDIDA' && row.condition === 'PERDIDO') || (row.incident === 'ROBO' && row.condition === 'ROBADO')
  add('Resultado', [
    ['Incidencia', row.incident && !conditionExplainsIncident ? incidentLabels[row.incident] : undefined],
    ['Condición del ejemplar', redundantCondition ? undefined : condition], ['Inspección final', inspected !== condition ? inspected : undefined],
    ['Gravedad del daño', row.severity ? severityText(row.severity) : undefined],
  ])
  function audited(title: string, state?: TimelineCopyState, other?: TimelineCopyState) {
    add(title, [
      ['Estado', state?.status && state.status !== other?.status ? statusLabels[state.status] : undefined],
      ['Condición', state?.condition && state.condition !== other?.condition ? closedCopyCondition(state.condition) : undefined],
      ['Habilitación', state?.enabled !== undefined && state.enabled !== other?.enabled ? enabledLabel(state.enabled) : undefined],
    ])
  }
  audited('Antes del cambio', row.before, row.after)
  audited('Después del cambio', row.after, row.before)
  const observation = visibleNote(row.observation)
  const inspectionNote = visibleNote(row.inspectionNote)
  add('Observaciones', [
    [row.type === 'CANCELACION' || row.type === 'VENCIMIENTO' || row.type === 'REHABILITACION' ? 'Motivo registrado' : 'Observación', observation],
    ['Nota de inspección', inspectionNote !== observation ? inspectionNote : undefined],
  ])
  return sections
}
