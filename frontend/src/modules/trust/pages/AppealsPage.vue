<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getSanction, listAppeals, resolveAppeal, type Appeal, type SanctionDetail } from '../api/trust-api'
import { errorMessage, useRemote } from '../../../shared/composables/useRemote'
import RemoteState from '../../../shared/components/RemoteState.vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import { dateTime } from '../../../shared/format'
import { ApiError } from '../../../shared/api/client'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import SanctionDetails from '../components/SanctionDetails.vue'
import { getSession } from '../../auth/api/auth-api'
import { useUserDetails } from '../../users/useUserDetails'
import { Check, X } from '@lucide/vue'
import { pendingMutation } from '../../../shared/api/mutation-guard'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import { usePeoplePage } from '../../users/usePeoplePage'
import { peopleError } from '../../users/people-presentation'
import { appealStatus, appealTone } from '../appeal-presentation'
const filter = ref('PENDIENTE')
const canResolve = getSession()?.user.role === 'ADMINISTRADOR'
const remote = usePeoplePage(
  () => ({ status: filter.value }),
  (filters, page, limit, signal) => listAppeals({ ...filters, page, limit }, signal),
)
const opened = ref(new Set<string>())
const sanctionQueries = new Map<string, Promise<SanctionDetail>>()
watch(remote.data, () => {
  opened.value.clear()
  sanctionQueries.clear()
}, { flush: 'sync' })
function openSanction(event: Event, appealId: string) {
  if ((event.currentTarget as HTMLDetailsElement).open) opened.value.add(appealId)
}
function loadSanction(id: string, signal: AbortSignal) {
  const existing = sanctionQueries.get(id)
  if (existing) return existing
  const request = getSanction(id, signal).catch(cause => {
    if (sanctionQueries.get(id) === request) sanctionQueries.delete(id)
    throw cause
  })
  sanctionQueries.set(id, request)
  return request
}
const items = computed(() =>
  [...(remote.data.value?.items ?? [])].sort(
    (a, b) =>
      Number(b.status === 'PENDIENTE') - Number(a.status === 'PENDIENTE') ||
      a.submittedAt.localeCompare(b.submittedAt),
  ),
)
const users = useUserDetails(() => items.value)
function holder(id: string) {
  const profile = users.value[id]
  return profile?.id === id ? profile : undefined
}
const selected = ref<Appeal | null>(null),
  outcome = ref<'ACEPTADA' | 'RECHAZADA'>('ACEPTADA'),
  resolution = ref(''),
  sending = ref(false),
  error = ref(''),
  notice = ref(''),
  uncertain = ref(false)
