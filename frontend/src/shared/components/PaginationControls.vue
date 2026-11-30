<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import type { PaginationModel } from './pagination'

const props = defineProps<{ model: PaginationModel; label: string; busy?: boolean }>()
const emit = defineEmits<{ 'page-change': [page: number] }>()

const pageCount = computed(() => props.model.total === null ? null : Math.ceil(props.model.total / props.model.pageSize))
const outOfRange = computed(() => pageCount.value !== null && props.model.page > Math.max(1, pageCount.value))
const hasPrevious = computed(() => props.model.page > 1)
const hasNext = computed(() => props.model.next !== 'no' && (pageCount.value === null || props.model.page < pageCount.value))
const nextLabel = computed(() => props.model.next === 'possible' ? 'Consultar página siguiente' : 'Página siguiente')

const nav = ref<HTMLElement | null>(null)
const previous = ref<HTMLButtonElement | null>(null)
const next = ref<HTMLButtonElement | null>(null)
const first = ref<HTMLButtonElement | null>(null)

// Si el control enfocado llega a un límite tras confirmarse la página, no se pierde el foco.
// Si desaparece el pie entero, el encabezado de resultados pertenece al consumidor.
watch([hasPrevious, hasNext, outOfRange], async () => {
  const owner = nav.value?.ownerDocument
  const active = owner?.activeElement
  if (!owner || !active || !nav.value?.contains(active)) return
  if (!(active === previous.value && !hasPrevious.value)
    && !(active === next.value && !hasNext.value)
    && !(active === first.value && !outOfRange.value)) return
  await nextTick()
  if (owner.activeElement !== active && owner.activeElement !== owner.body) return
  const target = hasPrevious.value ? previous.value : hasNext.value ? next.value : null
  target?.focus({ preventScroll: true })
})

function requestPage(page: number, allowed: boolean) {
  if (!props.busy && allowed) emit('page-change', page)
}
</script>

<template>
  <nav
    v-if="hasPrevious || hasNext"
    ref="nav"
    class="pagination-controls"
    :aria-label="label"
    :aria-busy="busy || undefined"
  >
    <div class="page-stepper">
      <button
        ref="previous"
        type="button"
        class="page-button page-arrow"
        aria-label="Página anterior"
        title="Página anterior"
        :disabled="!hasPrevious"
        :aria-disabled="busy && hasPrevious || undefined"
        @click="requestPage(model.page - 1, hasPrevious)"
      ><ChevronLeft :size="18" aria-hidden="true" /></button>
      <span class="page-status" role="status" aria-atomic="true">
        <strong>Página {{ model.page }}</strong><template v-if="outOfRange"> fuera de rango</template><template v-else-if="pageCount !== null"> de {{ pageCount }}</template>
        <span v-if="pageCount === null" class="page-unknown">Total desconocido</span>
      </span>
      <button
        ref="next"
        type="button"
        class="page-button page-arrow"
        :aria-label="nextLabel"
        :title="nextLabel"
        :disabled="!hasNext"
        :aria-disabled="busy && hasNext || undefined"
        @click="requestPage(model.page + 1, hasNext)"
      ><ChevronRight :size="18" aria-hidden="true" /></button>
    </div>
    <button
      v-if="outOfRange"
      ref="first"
      type="button"
      class="page-button"
      :aria-disabled="busy || undefined"
      @click="requestPage(1, outOfRange)"
    >Volver a la primera página</button>
  </nav>
</template>

<style scoped>
.pagination-controls { display: grid; justify-items: center; gap: 8px; padding-block: 8px; }
.page-stepper { display: flex; align-items: center; gap: 8px; max-width: 100%; }
.page-status { min-width: 0; color: #1e293b; text-align: center; font-size: .875rem; line-height: 1.25; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.page-status strong { font-weight: 650; }
.page-unknown { display: block; color: #475569; font-size: .8125rem; }
.pagination-controls .page-button {
  box-sizing: border-box;
  display: inline-grid;
  place-items: center;
  min-width: 44px;
  min-height: 44px;
  padding: 4px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: white;
  color: #1e3a5f;
  font: inherit;
  font-size: .875rem;
  text-align: center;
  cursor: pointer;
}
.pagination-controls .page-arrow { flex: 0 0 44px; padding: 0; }
.pagination-controls .page-button:hover:not(:disabled, [aria-disabled='true']) { background: #f8fafc; border-color: #cbd5e1; }
.pagination-controls .page-button:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
.pagination-controls .page-button:is(:disabled, [aria-disabled='true']) { background: #f8fafc; color: #64748b; opacity: .65; cursor: not-allowed; }
@media (prefers-reduced-motion: reduce) { .pagination-controls .page-button { transition: none; } }
</style>
