<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronRight, CircleAlert, CircleX, Clock, Settings2, Wrench } from '@lucide/vue'
import { useOperationPage } from '../useOperationPage'
import { getResourceTimeline, timelineTypes, type TimelineEvent, type TimelineType } from '../api/resource-timeline-api'
import { timelineLabels, timelineResult, timelineSections } from '../resource-timeline-presentation'
import RemoteState from '../../../shared/components/RemoteState.vue'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import { dateTime } from '../../../shared/format'
import { useSessionContext } from '../../auth/useSessionContext'
import { isStaff } from '../../auth/access-policy'
import type { Copy } from '../../inventory/api/inventory-api'

const props = withDefaults(defineProps<{ resourceId: string; copies?: Copy[] }>(), { copies: () => [] })
const context = useSessionContext()
const staff = isStaff(context.session?.user.role ?? 'USUARIO')
const visible = computed(() => staff && context.active.value)
const type = ref<'' | TimelineType>('')
const copyId = ref('')
const selected = shallowRef<TimelineEvent>()
const trigger = shallowRef<HTMLElement>()
const sections = computed(() => selected.value ? timelineSections(selected.value) : [])
const scope = () => JSON.stringify([props.resourceId, copyId.value, type.value])
const icons = {
  RESERVA: CalendarDays, ENTREGA: ArrowUpRight, DEVOLUCION: ArrowDownLeft, INCIDENCIA: CircleAlert,
  CANCELACION: CircleX, VENCIMIENTO: Clock, AJUSTE: Settings2, REHABILITACION: Wrench,
}
const unavailable = 'El historial de este recurso no está disponible temporalmente. Vuelve a intentarlo más tarde.'
const { remote, result, pagerModel, changePage } = useOperationPage(
  scope,
  (page, signal) => getResourceTimeline(props.resourceId, { page, copyId: copyId.value, type: type.value || undefined }, signal, context.key),
  { capabilityMessage: unavailable }, { ...context, isCurrent: () => staff && context.isCurrent() },
)
const error = computed(() => {
  if (!remote.error.value) return ''
  if (remote.status.value === 401) return 'La sesión terminó. Vuelve a iniciar sesión para consultar el historial.'
  if (remote.status.value === 403) return 'El historial está restringido al personal autorizado.'
  if (remote.status.value === 503) return unavailable
  return 'No pudimos consultar el historial de este recurso. Vuelve a intentarlo.'
})
function open(row: TimelineEvent, event: MouseEvent) {
  if (!staff || !context.isCurrent()) return
  trigger.value = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined
  selected.value = row
}
function close() {
  selected.value = undefined
  trigger.value = undefined
}
watch([scope, visible], close, { flush: 'sync' })
</script>

