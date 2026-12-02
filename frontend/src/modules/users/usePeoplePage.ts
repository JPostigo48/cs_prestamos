import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import type { PaginationModel } from '../../shared/components/pagination'
import { useRemote } from '../../shared/composables/useRemote'
import { peopleError } from './people-presentation'

type Envelope<T> = { items: T[]; total: number; page: number; limit: number }
const pageSize = 20

/** Listados de personas y confianza: la intención de navegar no confirma la página. */
export function usePeoplePage<F extends object, T>(
  filters: () => F,
  load: (filters: F, page: number, limit: number, signal: AbortSignal) => Promise<Envelope<T>>,
  pending = () => false,
) {
  const page = ref(1)
  const confirmed = shallowRef<PaginationModel | null>(null)
  const resultsHeading = ref<HTMLElement | null>(null)
  const pager = ref<HTMLElement | null>(null)
  const filterKey = computed(() => JSON.stringify(filters()))
  // Un borrador pendiente invalida la lectura anterior sin enviar otra hasta aplicarse.
  const key = computed(() => pending() ? null : `${page.value}:${filterKey.value}`)

  watch(filterKey, () => { page.value = 1; confirmed.value = null }, { flush: 'sync' })
  const remote = useRemote(async signal => {
    if (pending()) return null
    const requestedPage = page.value
    const result = await load(filters(), requestedPage, pageSize, signal)
    if (!Array.isArray(result?.items)) throw new Error('No se pudo leer el listado. Vuelve a intentarlo.')
    const actualPage = Number.isSafeInteger(result.page) && result.page > 0 ? result.page : requestedPage
    const limit = Number.isSafeInteger(result.limit) && result.limit >= result.items.length && result.limit > 0 ? result.limit : pageSize
    const total = Number.isSafeInteger(result.total) && result.total >= result.items.length ? result.total : null
    const model: PaginationModel = {
      page: actualPage,
      pageSize: limit,
      itemCount: result.items.length,
      total,
      next: total !== null && actualPage < Math.ceil(total / limit) ? 'yes' : 'no',
    }
    return { ...result, model }
  }, key)
  watch(remote.data, result => {
    if (result) confirmed.value = result.model
  }, { flush: 'sync' })

  const model = computed(() => pending() || remote.error.value ? null : confirmed.value)
  const pagerVisible = computed(() => !!model.value && (model.value.page > 1 || model.value.next !== 'no'))
  watch(pagerVisible, async visible => {
    const doc = pager.value?.ownerDocument
    const active = doc?.activeElement
    if (visible || !doc || !active || !pager.value?.contains(active)) return
    await nextTick()
    if (!pagerVisible.value && (doc.activeElement === doc.body || doc.activeElement === active)) {
      resultsHeading.value?.focus({ preventScroll: true })
    }
  }, { flush: 'sync' })

  function changePage(next: number) {
    if (remote.loading.value || !model.value || next === model.value.page) return
    if (next === page.value) void remote.refresh() // El servidor pudo confirmar otra página.
    else page.value = next
  }

  return { ...remote, error: computed(() => peopleError(remote.error.value)), model, changePage, resultsHeading, pager }
}

export function useDebouncedText(source: () => string, commitOn = () => '', minLength = 0) {
  const normalized = () => {
    const value = source().trim()
    return value.length >= minLength ? value : ''
  }
  const text = ref(normalized())
  const composing = ref(false)
  const finishComposition = () => { composing.value = false }
  watch([normalized, commitOn, composing], ([value, selection, isComposing], [, previousSelection], onCleanup) => {
    // v-model ignora la entrada parcial, pero no cancela un temporizador anterior.
    if (isComposing || value === text.value) return
    // El selector confirma el borrador; una búsqueda por debajo del umbral se retira sin esperar.
    if (selection !== previousSelection || (minLength > 0 && !value)) {
      text.value = value
      return
    }
    const timer = setTimeout(() => { text.value = value }, 300)
    onCleanup(() => clearTimeout(timer))
  }, { flush: 'sync' })
  return {
    text,
    pending: computed(() => normalized() !== text.value),
    composition: {
      compositionstart: () => { composing.value = true },
      compositionend: finishComposition,
      change: finishComposition, // Mismo respaldo que v-model si no llega compositionend.
    },
  }
}