const needsVerification = (id: string) => pendingMutation('resolve:' + id)
const verification = useRemote(async signal => {
  const item = selected.value
  if (!item) return null
  const result = await listAppeals({ userId: item.userId, sanctionId: item.sanctionId ?? undefined }, signal)
  return result.items.find(appeal => appeal.id === item.id && appeal.status !== 'PENDIENTE') ?? null
}, () => true, false)
async function verifyResolution() {
  const item = selected.value
  if (!canResolve || !item || !uncertain.value || sending.value || verification.loading.value) return
  error.value = ''
  await verification.refresh()
  if (selected.value !== item) return
  const result = verification.data.value
  if (result) {
    notice.value = 'Resolución verificada: ' + appealStatus[result.status]
    selected.value = null
    await remote.refresh()
  } else {
    error.value = peopleError(verification.error.value) || 'La consulta no confirmó una resolución. No vuelvas a enviarla.'
  }
}
function select(appeal: Appeal, status: 'ACEPTADA' | 'RECHAZADA') {
  if (!canResolve || appeal.status !== 'PENDIENTE') return
  selected.value = appeal
  outcome.value = status
  resolution.value = ''
  error.value = ''
  uncertain.value = needsVerification(appeal.id)
}
async function confirm() {
  if (!canResolve || !selected.value || sending.value || uncertain.value || needsVerification(selected.value.id) || !resolution.value.trim()) return
  sending.value = true
  error.value = ''
  try {
    const result = await resolveAppeal(selected.value.id, outcome.value, resolution.value)
    notice.value = 'Resolución confirmada: ' + appealStatus[result.status]
    selected.value = null
    await remote.refresh()
  } catch (cause) {
    error.value = peopleError(errorMessage(cause))
    uncertain.value = cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)
  } finally {
    sending.value = false
  }
}
</script>
<template>
  <section class="appeals-page">
  <div class="panel row appeals-filters" role="group" aria-label="Filtros de apelaciones">
    <label
      >Estado<select v-model="filter">
        <option value="PENDIENTE">Pendientes</option>
        <option value="ACEPTADA">Aceptadas</option>
        <option value="RECHAZADA">Rechazadas</option>
        <option value="">Todos</option>
      </select></label
    >
  </div>
  <p v-if="notice" role="status" class="notice">{{ notice }}</p>
  <h2 :ref="remote.resultsHeading" class="appeals-results" tabindex="-1">Apelaciones<span v-if="remote.model.value && remote.model.value.total !== null"> ({{ remote.model.value.total }})</span></h2>
  <RemoteState :loading="remote.loading.value" :error="remote.error.value" @retry="remote.refresh"
    ><div class="appeals-list">
      <article v-for="appeal in items" :key="appeal.id" class="panel appeal-card" :class="{ resolved: appeal.status !== 'PENDIENTE' }">
        <div class="appeal-card-heading">
          <div><h3>{{ holder(appeal.userId)?.name || 'Titular no disponible' }}</h3><p v-if="holder(appeal.userId)?.institutionalId" class="muted">{{ holder(appeal.userId)?.institutionalId }}</p></div>
          <StatusBadge :tone="appealTone(appeal.status)">{{ appeal.status === 'PENDIENTE' ? 'Pendiente' : appealStatus[appeal.status] }}</StatusBadge>
        </div>
        <p class="appeal-metadata">Presentada el <time :datetime="appeal.submittedAt">{{ dateTime(appeal.submittedAt) }}</time><span v-if="!appeal.sanctionId"> · Sin sanción vinculada</span></p>
        <div class="appeal-argument"><h4>Argumento del apelante</h4><p>{{ appeal.reason }}</p></div>
        <details v-if="appeal.sanctionId" class="sanction-query" @toggle="openSanction($event, appeal.id)">
          <summary>Consultar sanción original</summary>
          <SanctionDetails v-if="opened.has(appeal.id)" :sanction-id="appeal.sanctionId" :load-detail="loadSanction" />
        </details>
        <div v-if="appeal.resolution || appeal.resolvedAt" class="appeal-resolution">
          <h4>Resolución</h4><p v-if="appeal.resolution">{{ appeal.resolution }}</p>
          <time v-if="appeal.resolvedAt" :datetime="appeal.resolvedAt">{{ dateTime(appeal.resolvedAt) }}</time>
        </div>
        <div v-if="canResolve && appeal.status === 'PENDIENTE'" class="appeal-actions">
          <button v-if="needsVerification(appeal.id)" type="button" @click="select(appeal, 'RECHAZADA')">Ver resultado incierto</button>
          <template v-else>
          <button class="reject-action" @click="select(appeal, 'RECHAZADA')"><X :size="16" aria-hidden="true" /> Rechazar</button>
          <button class="primary" @click="select(appeal, 'ACEPTADA')"><Check :size="16" aria-hidden="true" /> Aprobar apelación</button>
          </template>
        </div>
      </article>
    </div>
    <p v-if="remote.data.value && !items.length" class="panel" role="status">
      No hay apelaciones en esta página con ese estado.
    </p></RemoteState
  >
  <div :ref="remote.pager"><PaginationControls v-if="remote.model.value" :model="remote.model.value" :busy="remote.loading.value" label="Paginación de apelaciones recibidas" @page-change="remote.changePage" /></div>
  <ModalDialog
    v-if="selected"
    :title="uncertain ? 'Verificar resolución' : outcome === 'ACEPTADA' ? 'Aprobar apelación' : 'Rechazar apelación'"
    :subtitle="holder(selected.userId)?.name || 'Titular no disponible'"
    :busy="sending || verification.loading.value"
    @close="selected = null"
    ><form class="stack resolution-form" @submit.prevent="confirm">
      <p class="appeal-metadata">Presentada el {{ dateTime(selected.submittedAt) }}</p>
      <div class="appeal-argument"><h3>Argumento del apelante</h3><p>{{ selected.reason }}</p></div>
      <p v-if="!uncertain" class="resolution-effect">{{ outcome === 'ACEPTADA' ? 'La aceptación absuelve únicamente la sanción vinculada.' : 'La sanción vinculada se mantiene al rechazar la apelación.' }}</p>
      <label
        >Fundamento obligatorio<textarea
          v-model="resolution"
          required
          maxlength="2000"
          rows="5"
          :disabled="sending || uncertain"
        />
      </label>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <p v-if="uncertain" role="status">
        {{ verification.loading.value ? 'Verificando la resolución…' : 'No se confirmó la resolución. Puedes consultar el estado sin repetirla.' }}
      </p>
      <div class="row">
        <button type="button" :disabled="sending || verification.loading.value" @click="selected = null">Cerrar</button>
        <button v-if="uncertain" type="button" class="primary" :disabled="verification.loading.value" @click="verifyResolution">Consultar estado de la apelación</button>
        <button v-else :class="outcome === 'ACEPTADA' ? 'primary' : 'reject-action'" :disabled="sending || !resolution.trim()">
          Confirmar resolución
        </button>
      </div>
    </form></ModalDialog
  >
  </section>
