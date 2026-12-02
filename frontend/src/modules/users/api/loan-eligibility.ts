import { validInstant } from '../../../shared/api/calendar'
import { ApiError } from '../../../shared/api/client'
import { record, uuid } from '../../trust/api/trust-contracts'

export interface SuspensionReference {
  id: string
  status: 'ACTIVA' | 'PROGRAMADA'
  suspensionType: 'TEMPORAL' | 'INDEFINIDA' | null
}

export interface EligibilitySuspension {
  type: 'NINGUNA' | 'TEMPORAL' | 'INDEFINIDA' | 'NO_CONFIRMADA'
  endsAt: string | null
  sanctions: SuspensionReference[]
}

export interface LoanEligibility {
  userId: string
  enabled: boolean
  institutionalBlock?: InstitutionalBlock
  reasons?: string[]
  /** Null when the older response has no projection or the projection cannot be verified. */
  suspension: EligibilitySuspension | null
}

export interface InstitutionalBlock {
  blocked: boolean
  reason: 'MATRICULA' | 'VINCULACION' | 'NO_ACREDITACION' | 'OTRA' | null
  justification: string | null
  actor: { accountId: string; userId: string } | null
  startedAt: string | null
  changedAt: string | null
}

function readInstitutionalBlock(value: unknown): InstitutionalBlock | undefined {
  if (value === undefined) return undefined // respuesta legada
  if (!record(value) || typeof value.blocked !== 'boolean' ||
      !(value.reason === null || ['MATRICULA', 'VINCULACION', 'NO_ACREDITACION', 'OTRA'].includes(String(value.reason))) ||
      !(value.justification === null || typeof value.justification === 'string') ||
      !(value.actor === null || (record(value.actor) && typeof value.actor.accountId === 'string' && typeof value.actor.userId === 'string')) ||
      !(value.startedAt === null || validInstant(value.startedAt)) ||
      !(value.changedAt === null || validInstant(value.changedAt)) ||
      (value.blocked && (!value.reason || !value.justification || !value.actor || !value.startedAt || !value.changedAt)))
    throw new ApiError('Bloqueo institucional no verificable.', 0)
  return value as unknown as InstitutionalBlock
}

function readSuspension(value: unknown): EligibilitySuspension | null {
  if (!record(value) || !Array.isArray(value.sanctions)) return null
  const { type, endsAt } = value
  if (type !== 'NINGUNA' && type !== 'TEMPORAL' && type !== 'INDEFINIDA' && type !== 'NO_CONFIRMADA') return null
  if (endsAt !== null && (type !== 'TEMPORAL' || !validInstant(endsAt) || !endsAt.endsWith('Z'))) return null

  const sanctions: SuspensionReference[] = []
  const ids = new Set<string>()
  for (const row of value.sanctions) {
    if (!record(row)) return null
    const { id, status, suspensionType } = row
    if (typeof id !== 'string' || !uuid(id) || ids.has(id.toLowerCase()) ||
        (status !== 'ACTIVA' && status !== 'PROGRAMADA') ||
        (suspensionType !== null && suspensionType !== 'TEMPORAL' && suspensionType !== 'INDEFINIDA')) return null
    ids.add(id.toLowerCase())
    sanctions.push({ id, status, suspensionType })
  }

  if (type === 'NINGUNA' ? sanctions.length !== 0 : !sanctions.some(row => row.status === 'ACTIVA')) return null
  const hasUnknown = sanctions.some(row => row.suspensionType === null)
  const hasIndefinite = sanctions.some(row => row.suspensionType === 'INDEFINIDA')
  if ((type === 'NO_CONFIRMADA') !== hasUnknown || (!hasUnknown && (type === 'INDEFINIDA') !== hasIndefinite)) return null
  return { type, endsAt, sanctions }
}

export function readLoanEligibility(value: unknown, owner: string): LoanEligibility {
  if (!record(value) || value.userId !== owner || typeof value.enabled !== 'boolean' ||
      ('eligible' in value && value.eligible !== value.enabled) ||
      ('reasons' in value && (!Array.isArray(value.reasons) ||
        !value.reasons.every(reason => typeof reason === 'string' && reason.trim().length > 0)))) {
    throw new ApiError('Respuesta de habilitación no verificable.', 0)
  }
  const reasons = Array.isArray(value.reasons) ? [...new Set<string>(value.reasons)] : undefined
  const institutionalBlock = readInstitutionalBlock(value.institutionalBlock)
  if (institutionalBlock?.blocked && (value.enabled || !reasons?.includes('BLOQUEO_INSTITUCIONAL')))
    throw new ApiError('Bloqueo institucional incompatible con la habilitación.', 0)
  let suspension = readSuspension(value.suspension)
  if ((suspension?.type === 'NINGUNA' && reasons?.includes('SANCION_ACTIVA')) ||
      (suspension && suspension.type !== 'NINGUNA' && value.enabled)) suspension = null
  return { userId: owner, enabled: value.enabled, reasons, suspension, ...(institutionalBlock ? { institutionalBlock } : {}) }
}
