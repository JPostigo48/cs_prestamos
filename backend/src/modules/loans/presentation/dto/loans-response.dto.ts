import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OpeningDayDto } from '../../../system/presentation/reservation-settings.dto.js';
import { LoanStatus, type Loan } from '../../domain/entities/loan.js';
import { ReservationStatus } from '../../domain/entities/reservation.js';
import { ClosedCopyResponseDto, LoanClosureResponseDto, LoanConsequenceResponseDto, LoanRewardResponseDto } from './loan-closure-response.dto.js';
import {
  ResourceAccessoryResponseDto,
  ResourceLoanPolicyResponseDto,
} from '../../../inventory/presentation/dto/resource-configuration.dto.js';

export class ReservationSettingsSnapshotDto {
  @ApiProperty({ type: 'integer', minimum: 1 }) version!: number;
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 240 }) pickupWaitMinutes!: number;
  @ApiProperty({ type: [OpeningDayDto], nullable: true }) weeklySchedule!: OpeningDayDto[] | null;
  @ApiProperty({ type: String, enum: ['America/Lima'] }) timeZone!: 'America/Lima';
}

export class ReservationNoShowSnapshotDto {
  @ApiProperty({ type: String, format: 'uuid' }) termsVersionId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) ruleVersionId!: string;
}

export class ReservationEligibilitySnapshotDto {
  @ApiProperty({ type: String, format: 'date-time' }) confirmedAt!: string;
  @ApiProperty({ type: Boolean, enum: [true] }) affiliation!: true;
  @ApiProperty({ type: Number, minimum: 0, maximum: 100 }) trust!: number;
}

export class LoanPolicySnapshotDto {
  @ApiProperty({ type: String, format: 'uuid' }) categoryId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) termsVersionId!: string;
}

export class CopyLoanSnapshotDto {
  @ApiPropertyOptional({ type: LoanPolicySnapshotDto, description: 'Referencia común de políticas históricas del préstamo; ausente en legado.' })
  loanPolicy?: LoanPolicySnapshotDto;
  @ApiProperty({ type: 'integer', enum: [1] }) schemaVersion!: 1;
  @ApiProperty({ type: String, format: 'uuid' }) copyId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) resourceId!: string;
  @ApiProperty({
    type: ResourceLoanPolicyResponseDto,
    description:
      'Política histórica capturada al crear, no configuración actual.',
  })
  policy!: ResourceLoanPolicyResponseDto;
  @ApiProperty({ type: [ResourceAccessoryResponseDto] })
  accessories!: ResourceAccessoryResponseDto[];
  @ApiPropertyOptional({ type: ReservationSettingsSnapshotDto, description: 'Configuración operativa congelada. Ausente en instantáneas anteriores; no recalcular el plazo.' })
  reservationSettings?: ReservationSettingsSnapshotDto;
  @ApiPropertyOptional({ type: ReservationNoShowSnapshotDto, description: 'Publicación y variante base de inasistencia congeladas al confirmar; el escalón de reiteración se determina al plazo. Ausente en reservas históricas.' })
  reservationNoShow?: ReservationNoShowSnapshotDto;
  @ApiPropertyOptional({ type: ReservationEligibilitySnapshotDto, description: 'Evidencia al confirmar reservas nuevas; no sustituye la verificación histórica al plazo. Ausente en legado.' })
  reservationEligibility?: ReservationEligibilitySnapshotDto;
}
export class ReturnChecklistPartResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) accessoryId!: string;
  @ApiProperty({ type: String }) nombre!: string;
  @ApiProperty({ type: Boolean }) received!: boolean;
}
export class ReturnChecklistResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) loanId!: string;
  @ApiProperty({
    type: String,
    format: 'uuid',
    description: 'Usuario operador/administrador que persistió la captura.',
  })
  actorId!: string;
  @ApiProperty({ type: String, format: 'date-time' }) checkedAt!: string;
  @ApiProperty({
    type: CopyLoanSnapshotDto,
    nullable: true,
    description:
      'null identifica operación anterior a la captura histórica; no se reconstruye el pasado.',
  })
  configurationSnapshot!: CopyLoanSnapshotDto | null;
  @ApiProperty({ type: [ReturnChecklistPartResponseDto] })
  parts!: ReturnChecklistPartResponseDto[];
}

export class LoanReturnResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) loanId!: string;
  @ApiProperty({ type: String, format: 'date-time' }) returnedAt!: string;
  @ApiProperty({ type: String, nullable: true }) observation!: string | null;
}

export class StaffLoanHistoryResponseDto {
  @ApiProperty({ type: String, nullable: true }) holderName!: string | null;
  @ApiProperty({ type: String, nullable: true }) holderCui!: string | null;
  @ApiProperty({ type: String, nullable: true }) copyCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) actorName!: string | null;
}

