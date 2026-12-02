<script setup lang="ts">
import { computed, ref } from 'vue'
import { getResourceHistory, type Loan } from '../api/loans-api'
import { useOperationPage } from '../useOperationPage'
import RemoteState from '../../../shared/components/RemoteState.vue'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import { dateTime } from '../../../shared/format'
import { resourceHistoryEntry } from '../operation-presentation'
import ClosureHistoryNotice from './ClosureHistoryNotice.vue'
import { useSessionContext } from '../../auth/useSessionContext'
import type { Copy } from '../../inventory/api/inventory-api'
import CopyAuditHistory from './CopyAuditHistory.vue'

const props = withDefaults(defineProps<{ resourceId: string; copies?: Copy[] }>(), { copies: () => [] })
const context = useSessionContext()
const status = ref<'' | Loan['status']>('')
const copyId = ref('')
const showAudit = ref(false)
const unavailable = 'El historial de este recurso no está disponible temporalmente. Vuelve a intentarlo más tarde.'
const { remote, result, pagerModel, changePage } = useOperationPage(
  () => JSON.stringify([props.resourceId, status.value, copyId.value]),
  (page, signal) => getResourceHistory(props.resourceId, { page: String(page), limit: '20', status: status.value, copyId: copyId.value }, signal, context.key),
  { capabilityMessage: unavailable }, context,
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
    <label class="history-filter">Ejemplar
      <select v-model="copyId"><option value="">Todos</option><option v-for="copy in copies" :key="copy.id" :value="copy.id">{{ copy.codigoInventario }}</option></select>
    </label>
    <RemoteState :loading="remote.loading.value" :error="error" @retry="remote.refresh">
      <template v-if="result">
        <p v-if="result.total" class="muted">{{ result.total }} {{ result.total === 1 ? 'préstamo' : 'préstamos' }}</p>
        <p v-if="!rows.length" role="status">{{ result.total ? 'No hay préstamos para mostrar en esta página.' : status ? 'No hay préstamos en este estado.' : 'Este recurso aún no tiene préstamos.' }}</p>
        <template v-else>
          <ul class="history-rows">
            <li v-for="row in rows" :key="row.loan.id">
              <strong><span class="badge">{{ row.status }}</span> · {{ row.loan.staffHistory?.copyCode || 'Código no registrado' }}</strong>
              <span>Titular: {{ row.loan.staffHistory?.holderName || 'No disponible' }}<template v-if="row.loan.staffHistory?.holderCui"> · CUI {{ row.loan.staffHistory.holderCui }}</template></span>
              <span>{{ row.dateLabel }}: <time :datetime="row.date">{{ dateTime(row.date) }}</time></span>
              <span>Entrega: <time :datetime="row.loan.startsAt">{{ dateTime(row.loan.startsAt) }}</time> · Fin previsto: <time :datetime="row.loan.endsAt">{{ dateTime(row.loan.endsAt) }}</time></span>
              <span v-if="row.loan.return">Devolución: <time :datetime="row.loan.return.returnedAt">{{ dateTime(row.loan.return.returnedAt) }}</time><template v-if="row.loan.return.observation"> · {{ row.loan.return.observation }}</template></span>
              <span v-if="row.loan.closure">Cierre: {{ row.loan.closure.reason }} · <time :datetime="row.loan.closure.effectiveAt">{{ dateTime(row.loan.closure.effectiveAt) }}</time> · Actor: {{ row.loan.staffHistory?.actorName || 'No disponible' }}<template v-if="row.loan.closure.inspection"> · Condición al cierre: {{ row.loan.closure.inspection.condition }}<template v-if="row.loan.closure.inspection.description"> · {{ row.loan.closure.inspection.description }}</template></template></span>
              <span v-else-if="row.loan.status === 'FINALIZADO' || row.loan.status === 'CERRADO_POR_INCIDENCIA'">Detalle de cierre no registrado o no disponible; no se puede atribuir condición ni reparación.</span>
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
    <button type="button" :aria-expanded="showAudit" @click="showAudit = !showAudit">{{ showAudit ? 'Ocultar cambios auditados' : 'Ver cambios auditados de ejemplares' }}</button>
    <CopyAuditHistory v-if="showAudit" :resource-id="resourceId" :copy-id="copyId" />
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
