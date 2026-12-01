import { onScopeDispose, ref, shallowRef, toValue, watch, type WatchSource } from 'vue'
import { ApiError } from '../api/client'

// Solo para evitar ráfagas de lecturas en una vista montada, no es una caché de navegación.
export const RECENT_READ_MS = 5_000

export type RemoteErrorOptions = {
  /** Texto operativo del bloque para el 503 de capacidad; no usar datos del servidor. */
  capabilityMessage?: string
}

export type ReadContext = {
  signal: AbortSignal
  isCurrent: () => boolean
}

export function errorMessage(error: unknown, options: RemoteErrorOptions = {}): string {
  if (error instanceof ApiError && error.status === 503 && error.code === 'SCHEMA_CAPABILITY_UNAVAILABLE')
    return options.capabilityMessage?.trim() || 'No se pudo completar la solicitud. Vuelve a intentarlo más tarde.'
  if (error instanceof ApiError && error.status === 403)
    return 'Acceso denegado. Tu sesión sigue abierta; puedes volver a otra sección desde el menú.'
  if (error instanceof ApiError && (error.status === 0 || error.status >= 500))
    return 'No pudimos comunicarnos con el servicio. Intenta consultar de nuevo. Si estabas enviando una solicitud, verifica su estado antes de repetirla.'
  if (error instanceof Error && /contrato|\bF\d{2}\b|Cannot (GET|POST|PATCH|DELETE)|\/(?:api|reservations|users|terms|resources)\b/i.test(error.message))
    return 'Esta información no está disponible en este momento. Puedes volver a consultarla; si el problema continúa, contacta con el personal.'
  return error instanceof Error ? error.message : 'No se pudo completar la solicitud.'
}

// Cada bloque tiene carga, error y reintento propios. Una respuesta obsoleta no puede publicarse.
export function useRemote<T>(
  load: (signal: AbortSignal) => Promise<T>,
  source: WatchSource = () => true,
  immediate = true,
  errorOptions?: RemoteErrorOptions,
  context?: ReadContext,
) {
  const data = shallowRef<T | null>(null)
  const error = ref('')
  const status = ref<number | null>(null)
  const loading = ref(false)
  let controller: AbortController | undefined
  let generation = 0
  let disposed = false
  let verified: { startedAt: number; source: unknown } | undefined
  function isFresh(maxAgeMs: number, notBefore = -Infinity): boolean {
    if (disposed || (context && !context.isCurrent()) || !verified || loading.value || error.value || !Object.is(verified.source, toValue(source))) return false
    const age = Date.now() - verified.startedAt
    return verified.startedAt >= notBefore && age >= 0 && age < maxAgeMs
  }
  function invalidate() {
    generation++
    controller?.abort()
    verified = undefined
    loading.value = false
    error.value = ''
    status.value = null
    data.value = null
  }
  async function refresh(): Promise<void> {
    if (disposed || (context && !context.isCurrent())) return
    const current = ++generation
    controller?.abort()
    const request = controller = new AbortController()
    verified = undefined
    const snapshot = { startedAt: Date.now(), source: toValue(source) }
    loading.value = true
    error.value = ''
    status.value = null
    data.value = null
    try {
      const result = await load(request.signal)
      if (current === generation && (!context || context.isCurrent())) {
        verified = snapshot
        data.value = result
      }
    } catch (cause) {
      if (current !== generation || request.signal.aborted || (context && !context.isCurrent())) return
      error.value = errorMessage(cause, errorOptions)
      status.value = cause instanceof ApiError ? cause.status : null
    } finally {
      if (current === generation) loading.value = false
    }
  }
  context?.signal.addEventListener('abort', invalidate, { once: true })
  watch(
    source,
    () => {
      void refresh()
    },
    { immediate },
  )
  onScopeDispose(() => {
    context?.signal.removeEventListener('abort', invalidate)
    disposed = true
    generation++
    controller?.abort()
  })
  return { data, error, status, loading, refresh, isFresh }
}
