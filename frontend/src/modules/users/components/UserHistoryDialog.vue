<script setup lang="ts">
import { ref, watch } from 'vue'
import { peopleError } from '../people-presentation'
import { getHistory, getSanctions, type Loan } from '../api/student-api'
import { useRemote } from '../../../shared/composables/useRemote'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import RemoteState from '../../../shared/components/RemoteState.vue'
import SanctionDetails from '../../trust/components/SanctionDetails.vue'
import { sanctionStatus } from '../../trust/sanction-presentation'
import { dateTime } from '../../../shared/format'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { useCopyDetails } from '../../inventory/useCopyDetails'
const props = defineProps<{ userId: string; name: string }>()
defineEmits<{ close: [] }>()
const loans = useRemote((signal) => getHistory(props.userId, signal), () => props.userId)
const sanctions = useRemote((signal) => getSanctions(props.userId, signal), () => props.userId)
const openedSanctions = ref(new Set<string>())
watch(sanctions.data, () => openedSanctions.value.clear(), { flush: 'sync' })
const loanStatus: Record<Loan['status'], string> = {
  PLANIFICADO: 'Planificado', ACTIVO: 'Activo', FINALIZADO: 'Finalizado', CERRADO_POR_INCIDENCIA: 'Cerrado por incidencia',
}
function openSanction(event: Event, id: string) {
  if ((event.currentTarget as HTMLDetailsElement).open) openedSanctions.value.add(id)
}
const copyDetails = useCopyDetails(() => loans.data.value ?? [])
</script>
<template>
  <ModalDialog title="Historial de Usuario" :subtitle="name" @close="$emit('close')"
    ><div class="user-history">
    <section class="stack history-section">
      <h3>Préstamos registrados</h3>
      <RemoteState :loading="loans.loading.value" :error="peopleError(loans.error.value)" @retry="loans.refresh"
        ><article v-for="loan in loans.data.value" :key="loan.id" class="history-entry" :class="{ overdue: loan.status === 'ACTIVO' && Date.parse(loan.endsAt) < Date.now() }">
          <div class="entry-heading"><h4>{{ copyDetails[loan.copyId]?.recurso?.nombre || 'Ejemplar sin identificar' }}</h4><StatusBadge :tone="loan.status === 'ACTIVO' && Date.parse(loan.endsAt) < Date.now() ? 'danger' : loan.return ? 'neutral' : 'info'">{{ loanStatus[loan.status] || 'Estado no disponible' }}</StatusBadge></div>
          <p v-if="copyDetails[loan.copyId]" class="muted">{{ copyDetails[loan.copyId]?.codigoInventario }}</p>
          <p>{{ dateTime(loan.startsAt) }} → {{ dateTime(loan.endsAt) }}</p>
          <p v-if="loan.return">Devuelto {{ dateTime(loan.return.returnedAt) }}</p>
        </article>
        <p v-if="loans.data.value?.length === 0">Sin préstamos registrados.</p></RemoteState
      >
    </section>
    <section class="stack history-section">
      <h3>Sanciones recibidas</h3>
      <RemoteState
        :loading="sanctions.loading.value"
        :error="peopleError(sanctions.error.value)"
        @retry="sanctions.refresh"
        ><article v-for="sanction in sanctions.data.value" :key="sanction.id" class="history-entry sanction-entry">
          <StatusBadge :tone="sanction.status === 'ACTIVA' ? 'danger' : sanction.status === 'PROGRAMADA' ? 'warning' : 'neutral'">{{ sanctionStatus[sanction.status] || 'Estado no disponible' }}</StatusBadge>
          <p>
            {{ dateTime(sanction.startsAt) }} →
            {{ sanction.endsAt ? dateTime(sanction.endsAt) : 'Sin fecha de fin registrada' }}
          </p>
          <p>Confianza: {{ sanction.previousTrust }} % → {{ sanction.resultingTrust }} %</p>
          <details class="history-detail" @toggle="openSanction($event, sanction.id)"><summary>Ver detalle de la sanción</summary><SanctionDetails v-if="openedSanctions.has(sanction.id)" :sanction-id="sanction.id" /></details>
        </article>
        <p v-if="sanctions.data.value?.length === 0">Sin sanciones registradas.</p></RemoteState
      >
    </section>
    <button type="button" @click="$emit('close')">Cerrar historial</button>
    </div>
  </ModalDialog>
</template>
<style scoped>
.history-section { margin: 0 0 16px; }
.history-section h3 { font-size: 15px; color: #1e293b; font-weight: 700; }
.history-entry { border-left: 4px solid #60a5fa; padding: 12px; border-radius: 0 8px 8px 0; background: #f8fafc; }
.history-entry.overdue { border-color: #ef4444; }
.history-entry.sanction-entry { border-color: #cbd5e1; }
.entry-heading { display: flex; align-items: start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.entry-heading h4 { font-size: 14px; font-weight: 700; }
.history-entry p { margin-top: 6px; font-size: 13px; }
.user-history > button { width: 100%; background: #f1f5f9; font-weight: 700; }
.history-detail { margin-top: 8px; }
.history-detail > summary { color: #1e3a5f; cursor: pointer; font-size: 14px; font-weight: 600; }
</style>
