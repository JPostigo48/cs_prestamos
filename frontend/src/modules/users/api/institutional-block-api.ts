import { authenticatedRequest, getSession } from '../../auth/api/auth-api'
import { ApiError } from '../../../shared/api/client'
import { guardedMutation, mutationConfirmation } from '../../../shared/api/mutation-guard'
import { getEligibility } from './student-api'
import type { InstitutionalBlock } from './loan-eligibility'

export async function verifyInstitutionalBlock(userId: string, signal?: AbortSignal) {
  const confirm = mutationConfirmation()
  const eligibility = await getEligibility(userId, signal)
  if (eligibility.institutionalBlock) confirm('block:' + userId)
  return eligibility
}

export async function setInstitutionalBlock(userId: string, blocked: boolean, reason: InstitutionalBlock['reason'], justification: string) {
  if (getSession()?.user.role !== 'ADMINISTRADOR') throw new ApiError('Solo administración puede bloquear.', 403)
  if (!justification.trim() || justification.trim().length > 2000 || (blocked ? !reason : reason !== null))
    throw new ApiError('Motivo y justificación institucional obligatorios.', 400)
  return guardedMutation('block:' + userId, async () => {
    const result = await authenticatedRequest<InstitutionalBlock>('/users/' + encodeURIComponent(userId) + '/institutional-block', {
      method: 'PATCH', body: { blocked, ...(blocked ? { reason } : {}), justification: justification.trim() },
    })
    if (result?.blocked !== blocked || (blocked && (result.reason !== reason || result.justification !== justification.trim())) || !result?.changedAt)
      throw new ApiError('No se confirmó el estado institucional; consulta antes de repetir.', 0)
    // La consulta de elegibilidad es la fuente de verdad para todos los consumidores.
    const eligibility = await getEligibility(userId)
    if (eligibility.institutionalBlock?.blocked !== blocked) throw new ApiError('Resultado incierto; consulta habilitación antes de repetir.', 0)
    return result
  })
}
