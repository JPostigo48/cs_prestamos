import { ApiProperty } from '@nestjs/swagger';
import {
  RegistrationRequestStatus,
  UserType,
} from '../../domain/entities/registration-request.js';
import { SanctionStatus, TrustLevel } from '../../domain/entities/user.js';
import { EligibilitySuspensionType } from '../../domain/eligibility-suspension.js';
import { SuspensionType } from '../../../rules/domain/entities/usage-rule.js';
import { PageMetadataDto } from '../../../../shared/presentation/dto/http-error.dto.js';
import { UserResponseDto } from './manage-user.dto.js';

export class AffiliationEvidenceResponseDto {
  @ApiProperty({ type: String }) information!: string;
}

export class RegistrationRequestResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ enum: UserType }) userType!: UserType;
  @ApiProperty({ type: String, nullable: true }) institutionalId!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) requestedAt!: string;
  @ApiProperty({ enum: RegistrationRequestStatus })
  status!: RegistrationRequestStatus;
  @ApiProperty({ type: String, nullable: true }) rejectionReason!:
    string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  approvedUserId!: string | null;
  @ApiProperty({ type: [AffiliationEvidenceResponseDto] })
  evidence!: AffiliationEvidenceResponseDto[];
  @ApiProperty({
    type: [String],
    description:
      'Motivos seguros que impiden aprobar una solicitud pendiente. Vacío si está completa o ya fue decidida. No contiene credenciales. Rechazar con motivo y solicitar un nuevo envío integral si hay bloqueos.',
  })
  approvalBlockers!: string[];
  @ApiProperty({ type: String, format: 'date-time', nullable: true, required: false }) decisionAt?: string | null;
  @ApiProperty({ type: String, nullable: true, required: false }) decisionBy?: string | null;
}

export class RegistrationRequestsPageResponseDto extends PageMetadataDto {
  @ApiProperty({ type: [RegistrationRequestResponseDto] })
  items!: RegistrationRequestResponseDto[];
}

export class ApprovedRegistrationResponseDto {
  @ApiProperty({ type: RegistrationRequestResponseDto })
  request!: RegistrationRequestResponseDto;
  @ApiProperty({ type: UserResponseDto }) user!: UserResponseDto;
}

export class SanctionResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) userId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) violationId!:
    string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) ruleId!:
    string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  ruleVersionId!: string | null;
  @ApiProperty({ enum: SanctionStatus }) status!: SanctionStatus;
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) endsAt!:
    string | null;
  @ApiProperty({ type: Number }) previousTrust!: number;
  @ApiProperty({ type: Number }) resultingTrust!: number;
}

export class TrustProfileResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) userId!: string;
  @ApiProperty({ type: Number }) percentage!: number;
  @ApiProperty({ enum: TrustLevel }) level!: TrustLevel;
  @ApiProperty({ type: Boolean }) currentlyPenalized!: boolean;
}

export class EligibilitySuspensionReferenceDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ enum: [SanctionStatus.ACTIVA, SanctionStatus.PROGRAMADA] })
  status!: 'ACTIVA' | 'PROGRAMADA';
  @ApiProperty({ enum: SuspensionType, nullable: true })
  suspensionType!: SuspensionType | null;
}

export class EligibilitySuspensionResponseDto {
  @ApiProperty({ enum: EligibilitySuspensionType })
  type!: EligibilitySuspensionType;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Fin exclusivo del tramo continuo desde la consulta; nulo si no hay fin confirmable.',
  })
  endsAt!: string | null;
  @ApiProperty({ type: [EligibilitySuspensionReferenceDto] })
  sanctions!: EligibilitySuspensionReferenceDto[];
}

export class InstitutionalBlockActorResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) accountId!: string;
  @ApiProperty({ type: String, format: 'uuid' }) userId!: string;
}

export class InstitutionalBlockResponseDto {
  @ApiProperty({ type: Boolean }) blocked!: boolean;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, nullable: true }) justification!: string | null;
  @ApiProperty({ type: InstitutionalBlockActorResponseDto, nullable: true }) actor!: InstitutionalBlockActorResponseDto | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) startedAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) changedAt!: string | null;
}

export class LoanEligibilityResponseDto {
  @ApiProperty({ type: String, format: 'uuid' }) userId!: string;
  @ApiProperty({ type: InstitutionalBlockResponseDto, description: 'Estado institucional vigente derivado de la auditoría; independiente de sanciones y vinculación.' })
  institutionalBlock!: InstitutionalBlockResponseDto;
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty({ enum: UserType }) institutionalType!: UserType;
  @ApiProperty({ type: Boolean }) eligible!: boolean;
  @ApiProperty({ type: [String] }) reasons!: string[];
  @ApiProperty({ type: Boolean }) hasCurrentAffiliation!: boolean;
  @ApiProperty({ type: [SanctionResponseDto] })
  activeSanctions!: SanctionResponseDto[];
  @ApiProperty({ type: Number }) trustPercentage!: number;
  @ApiProperty({ enum: TrustLevel }) trustLevel!: TrustLevel;
  @ApiProperty({ type: EligibilitySuspensionResponseDto })
  suspension!: EligibilitySuspensionResponseDto;
}