</template>
<style scoped>
.application .appeals-results { margin: 0 0 8px; }
.appeals-filters { padding: 12px 16px; }
.appeals-filters label { display: grid; gap: 4px; font-size: 13px; font-weight: 600; color: #475569; }
.appeals-list { display: grid; gap: 12px; }
.application .appeal-card { padding: 14px 16px; margin: 0; border-radius: 12px; overflow-wrap: anywhere; }
.appeal-card-heading { display: flex; align-items: start; justify-content: space-between; gap: 8px 16px; }
.appeal-card-heading h3 { margin: 0 0 2px; font-size: 16px; font-weight: 700; }
.appeal-card-heading > div { min-width: 0; }
.appeal-card-heading > .status-badge { flex-shrink: 0; }
.appeal-card-heading p, .appeal-metadata, .appeal-resolution time { font-size: 13px; color: #475569; }
.appeal-card .appeal-metadata { margin: 6px 0 10px; }
.appeal-argument { border-left: 2px solid #cbd5e1; padding: 2px 0 2px 10px; }
.appeal-argument :is(h3, h4), .appeal-resolution h4 { font-size: 14px; font-weight: 700; color: #1e293b; }
.appeal-argument p, .appeal-resolution p { margin-top: 4px; font-size: 14px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.appeal-resolution { margin-top: 12px; }
.sanction-query { margin-top: 10px; font-size: 14px; }
.sanction-query > summary { cursor: pointer; color: #1e3a5f; font-weight: 600; width: fit-content; }
.sanction-query[open] > summary { margin-bottom: 8px; }
.appeal-actions { display: flex; flex-wrap: wrap; justify-content: end; gap: 8px; border-top: 1px solid #e2e8f0; margin-top: 12px; padding-top: 8px; }
.appeal-actions button { display: inline-flex; justify-content: center; align-items: center; gap: 6px; min-height: 40px; font-size: 13px; font-weight: 700; padding: 8px 12px; }
.appeals-page .reject-action { color: #991b1b; border-color: #fecaca; background: #fff; }
.resolution-form .reject-action { background: #b91c1c; border-color: #b91c1c; color: white; }
.resolution-form label { font-size: 14px; font-weight: 700; color: #475569; }
.resolution-form textarea { display: block; width: 100%; margin-top: 6px; }
.resolution-form .row { justify-content: end; border-top: 1px solid #e2e8f0; padding-top: 12px; }
.resolution-effect { font-size: 14px; color: #475569; }
@media (max-width: 600px) { .appeal-actions button { flex: 1; } }
</style>
