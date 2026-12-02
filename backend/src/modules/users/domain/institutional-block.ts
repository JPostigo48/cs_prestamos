import type { AuditActor } from '../../../shared/application/audit-actor.js';

export const BLOCK_REASONS = ['MATRICULA', 'VINCULACION', 'NO_ACREDITACION', 'OTRA'] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];
export type InstitutionalBlock = {
  blocked: boolean;
  reason: BlockReason | null;
  justification: string | null;
  actor: AuditActor | null;
  startedAt: string | null;
  changedAt: string | null;
};