export class LoanResponseDto {
  @ApiPropertyOptional({ type: StaffLoanHistoryResponseDto, description: 'Solo historial de recurso para personal; null si no consta.' })
  staffHistory?: Loan['staffHistory'];
  @ApiPropertyOptional({
    type: String,
    enum: ['AVAILABLE', 'UNAVAILABLE'],
    description: 'Disponibilidad de consulta del historial integral de cierre. Ausente significa desconocida; no acredita ausencia de cierre.',
  })
  closureHistory?: Loan['closureHistory'];
  @ApiProperty({ type: LoanClosureResponseDto, nullable: true }) closure!: LoanClosureResponseDto | null;
  @ApiProperty({ type: [LoanConsequenceResponseDto] }) consequences!: LoanConsequenceResponseDto[];
  @ApiProperty({ type: LoanRewardResponseDto, nullable: true }) reward!: LoanRewardResponseDto | null;
  @ApiProperty({ type: ClosedCopyResponseDto, nullable: true }) copy!: ClosedCopyResponseDto | null;
  @ApiProperty({ type: [String], format: 'uuid' }) cancelledReservationIds!: string[];
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) userId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) copyId!: string;
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: string;
  @ApiProperty({ type: String, format: 'date-time' }) endsAt!: string;
  @ApiProperty({ enum: LoanStatus }) status!: LoanStatus;
  @ApiProperty({ type: LoanReturnResponseDto, nullable: true })
  return!: LoanReturnResponseDto | null;
  @ApiProperty({ type: CopyLoanSnapshotDto, nullable: true })
  configurationSnapshot!: CopyLoanSnapshotDto | null;
  @ApiProperty({ type: ReturnChecklistResponseDto, nullable: true })
  returnChecklist!: ReturnChecklistResponseDto | null;
}

export class ReservationResponseDto {
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Nombre de categoría de la proyección operativa. null si no se puede resolver; ausente fuera del listado de personal.' })
  categoryName?: string | null;
  @ApiPropertyOptional({ type: Boolean, description: 'Estado institucional conocido al consultar la página por personal; se revalida bajo lock al entregar.' })
  institutionalBlocked?: boolean;
  @ApiProperty({ type: CopyLoanSnapshotDto, nullable: true })
  configurationSnapshot!: CopyLoanSnapshotDto | null;
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) userId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) copyId!: string;
  @ApiProperty({ type: String, format: 'date-time' }) requestedAt!: string;
  @ApiProperty({ type: String, format: 'date-time' }) pickupDeadline!: string;
  @ApiProperty({ type: 'integer' }) loanDurationHours!: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pickedUpAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;
  @ApiProperty({ enum: ReservationStatus }) status!: ReservationStatus;
  @ApiProperty({ type: String, nullable: true }) cancellationReason!:
    string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) loanId!:
    string | null;
}

export class LoanHistoryPageResponseDto {
  @ApiProperty({ type: [LoanResponseDto] }) items!: LoanResponseDto[];
  @ApiProperty({ type: 'integer', minimum: 0 }) total!: number;
  @ApiProperty({ type: 'integer', minimum: 1 }) page!: number;
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 100 }) limit!: number;
}

export class CopyTransitionStateResponseDto {
  @ApiProperty({ type: String, nullable: true }) status!: string | null;
  @ApiProperty({ type: String, nullable: true }) condition!: string | null;
}
export class CopyHistoryEventResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'date-time' }) at!: string;
  @ApiProperty({ type: String, format: 'uuid' }) copyId!: string;
  @ApiProperty({ type: String, nullable: true }) copyCode!: string | null;
  @ApiProperty({ type: String }) action!: string;
  @ApiProperty({ type: CopyTransitionStateResponseDto }) before!: CopyTransitionStateResponseDto;
  @ApiProperty({ type: CopyTransitionStateResponseDto }) after!: CopyTransitionStateResponseDto;
  @ApiProperty({ type: String, nullable: true }) actorName!: string | null;
  @ApiProperty({ type: String, nullable: true }) observation!: string | null;
}
export class CopyHistoryPageResponseDto {
  @ApiProperty({ type: [CopyHistoryEventResponseDto] }) items!: CopyHistoryEventResponseDto[];
  @ApiProperty({ type: 'integer', minimum: 0 }) total!: number;
  @ApiProperty({ type: 'integer', minimum: 1 }) page!: number;
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 100 }) limit!: number;
}

export class LoanEvidenceResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) loanId!: string;
  @ApiProperty({ enum: ['ENTREGA', 'DEVOLUCION', 'DANO', 'PERDIDA'] })
  type!: string;
  @ApiProperty({ type: String }) originalName!: string;
  @ApiProperty({ type: String }) mimeType!: string;
  @ApiProperty({ type: 'integer' }) sizeBytes!: number;
  @ApiProperty({ type: String }) hash!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ type: String, format: 'uuid' }) uploadedByAccountId!: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: String, format: 'uri' }) url!: string;
}

export class ReservationsPageResponseDto {
  @ApiProperty({ type: [ReservationResponseDto] })
  items!: ReservationResponseDto[];
  @ApiProperty({ type: 'integer', minimum: 0 }) total!: number;
  @ApiProperty({ type: 'integer', minimum: 1 }) page!: number;
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 100 }) limit!: number;
}
