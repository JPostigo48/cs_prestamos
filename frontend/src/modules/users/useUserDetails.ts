import { onScopeDispose, ref, watch, type WatchSource } from 'vue'
import type { ReadContext } from '../../shared/composables/useRemote'
import { getUser, type UserProfile } from './api/student-api'

// Las vistas de personal resuelven los titulares sin duplicar consultas entre filas.
export function useUserDetails(source: WatchSource<readonly { userId: string }[] | null>, context?: ReadContext) {
  const users = ref<Record<string, UserProfile>>({})
  const pending = new Set<string>()
  const controller = new AbortController()
  function invalidate() {
    controller.abort()
    pending.clear()
    users.value = {}
  }
  context?.signal.addEventListener('abort', invalidate, { once: true })
  watch(source, list => {
    if (context && !context.isCurrent()) return
    for (const id of new Set(list?.map(item => item.userId))) {
      if (users.value[id] || pending.has(id)) continue
      if (context && !context.isCurrent()) break
      pending.add(id)
      void getUser(id, controller.signal)
        .then(user => { if (!controller.signal.aborted && (!context || context.isCurrent())) users.value[id] = user })
        .catch(() => { /* Se conserva el identificador del titular, sin datos inferidos. */ })
        .finally(() => pending.delete(id))
    }
  }, { immediate: true })
  onScopeDispose(() => {
    context?.signal.removeEventListener('abort', invalidate)
    controller.abort()
  })
  return users
}
