import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { PaginationModel } from '../../shared/components/pagination'
import { useRemote, type ReadContext, type RemoteErrorOptions } from '../../shared/composables/useRemote'
import type { Page } from './api/loan-contracts'

export function useOperationPage<T>(
  scope: () => string,
  load: (page: number, signal: AbortSignal) => Promise<Page<T>>,
  errorOptions?: RemoteErrorOptions,
  context?: ReadContext,
) {
  const page = ref(1)
  const heading = useTemplateRef<HTMLElement>('operationHeading')
  const pager = useTemplateRef<HTMLElement>('operationPager')
  const pagerModel = shallowRef<PaginationModel | null>(null)
  async function setPager(model: PaginationModel | null) {
    const owner = pager.value?.ownerDocument
    const active = owner?.activeElement
    const restoreFocus = active && pager.value?.contains(active)
    pagerModel.value = model
    if (owner && restoreFocus && (!model || (model.page === 1 && model.next === 'no'))) {
      await nextTick()
      if (owner.activeElement === owner.body) heading.value?.focus({ preventScroll: true })
    }
  }
  // Otro recurso o filtro invalida el pie; navegar dentro del mismo no.
  watch(scope, () => { page.value = 1; void setPager(null) }, { flush: 'sync' })
  const remote = useRemote(signal => load(page.value, signal), () => JSON.stringify([scope(), page.value]), true, errorOptions, context)
  const lastPage = (result: Page<T>) => Math.max(1, Math.ceil(result.total / result.limit))
  const result = computed(() => {
    const data = remote.data.value
    return data && page.value <= lastPage(data) && data.page === page.value ? data : null
  })
  watch(remote.data, data => {
    if (data && page.value > lastPage(data)) page.value = lastPage(data)
  })
  watch([result, remote.error], ([data, error]) => {
    if (!data && !error) return // Keep the last confirmed navigation in place during loading.
    void setPager(data ? {
      page: data.page, pageSize: data.limit, total: data.total, itemCount: data.items.length,
      next: data.page < lastPage(data) ? 'yes' : 'no',
    } : null)
  })
  function changePage(value: number) {
    if (result.value && !remote.loading.value && value >= 1 && value <= lastPage(result.value)) page.value = value
  }
  return { remote, result, pagerModel, changePage }
}
