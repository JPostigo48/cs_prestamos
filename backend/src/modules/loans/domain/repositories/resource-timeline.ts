import type { Page, PageQuery } from './loan-queries.js';

export enum TimelineType {
  RESERVA = 'RESERVA',
  ENTREGA = 'ENTREGA',
  DEVOLUCION = 'DEVOLUCION',
  INCIDENCIA = 'INCIDENCIA',
  CANCELACION = 'CANCELACION',
  VENCIMIENTO = 'VENCIMIENTO',
  AJUSTE = 'AJUSTE',
  REHABILITACION = 'REHABILITACION',
}

export const timelineConditions = ['APTO', 'DANADO', 'INCOMPLETO', 'DANADO_E_INCOMPLETO', 'PERDIDO', 'ROBADO'] as const;
export const timelineCopyStates = ['DISPONIBLE', 'RESERVADO', 'PRESTADO', 'NO_DISPONIBLE'] as const;
export const timelineInspectionConditions = ['SANO', 'DESGASTE_NORMAL', 'DANADO'] as const;
export const timelineIncidents = ['DANO', 'FALTANTE', 'PERDIDA', 'ROBO', 'PERDIDA_O_ROBO'] as const;
export const timelineSeverities = ['LEVE', 'MODERADA', 'GRAVE'] as const;

export interface TimelineQuery extends PageQuery { copyId?: string; type?: TimelineType }

export interface TimelineCopyState {
  status?: typeof timelineCopyStates[number];
  condition?: typeof timelineConditions[number];
  enabled?: boolean;
}

interface TimelineReferences {
  reservationId?: string;
  loanId?: string;
  returnId?: string;
  closureId?: string;
  episodeId?: string;
  inspectionId?: string;
}

export interface TimelineEvent {
  id: string;
  type: TimelineType;
  at: string;
  copyId: string;
  copyCode: string;
  holder?: string;
  responsible?: string;
  requestedAt?: string;
  pickupDeadline?: string;
  dueAt?: string;
  checkedAt?: string;
  condition?: typeof timelineConditions[number];
  inspectionCondition?: typeof timelineInspectionConditions[number];
  severity?: typeof timelineSeverities[number];
  incident?: typeof timelineIncidents[number];
  observation?: string;
  inspectionNote?: string;
  before?: TimelineCopyState;
  after?: TimelineCopyState;
  references?: TimelineReferences;
}

export abstract class ResourceTimelineReader {
  abstract list(resourceId: string, query: TimelineQuery): Promise<Page<TimelineEvent>>;
}
