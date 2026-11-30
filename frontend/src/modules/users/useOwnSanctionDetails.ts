import { onScopeDispose, ref } from 'vue'
import { ApiError } from '../../shared/api/client'
import { getSession, subscribeSessionChanges, type AuthSession } from '../auth/api/auth-api'
import { getSanction, type SanctionDetail } from '../trust/api/trust-api'

export type LoadOwnSanction = (id: string, signal: AbortSignal) => Promise<SanctionDetail>

const TTL = 60_000
const MAX_SETTLED = 32

/** Shared only by the history and eligibility dialog of this mounted, authenticated page. */
export function useOwnSanctionDetails(session: AuthSession) {
  type Entry = { request: Promise<SanctionDetail>; expiresAt?: number }
  const entries = new Map<string, Entry>()
  const active = ref(true)
  let controller = new AbortController()
  const initialSession = JSON.stringify(session)

  function reset() {
    controller.abort()
    entries.clear()
    controller = new AbortController()
  }
  function invalidateSession() {
    active.value = false
    reset()
  }
  function checkSession(current = getSession()) {
    if (active.value && JSON.stringify(current) !== initialSession) invalidateSession()
    if (!active.value) throw new ApiError('La sesión ya no está disponible.', 401)
  }
  const unsubscribe = subscribeSessionChanges(current => {
    if (JSON.stringify(current) !== initialSession) invalidateSession()
  })
  window.addEventListener('session-expired', invalidateSession)
  onScopeDispose(() => {
    unsubscribe()
    window.removeEventListener('session-expired', invalidateSession)
    invalidateSession()
  })

  function trim() {
    const completed = [...entries].filter(([, entry]) => entry.expiresAt !== undefined)
    for (const [id] of completed.slice(0, Math.max(0, completed.length - MAX_SETTLED))) entries.delete(id)
  }

  const load: LoadOwnSanction = async (id, signal) => {
    signal.throwIfAborted()
    checkSession()
    const validity = controller.signal
    let entry = entries.get(id)
    if (!entry || (entry.expiresAt !== undefined && entry.expiresAt <= Date.now())) {
      const request = getSanction(id, validity).then(detail => {
        validity.throwIfAborted()
        checkSession()
        if (detail.userId !== session.user.id) throw new ApiError('El detalle no corresponde a tu cuenta.', 403)
        if (entries.get(id)?.request === request) {
          entries.get(id)!.expiresAt = Date.now() + TTL
          trim()
        }
        return detail
      }).catch(cause => {
        if (entries.get(id)?.request === request) entries.delete(id)
        throw cause
      })
      entry = { request }
      entries.set(id, entry)
    }
    const detail = await entry.request
    signal.throwIfAborted()
    validity.throwIfAborted()
    checkSession()
    return detail
  }

  // An eligibility-only refresh discards the previous proof without cancelling independent history reads.
  const forget = (ids: string[]) => { for (const id of ids) entries.delete(id) }
  return { active, load, reset, forget }
}
