<script setup lang="ts">
import { computed, ref } from 'vue'
import { validPeriod } from '../../../shared/api/calendar'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { useRemote } from '../../../shared/composables/useRemote'
import { dateTime } from '../../../shared/format'
import { appealStatus } from '../../trust/appeal-presentation'
import { sanctionReason, sanctionSeverity } from '../../trust/sanction-presentation'
import type { SuspensionReference } from '../api/loan-eligibility'
import type { LoadOwnSanction } from '../useOwnSanctionDetails'

const props = defineProps<{ reference: SuspensionReference; confirmed: boolean; loadDetail: LoadOwnSanction }>()
const emit = defineEmits<{ 'retry-eligibility': [] }>()
const title = ref<HTMLElement>()
const remote = useRemote(signal => props.loadDetail(props.reference.id, signal), () => props.reference.id)
const changed = computed(() => remote.data.value && remote.data.value.status !== props.reference.status)
const detail = computed(() => changed.value ? null : remote.data.value)
const temporal = computed(() => props.confirmed && props.reference.suspensionType === 'TEMPORAL')
const end = computed(() => temporal.value && detail.value?.endsAt && validPeriod(detail.value.startsAt, detail.value.endsAt) ? detail.value.endsAt : null)
const duration = computed(() => {
  if (!temporal.value || !detail.value) return null
  const row = detail.value
  const days = row.current ? row.current.suspensionDays : row.rule?.suspensionDays
  return typeof days === 'number' && days > 0 ? days : null
})
const violation = computed(() => {
  const row = detail.value
  if (!row?.violation || row.violation.userId !== row.userId || row.violation.id !== row.violationId) return null
  return row.violation
})
const failure = computed(() => {
  if (!remote.error.value) return ''
  if (remote.status.value === 401) return 'La sesión ya no está disponible para consultar este detalle.'
  if (remote.status.value === 403) return 'No tienes permiso para consultar este detalle.'
  if (remote.status.value === 404) return 'El detalle de esta sanción ya no está disponible.'
  return 'No se pudo consultar el detalle de esta sanción.'
})
function retryDetail() {
  title.value?.focus()
  void remote.refresh()
}
</script>

<template>
  <div class="contributing-sanction">
    <div class="sanction-title">
      <h4 ref="title" tabindex="-1">{{ detail ? sanctionReason(detail) : confirmed && reference.suspensionType === 'TEMPORAL' ? 'Sanción temporal' : confirmed && reference.suspensionType === 'INDEFINIDA' ? 'Sanción indefinida' : 'Sanción' }}</h4>
      <StatusBadge :tone="reference.status === 'ACTIVA' ? 'danger' : 'warning'">{{ reference.status === 'ACTIVA' ? 'Vigente' : 'Programada' }}</StatusBadge>
    </div>
    <p v-if="remote.loading.value" role="status">Cargando detalle…</p>
    <template v-else-if="failure">
      <p role="alert">{{ failure }}</p>
      <button type="button" class="detail-retry" @click="retryDetail">Reintentar detalle</button>
    </template>
    <template v-else-if="changed">
      <p role="status">El detalle ya no coincide con el estado consultado. Actualiza la habilitación para confirmar qué sanciones siguen aplicando.</p>
      <button type="button" class="detail-retry" @click="emit('retry-eligibility')">Actualizar habilitación</button>
    </template>
    <dl v-else-if="detail">
      <dt v-if="violation">Incumplimiento</dt>
      <dd v-if="violation">
        <template v-if="detail.rule?.title && detail.rule.id === violation.ruleVersionId">{{ detail.rule.title }}<br /></template>
        <time :datetime="violation.occurredAt">{{ dateTime(violation.occurredAt) }}</time>
      </dd>
      <dt v-if="detail.current">Gravedad</dt><dd v-if="detail.current">{{ sanctionSeverity(detail.current.severity) }}</dd>
      <dt>Inicio de la sanción</dt><dd><time :datetime="detail.startsAt">{{ dateTime(detail.startsAt) }}</time></dd>
      <dt v-if="duration !== null">{{ detail.current ? 'Duración registrada' : 'Duración inicial registrada' }}</dt>
      <dd v-if="duration !== null">{{ duration }} {{ duration === 1 ? 'día' : 'días' }}</dd>
      <dt v-if="end">Fin de esta sanción</dt>
      <dd v-if="end"><time :datetime="end">{{ dateTime(end) }}</time></dd>
      <template v-for="appeal in detail.appeals" :key="appeal.id">
        <dt>Recurso (apelación)</dt>
        <dd>{{ appealStatus[appeal.status] }}<br />Presentado el <time :datetime="appeal.submittedAt">{{ dateTime(appeal.submittedAt) }}</time><p v-if="appeal.resolution">{{ appeal.resolution }}</p></dd>
      </template>
    </dl>
  </div>
</template>

<style scoped>
.contributing-sanction { display: grid; gap: 6px; padding-block: 10px; border-top: 1px solid #e2e8f0; }
.sanction-title { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: baseline; justify-content: space-between; }
.sanction-title h4 { margin: 0; font-size: 14px; font-weight: 700; flex: 1 1 190px; }
.contributing-sanction p { margin: 0; }
.contributing-sanction dl { display: grid; grid-template-columns: minmax(8rem, 0.7fr) minmax(0, 1fr); gap: 5px 12px; margin: 0; font-size: 13px; }
.contributing-sanction dt { color: #475569; }
.contributing-sanction dd { margin: 0; }
.detail-retry { justify-self: start; }
@media (max-width: 420px) {
  .contributing-sanction dl { grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); }
}
</style>
