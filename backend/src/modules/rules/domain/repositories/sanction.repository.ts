import type { AuditActor } from '../../../../shared/application/audit-actor.js';
import type { Sanction } from '../../../users/domain/entities/user.js';
import type { Appeal, AppealStatus } from '../entities/appeal.js';
import type { RuleVersion } from '../entities/usage-rule.js';
import type { Violation } from '../entities/violation.js';

export interface AppealsQuery {
  userId?: string;
  sanctionId?: string;
  status?: AppealStatus;
  page: number;
  limit: number;
}
export interface SanctionDetail extends Sanction {
  current?: SanctionCurrent | null;
  reason: string | null;
  rule: RuleVersion | null;
  violation: Violation | null;
  appeals: Appeal[];
  history: {
    action: string;
    occurredAt: Date;
    actorAccountId: string | null;
    reason: string | null;
  }[];
}
export interface SanctionAdjustment {
  id: string;
  ruleVersionId: string;
  severity: string;
  effect: 'DISCOUNT' | 'SET_ZERO';
  nominalTarget: number | null;
  nominalIncrement: number | null;
  effectiveDiscount: number;
  previousTrust: number;
  resultingTrust: number;
  suspensionDays: number | null;
  effectiveAt: Date;
  recordedAt: Date;
}
export interface SanctionCurrent {
  severity: string;
  rule: RuleVersion;
  nominalPenaltyTotal: number | null;
  effectivePenaltyTotal: number;
  suspensionDays: number | null;
  adjustments: SanctionAdjustment[];
}
export interface SuspendUserData {
  userId: string;
  ruleId: string;
  reason: string;
  requestId: string;
  occurredAt?: Date;
  incidentId?: string;
  ruleVersionId?: string;
  startsAt?: Date;
  endsAt?: Date | null;
  actor: AuditActor;
}
export abstract class SanctionRepository {
  abstract listAppeals(
    query: AppealsQuery,
  ): Promise<{ items: Appeal[]; total: number; page: number; limit: number }>;
  abstract findDetail(id: string): Promise<SanctionDetail | null>;
  abstract suspend(data: SuspendUserData): Promise<SanctionDetail>;
  abstract lift(
    id: string,
    resolution: string,
    actor: AuditActor,
  ): Promise<SanctionDetail>;
}
