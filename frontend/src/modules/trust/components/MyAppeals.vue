<script setup lang="ts">
import { computed, ref } from 'vue'
import { listAppeals } from '../api/trust-api'
import { usePeoplePage } from '../../users/usePeoplePage'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import RemoteState from '../../../shared/components/RemoteState.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { dateTime } from '../../../shared/format'
import { appealStatus, appealTone } from '../appeal-presentation'
const props = defineProps<{ userId: string; revision?: number }>()
const status = ref('')
const remote = usePeoplePage(
  () => ({ userId: props.userId, status: status.value, revision: props.revision }),
  ({ userId, status }, page, limit, signal) => listAppeals({ userId, status, page, limit }, signal),
)
const emptyMessage = computed(() => {
  if (remote.model.value?.total === 0) {
    return status.value ? 'No hay apelaciones con este estado.' : 'No tienes apelaciones registradas.'
  }
  return status.value ? 'No hay apelaciones con este estado en esta página.' : 'No hay apelaciones en esta página.'
})
</script>
<template>
  <section class="panel my-appeals" aria-labelledby="personal-appeals-title">
    <div class="appeals-toolbar">
      <h2 id="personal-appeals-title" :ref="remote.resultsHeading" tabindex="-1">Estado de mis apelaciones<span v-if="remote.model.value && remote.model.value.total !== null"> ({{ remote.model.value.total }})</span></h2>
      <label>Estado<select v-model="status"><option value="">Todos</option><option value="PENDIENTE">Pendiente de revisión</option><option value="ACEPTADA">Aceptada</option><option value="RECHAZADA">Rechazada</option></select></label>
    </div>
    <RemoteState :loading="remote.loading.value" :error="remote.error.value" @retry="remote.refresh">
      <template v-if="remote.data.value">
        <article v-for="appeal in remote.data.value.items" :key="appeal.id" class="personal-appeal">
          <header><time :datetime="appeal.submittedAt">{{ dateTime(appeal.submittedAt) }}</time><StatusBadge :tone="appealTone(appeal.status)">{{ appealStatus[appeal.status] }}</StatusBadge></header>
          <p class="appeal-text">{{ appeal.reason }}</p>
          <p v-if="appeal.resolution" class="appeal-text"><strong>Resolución:</strong> {{ appeal.resolution }}</p>
          <p v-if="appeal.status !== 'PENDIENTE'" class="muted">{{ appeal.resolvedAt ? 'Resuelta el ' + dateTime(appeal.resolvedAt) : 'Sin fecha de resolución registrada' }}</p>
        </article>
        <p v-if="!remote.data.value.items.length" class="muted appeals-empty" role="status">{{ emptyMessage }}</p>
      </template>
    </RemoteState>
    <div :ref="remote.pager"><PaginationControls v-if="remote.model.value" :model="remote.model.value" :busy="remote.loading.value" label="Paginación de mis apelaciones" @page-change="remote.changePage" /></div>
  </section>
</template>
<style scoped>
.appeals-toolbar { display: flex; justify-content: space-between; align-items: end; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 12px; }
.application .appeals-toolbar h2 { margin: 0; }
.appeals-toolbar label { display: grid; gap: 4px; font-size: 13px; color: #475569; }
.personal-appeal { padding: 12px 0; border-top: 1px solid #e2e8f0; display: grid; gap: 6px; }
.personal-appeal header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px 12px; }
.personal-appeal :is(time, .muted) { font-size: 13px; color: #475569; }
.appeal-text { font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
.appeals-empty { font-size: 14px; }
@media (max-width: 600px) {
  .application .my-appeals { padding: 14px; }
}
</style>
