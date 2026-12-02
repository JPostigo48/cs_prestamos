import { onScopeDispose, ref, watch, type WatchSource } from 'vue'

/** El backend admite el instante inicial y el límite exacto; el primer ms posterior vence. */
export function pickupWindow(item: { status: string; requestedAt: string; pickupDeadline: string; institutionalBlocked?: boolean }, now: number) {
  const start = Date.parse(item.requestedAt), end = Date.parse(item.pickupDeadline)
  return item.status === 'CONFIRMADA' && item.institutionalBlocked !== true &&
    Number.isFinite(start) && Number.isFinite(end) && now >= start && now <= end
}

export function usePickupClock(source: WatchSource<readonly { status: string; requestedAt: string; pickupDeadline: string }[] | null>) {
  const now = ref(Date.now())
  let timer: ReturnType<typeof setTimeout> | undefined
  function recalculate() {
    if (timer !== undefined) clearTimeout(timer)
    now.value = Date.now()
    const next = (source instanceof Function ? source() : source.value)?.flatMap(item =>
      item.status === 'CONFIRMADA' ? [Date.parse(item.requestedAt), Date.parse(item.pickupDeadline) + 1] : [],
    ).filter(at => Number.isFinite(at) && at > now.value).sort((a, b) => a - b)[0]
    if (next !== undefined) timer = setTimeout(recalculate, Math.min(next - now.value, 2_147_483_647))
  }
  watch(source, recalculate, { immediate: true })
  function onFocus() { if (!document.hidden) recalculate() }
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onFocus)
  onScopeDispose(() => {
    if (timer !== undefined) clearTimeout(timer)
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('visibilitychange', onFocus)
  })
  return { now, recalculate }
}
