<script setup lang="ts">
import { computed } from 'vue'
import { getCopyHistory } from '../api/loans-api'
import { useOperationPage } from '../useOperationPage'
import { useSessionContext } from '../../auth/useSessionContext'
import RemoteState from '../../../shared/components/RemoteState.vue'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import { dateTime } from '../../../shared/format'

const props = defineProps<{ resourceId: string; copyId: string }>()
const context = useSessionContext()
const { remote, result, pagerModel, changePage } = useOperationPage(
  () => JSON.stringify([props.resourceId, props.copyId]),
  (page, signal) => getCopyHistory(props.resourceId, { page: String(page), limit: '20', copyId: props.copyId }, signal, context.key),
  { capabilityMessage: 'No se puede consultar la auditoría en este momento.' }, context,
)
const error = computed(() => remote.status.value === 401 ? 'La sesión terminó. Vuelve a iniciar sesión.' :
  remote.error.value ? 'No se pudo consultar la auditoría. Vuelve a intentarlo.' : '')
</script>
<template>
  <section class="audit-history" aria-label="Cambios auditados de ejemplares">
    <h3 ref="operationHeading" tabindex="-1">Transiciones auditadas de ejemplares</h3>
    <RemoteState :loading="remote.loading.value" :error="error" @retry="remote.refresh">
      <template v-if="result">
        <p v-if="!result.items.length" class="muted">No hay cambios de condición o estado registrados en auditoría para estos ejemplares.</p>
        <ul v-else class="audit-rows">
          <li v-for="event in result.items" :key="event.id + event.copyId">
            <strong>{{ event.copyCode || 'Código no disponible' }} · <span class="badge">{{ event.action.replace('INVENTARIO_', '').replaceAll('_', ' ').toLowerCase() }}</span></strong>
            <time :datetime="event.at">{{ dateTime(event.at) }}</time>
            <span>Estado: {{ event.before.status || 'sin registro' }} → {{ event.after.status || 'sin registro' }}</span>
            <span>Condición: {{ event.before.condition || 'sin registro' }} → {{ event.after.condition || 'sin registro' }}</span>
            <span>Actor: {{ event.actorName || 'No disponible' }}</span>
            <span v-if="event.observation">Observación: {{ event.observation }}</span>
          </li>
        </ul>
      </template>
    </RemoteState>
    <div v-if="pagerModel && (pagerModel.page > 1 || pagerModel.next === 'yes')" ref="operationPager">
      <PaginationControls :model="pagerModel" label="Páginas de cambios auditados" :busy="remote.loading.value" @page-change="changePage" />
    </div>
  </section>
</template>
<style scoped>
.audit-history { border-top: 1px solid #e2e8f0; padding-top: 12px; }
.audit-rows { display: grid; padding: 0; list-style: none; }
.audit-rows li { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; padding: 10px 0; border-top: 1px solid #e2e8f0; overflow-wrap: anywhere; }
@media (max-width: 600px) { .audit-rows li { grid-template-columns: minmax(0, 1fr); } }
</style>
