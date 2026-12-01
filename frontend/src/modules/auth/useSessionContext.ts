import { onScopeDispose, ref } from 'vue'
import { getSession, subscribeSessionChanges, type AuthSession } from './api/auth-api'

// Una vista pertenece a la sesión que la montó. Nunca se reactiva con otra cuenta.
export function useSessionContext() {
  const session = getSession()
  const key = JSON.stringify(session)
  const active = ref(!!session)
  const controller = new AbortController()
  function invalidate() {
    active.value = false
    controller.abort()
  }
  function check(current: AuthSession | null) {
    if (active.value && JSON.stringify(current) !== key) invalidate()
  }
  // Una respuesta o un intento de lectura puede adelantarse al evento storage.
  function isCurrent() {
    if (active.value) check(getSession())
    return active.value
  }
  const unsubscribe = subscribeSessionChanges(check, true)
  window.addEventListener('session-expired', invalidate)
  onScopeDispose(() => {
    unsubscribe()
    window.removeEventListener('session-expired', invalidate)
    invalidate()
  })
  if (!session) invalidate()
  return { session, key, active, signal: controller.signal, isCurrent }
}