<template>
  <section v-if="visible" class="panel stack resource-history" aria-label="Historial del recurso">
    <h2 ref="operationHeading" tabindex="-1">Historial del recurso</h2>
    <div class="history-filters">
      <label>Ejemplar
        <select v-model="copyId">
          <option value="">Todos los ejemplares</option>
          <option v-for="copy in copies" :key="copy.id" :value="copy.id">{{ copy.codigoInventario }}</option>
        </select>
      </label>
      <label>Tipo de evento
        <select v-model="type">
          <option value="">Todos los eventos</option>
          <option v-for="key in timelineTypes" :key="key" :value="key">{{ key === 'INCIDENCIA' ? 'Incidencia o daño' : timelineLabels[key] }}</option>
        </select>
      </label>
    </div>
    <RemoteState :loading="remote.loading.value" :error="error" @retry="remote.refresh">
      <template v-if="result">
        <p v-if="!result.items.length" class="muted" role="status">{{ copyId || type ? 'No hay eventos registrados para estos filtros.' : 'Este recurso aún no tiene eventos registrados.' }}</p>
        <template v-else>
          <p class="muted">{{ result.total }} {{ result.total === 1 ? 'evento' : 'eventos' }}</p>
          <ul class="history-rows">
            <li v-for="row in result.items" :key="row.id">
              <button type="button" class="history-row" aria-haspopup="dialog" @click="open(row, $event)">
                <component :is="icons[row.type]" :size="18" aria-hidden="true" class="event-icon" />
                <span class="event-main">
                  <strong>{{ timelineLabels[row.type] }}</strong>
                  <span>{{ row.copyCode }}</span>
                  <span v-if="row.holder" class="muted">Titular: {{ row.holder }}</span>
                </span>
                <span class="event-meta">
                  <time :datetime="row.at" class="muted">{{ dateTime(row.at) }}</time>
                  <span class="badge">{{ timelineResult(row) }}</span>
                </span>
                <ChevronRight :size="16" aria-hidden="true" class="event-arrow" />
              </button>
            </li>
          </ul>
        </template>
      </template>
    </RemoteState>
    <div v-if="pagerModel && (pagerModel.page > 1 || pagerModel.next === 'yes')" ref="operationPager">
      <PaginationControls :model="pagerModel" label="Páginas del historial" :busy="remote.loading.value" @page-change="changePage" />
    </div>
    <ModalDialog v-if="selected" class="event-detail-dialog" :title="timelineLabels[selected.type]" :subtitle="`Ejemplar ${selected.copyCode}`" :return-focus="trigger" scroll-body @close="close">
      <div class="event-details">
        <section v-for="group in sections" :key="group.title">
          <h3>{{ group.title }}</h3>
          <dl>
            <div v-for="field in group.fields" :key="field.label">
              <dt>{{ field.label }}</dt>
              <dd><time v-if="field.at" :datetime="field.at">{{ field.value }}</time><template v-else>{{ field.value }}</template></dd>
            </div>
          </dl>
        </section>
      </div>
    </ModalDialog>
  </section>
</template>

<style scoped>
.history-filters { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.history-filters label { flex: 0 1 14rem; min-width: 0; }
.history-filters select { width: 100%; }
.history-rows { display: grid; margin: 0; padding: 0; list-style: none; }
.history-rows li { border-top: 1px solid #e2e8f0; }
.history-row { display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(0, auto) auto; gap: 4px 12px; align-items: center; width: 100%; padding: 8px; text-align: left; color: inherit; background: transparent; border-color: transparent; }
.history-row:hover, .history-row:focus-visible { background: #f1f5f9; }
.event-icon, .event-arrow { color: #475569; }
.event-main, .event-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; min-width: 0; overflow-wrap: anywhere; }
.event-meta { justify-content: flex-end; }
.event-meta .badge { white-space: normal; }
.event-detail-dialog[open] {
  --event-dialog-gutter: 16px;
  position: fixed;
  inset: 0;
  margin: auto;
  max-width: min(560px, calc(100% - 2 * var(--event-dialog-gutter)));
  max-height: calc(100dvh - 2 * var(--event-dialog-gutter));
}
.event-detail-dialog :deep(.modal-body) { overscroll-behavior: contain; }
.event-details { display: grid; gap: 14px; font-size: 14px; line-height: 1.45; }
.event-details section + section { border-top: 1px solid #e2e8f0; padding-top: 14px; }
.event-details h3 { margin: 0 0 6px; font-size: 13px; font-weight: 700; }
.event-details dl { display: grid; gap: 6px; margin: 0; }
.event-details dl > div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr); gap: 4px 12px; }
.event-details dt { color: #475569; }
.event-details dd { margin: 0; overflow-wrap: anywhere; }
@media (max-width: 600px) {
  .history-filters label { flex: 1 1 10rem; }
  .history-row { grid-template-columns: auto minmax(0, 1fr) auto; }
  .event-meta { grid-column: 2; justify-content: flex-start; }
  .event-arrow { grid-column: 3; grid-row: 1 / span 2; }
  .event-detail-dialog.scroll-body[open] { --event-dialog-gutter: 12px; --modal-inset: 16px; }
}
@media (max-width: 440px) {
  .event-details dl > div { grid-template-columns: minmax(0, 1fr); row-gap: 2px; }
}
</style>
