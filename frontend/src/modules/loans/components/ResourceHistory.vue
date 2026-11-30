<script setup lang="ts">
import { computed, ref } from 'vue'
import { getResourceHistory, type Loan } from '../api/loans-api'
import { useOperationPage } from '../useOperationPage'
import RemoteState from '../../../shared/components/RemoteState.vue'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import { dateTime } from '../../../shared/format'
import { resourceHistoryEntry } from '../operation-presentation'
import ClosureHistoryNotice from './ClosureHistoryNotice.vue'

const props = defineProps<{ resourceId: string }>()
const status = ref<'' | Loan['status']>('')
const unavailable = 'El historial de este recurso no está disponible temporalmente. Vuelve a intentarlo más tarde.'
const { remote, result, pagerModel, changePage } = useOperationPage(
  () => JSON.stringify([props.resourceId, status.value]),
  (page, signal) => getResourceHistory(props.resourceId, { page: String(page), limit: '20', status: status.value }, signal),
  { capabilityMessage: unavailable },
)
const error = computed(() => {
  if (!remote.error.value) return ''
  if (remote.status.value === 401) return 'La sesión terminó. Vuelve a iniciar sesión para consultar el historial.'
  if (remote.status.value === 403) return remote.error.value
  if (remote.error.value === unavailable) return unavailable
  return 'No pudimos consultar el historial de este recurso. Vuelve a intentarlo.'
})
const rows = computed(() => result.value?.items.map(loan => ({ loan, ...resourceHistoryEntry(loan) })) ?? [])
const unavailableClosures = computed(() => rows.value.filter(({ loan }) => loan.closureHistory !== 'AVAILABLE').length)
</script>
<template>
  <section class="panel stack resource-history">
    <h2 ref="operationHeading" tabindex="-1">Historial del recurso</h2>
    <label class="history-filter">Estado
      <select v-model="status">
        <option value="">Todos</option>
        <option value="PLANIFICADO">Planificado</option>
        <option value="ACTIVO">Activo</option>
        <option value="FINALIZADO">Finalizado</option>
        <option value="CERRADO_POR_INCIDENCIA">Pérdida o robo · sin devolución</option>
      </select>
    </label>
    <RemoteState :loading="remote.loading.value" :error="error" @retry="remote.refresh">
      <template v-if="result">
        <p v-if="result.total" class="muted">{{ result.total }} {{ result.total === 1 ? 'préstamo' : 'préstamos' }}</p>
        <p v-if="!rows.length" role="status">{{ result.total ? 'No hay préstamos para mostrar en esta página.' : status ? 'No hay préstamos en este estado.' : 'Este recurso aún no tiene préstamos.' }}</p>
        <template v-else>
          <ul class="history-rows">
            <li v-for="row in rows" :key="row.loan.id">
              <strong>{{ row.status }}</strong>
              <span>{{ row.dateLabel }}: <time :datetime="row.date">{{ dateTime(row.date) }}</time></span>
              <ClosureHistoryNotice v-if="row.loan.closureHistory === 'AVAILABLE'" :loan="row.loan" />
            </li>
          </ul>
          <p v-if="unavailableClosures" class="muted" role="status">Historial de cierre no disponible ({{ unavailableClosures }} {{ unavailableClosures === 1 ? 'préstamo' : 'préstamos' }} de esta página). No se puede confirmar la ausencia de consecuencias ni de recompensa.</p>
        </template>
      </template>
    </RemoteState>
    <div v-if="pagerModel && (pagerModel.page > 1 || pagerModel.next === 'yes')" ref="operationPager">
      <PaginationControls :model="pagerModel" label="Páginas del historial" :busy="remote.loading.value" @page-change="changePage" />
    </div>
  </section>
</template>
<style scoped>
.history-filter { width: fit-content; max-width: 100%; }
.history-filter select { max-width: 100%; }
.history-rows { display: grid; margin: 0; padding: 0; list-style: none; }
.history-rows li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 4px 16px; border-top: 1px solid #e2e8f0; padding: 10px 0; }
.history-rows li > p { grid-column: 1 / -1; margin: 0; color: #475569; }
@media (max-width: 600px) { .history-rows li { grid-template-columns: minmax(0, 1fr); } }
</style>
