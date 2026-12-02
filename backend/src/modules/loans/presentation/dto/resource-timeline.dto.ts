import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, ValidateIf } from 'class-validator';
import { CopyHistoryQueryDto } from './loan-contracts.dto.js';
import {
  TimelineType, timelineConditions, timelineCopyStates, timelineInspectionConditions, timelineIncidents, timelineSeverities,
  type TimelineCopyState, type TimelineEvent, type TimelineQuery,
} from '../../domain/repositories/resource-timeline.js';

export class ResourceTimelineQueryDto extends CopyHistoryQueryDto implements TimelineQuery {
  @ApiPropertyOptional({ enum: TimelineType, description: 'INCIDENCIA incluye devoluciones con daño o faltantes; no las duplica.' })
  @ValidateIf((_o, v) => v !== undefined)
  @IsEnum(TimelineType)
  type?: TimelineType;
}

export class TimelineCopyStateDto implements TimelineCopyState {
  @ApiPropertyOptional({ enum: [...timelineCopyStates] }) status?: typeof timelineCopyStates[number];
  @ApiPropertyOptional({ enum: [...timelineConditions] }) condition?: typeof timelineConditions[number];
  @ApiPropertyOptional({ type: Boolean }) enabled?: boolean;
}

export class TimelineReferencesDto {
  @ApiPropertyOptional({ type: String, format: 'uuid' }) reservationId?: string;
  @ApiPropertyOptional({ type: String, format: 'uuid' }) loanId?: string;
  @ApiPropertyOptional({ type: String, format: 'uuid' }) returnId?: string;
  @ApiPropertyOptional({ type: String, format: 'uuid' }) closureId?: string;
  @ApiPropertyOptional({ type: String, format: 'uuid' }) episodeId?: string;
  @ApiPropertyOptional({ type: String, format: 'uuid' }) inspectionId?: string;
}

export class TimelineEventDto implements TimelineEvent {
  @ApiProperty({ type: String, description: 'Identidad estable del hecho dentro del historial.' }) id!: string;
  @ApiProperty({ enum: TimelineType }) type!: TimelineType;
  @ApiProperty({ type: String, format: 'date-time' }) at!: string;
  @ApiProperty({ type: String, format: 'uuid' }) copyId!: string;
  @ApiProperty({ type: String, description: 'Código auditado si consta; en otros hechos, código del ejemplar vinculado.' }) copyCode!: string;
  @ApiPropertyOptional({ type: String }) holder?: string;
  @ApiPropertyOptional({ type: String }) responsible?: string;
  @ApiPropertyOptional({ type: String, format: 'date-time' }) requestedAt?: string;
  @ApiPropertyOptional({ type: String, format: 'date-time' }) pickupDeadline?: string;
  @ApiPropertyOptional({ type: String, format: 'date-time' }) dueAt?: string;
  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'Fecha del checklist antecedente, no la del cierre.' }) checkedAt?: string;
  @ApiPropertyOptional({ enum: [...timelineConditions] }) condition?: typeof timelineConditions[number];
  @ApiPropertyOptional({ enum: [...timelineInspectionConditions] }) inspectionCondition?: typeof timelineInspectionConditions[number];
  @ApiPropertyOptional({ enum: [...timelineSeverities] }) severity?: typeof timelineSeverities[number];
  @ApiPropertyOptional({ enum: [...timelineIncidents] }) incident?: typeof timelineIncidents[number];
  @ApiPropertyOptional({ type: String }) observation?: string;
  @ApiPropertyOptional({ type: String }) inspectionNote?: string;
  @ApiPropertyOptional({ type: TimelineCopyStateDto }) before?: TimelineCopyStateDto;
  @ApiPropertyOptional({ type: TimelineCopyStateDto }) after?: TimelineCopyStateDto;
  @ApiPropertyOptional({ type: TimelineReferencesDto }) references?: TimelineReferencesDto;
}

export class TimelinePageDto {
  @ApiProperty({ type: [TimelineEventDto] }) items!: TimelineEventDto[];
  @ApiProperty({ type: 'integer', minimum: 0 }) total!: number;
  @ApiProperty({ type: 'integer', minimum: 1 }) page!: number;
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 100 }) limit!: number;
}
