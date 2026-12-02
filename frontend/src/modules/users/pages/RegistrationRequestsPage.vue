<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from 'vue'
import {
  listRegistrationRequests,
  approveRequest,
  rejectRequest,
  type RegistrationRequest,
} from '../api/users-admin-api'
import { errorMessage, useRemote } from '../../../shared/composables/useRemote'
import RemoteState from '../../../shared/components/RemoteState.vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { ClipboardList, Check, X } from '@lucide/vue'
import { ApiError } from '../../../shared/api/client'
import { registrationApprovalBlockers } from '../registration-review'
import { useDebouncedText, usePeoplePage } from '../usePeoplePage'
import { peopleError } from '../people-presentation'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import { dateTime } from '../../../shared/format'
import { useSessionContext } from '../../auth/useSessionContext'
const RegistrationEvidenceDialog = defineAsyncComponent(() => import('../components/RegistrationEvidenceDialog.vue'))
const context = useSessionContext()
const status = ref('PENDIENTE'),
  institutionalId = ref('')
const { text: appliedId, composition: idComposition } = useDebouncedText(() => institutionalId.value, () => status.value)
const requests = usePeoplePage(
  () => ({ status: status.value, institutionalId: appliedId.value }),
  (filters, page, limit, signal) => listRegistrationRequests({ ...filters, page: String(page), limit: String(limit) }, signal),
)
const statusLabel = { PENDIENTE: 'Pendiente', APROBADA: 'Aprobada', RECHAZADA: 'Rechazada' }
const evidenceSelected = ref<RegistrationRequest | null>(null)
watch([status, appliedId], () => { evidenceSelected.value = null }, { flush: 'sync' })
watch(requests.loading, loading => { if (loading) evidenceSelected.value = null }, { flush: 'sync' })
watch(context.active, active => { if (!active) evidenceSelected.value = null }, { flush: 'sync' })
const selected = ref<RegistrationRequest | null>(null),
  approve = ref(true),
  reason = ref(''),
  sending = ref(false),
  error = ref(''),
  notice = ref(''),
  uncertain = ref(false)
const uncertainRequests = ref(new Set<string>())
const unreadableImages = ref(new Set<string>())
const verification = useRemote(async signal => {
  const item = selected.value
  if (!item) return null
  const page = await listRegistrationRequests({ institutionalId: item.institutionalId ?? '', page: '1', limit: '20' }, signal)
  return page.items.find(result => result.id === item.id && (result.status === 'APROBADA' || result.status === 'RECHAZADA')) ?? null
}, () => true, false)
async function verifyDecision() {
  const item = selected.value
  if (!item || !uncertain.value || sending.value || verification.loading.value) return
  error.value = ''
  await verification.refresh()
  if (selected.value !== item) return
  const result = verification.data.value
  if (result) {
    notice.value = `Estado verificado: solicitud ${statusLabel[result.status].toLocaleLowerCase()}.`
    selected.value = null
    await requests.refresh()
  } else {
    error.value = peopleError(verification.error.value) || 'La consulta no confirmó una decisión. No vuelvas a enviar la solicitud de revisión.'
  }
}
function blockers(item: RegistrationRequest): string[] {
  return [...registrationApprovalBlockers(item), ...(unreadableImages.value.has(item.id) ? ['La imagen no pudo visualizarse.'] : [])]
}
function select(item: RegistrationRequest, value: boolean) {
  if (item.status !== 'PENDIENTE') return
  if (value && blockers(item).length) return
  selected.value = item
  approve.value = value
  reason.value = ''
  error.value = ''
  uncertain.value = uncertainRequests.value.has(item.id)
}
async function confirm() {
  if (!selected.value || selected.value.status !== 'PENDIENTE' || sending.value || uncertain.value || (approve.value && blockers(selected.value).length)) return
  sending.value = true
  error.value = ''
  try {
    if (approve.value) {
      await approveRequest(selected.value.id)
      notice.value = `Solicitud aprobada: ${selected.value.name}. Se creó la cuenta con los datos de la solicitud original. Ya puede iniciar sesión.`
    } else {
      await rejectRequest(selected.value.id, reason.value)
      notice.value = 'Rechazo confirmado.'
    }
    selected.value = null
    await requests.refresh()
  } catch (cause) {
    error.value = peopleError(errorMessage(cause))
    uncertain.value = cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)
    if (uncertain.value && selected.value) uncertainRequests.value.add(selected.value.id)
  } finally {
    sending.value = false
  }
}
</script>
<template>
  <section class="registration-page">
  <div class="requests-intro"><p class="muted">Revisa la vinculación institucional antes de aprobar una solicitud.</p><RouterLink to="/app/loans">Volver al panel</RouterLink></div>
  <div class="panel row request-filters" role="group" aria-label="Filtros de solicitudes">
    <div class="request-tabs" role="group" aria-label="Estado de solicitudes">
      <button v-for="(label, key) in { PENDIENTE: 'Pendientes', APROBADA: 'Aprobadas', RECHAZADA: 'Rechazadas' }" :key="key" type="button" :aria-pressed="status === key" :class="{ primary: status === key }" @click="status = key">{{ label }}</button>
    </div>
    <label>Búsqueda exacta por CUI/ID<input v-model="institutionalId" v-on="idComposition" maxlength="80" /></label>
  </div>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <h2 :ref="requests.resultsHeading" class="requests-results" tabindex="-1">Solicitudes<span v-if="requests.model.value && requests.model.value.total !== null"> ({{ requests.model.value.total }})</span></h2>
  <p v-if="requests.data.value?.model.total === null" class="muted">No se conoce el total de solicitudes.</p>
  <RemoteState
    :loading="requests.loading.value"
    :error="requests.error.value"
    @retry="requests.refresh"
    ><template v-if="requests.data.value"
       >
       <div class="request-list">
         <article v-for="item in requests.data.value.items" :key="item.id" class="panel request-card">
           <div class="request-identity"><h2>{{ item.name }}</h2>
           <p>{{ item.userType === 'DOCENTE' ? 'Profesor' : item.userType.replaceAll('_', ' ') }} · {{ item.institutionalId || 'Sin identificador' }}</p></div>
            <StatusBadge :tone="item.status === 'PENDIENTE' ? 'warning' : item.status === 'APROBADA' ? 'success' : 'danger'">{{ statusLabel[item.status] }}</StatusBadge>
            <button type="button" class="request-evidence" @click="evidenceSelected = item"><ClipboardList :size="16" aria-hidden="true" /> Ver evidencia</button>
            <p class="request-reason">Solicitada: {{ dateTime(item.requestedAt) }}<template v-if="item.decisionAt"> · Decidida: {{ dateTime(item.decisionAt) }}</template><template v-if="item.decisionBy"> · Responsable: {{ item.decisionBy }}</template></p>
           <div v-if="item.status === 'PENDIENTE' && blockers(item).length" class="request-blockers" role="status"><p>No se puede aprobar:</p><ul><li v-for="message in blockers(item)" :key="message">{{ message }}</li></ul></div>
           <p v-if="item.rejectionReason" class="request-reason">Motivo: {{ item.rejectionReason }}</p>
           <div v-if="item.status === 'PENDIENTE'" class="row request-actions">
             <button v-if="uncertainRequests.has(item.id)" type="button" @click="select(item, false)">Ver resultado incierto</button>
             <template v-else><button class="approve-request" :disabled="!!blockers(item).length" @click="select(item, true)"><Check :size="16" aria-hidden="true" />Aprobar vinculación</button
             ><button class="reject-request" @click="select(item, false)"><X :size="16" aria-hidden="true" />Rechazar</button></template>
          </div>
        </article>
      </div>
       <p v-if="!requests.data.value.items.length" class="panel requests-empty" role="status">No hay solicitudes en esta página con esos filtros.</p>
      </template
    ></RemoteState
  >
  <div :ref="requests.pager"><PaginationControls v-if="requests.model.value" :model="requests.model.value" :busy="requests.loading.value" label="Paginación de solicitudes" @page-change="requests.changePage" /></div>
  <RegistrationEvidenceDialog v-if="context.active.value && evidenceSelected" :key="evidenceSelected.id" :request="evidenceSelected" @close="evidenceSelected = null" @image-error="unreadableImages.add(evidenceSelected.id)" />
  <ModalDialog
    v-if="selected"
    :title="uncertain ? 'Verificar decisión' : approve ? 'Aprobar solicitud' : 'Rechazar solicitud'"
    :busy="sending || verification.loading.value"
    :subtitle="selected.name"
    compact
    @close="selected = null"
    ><form class="stack" @submit.prevent="confirm">
       <p v-if="selected.institutionalId" class="muted">Identificador institucional: {{ selected.institutionalId }}</p>
      <p v-if="approve && !uncertain">
        Confirma que has revisado la evidencia de vinculación. Esta acción crea el usuario y su cuenta
        con el correo y la contraseña protegida de la solicitud original. No debes elegir otra contraseña.
      </p>
      <label v-else-if="!uncertain">Motivo opcional<textarea v-model="reason" maxlength="500" /></label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="uncertain" role="status">
        {{ verification.loading.value ? 'Verificando la decisión…' : 'No se confirmó la decisión. Puedes consultar el estado sin repetirla.' }}
      </p>
      <div class="row">
        <button type="button" :disabled="sending || verification.loading.value" @click="selected = null">Cerrar</button>
        <button v-if="uncertain" type="button" class="primary" :disabled="verification.loading.value" @click="verifyDecision">Consultar estado de la solicitud</button>
        <button v-else class="primary" :disabled="sending || (approve && !!blockers(selected).length)">{{ sending ? 'Procesando…' : 'Confirmar decisión' }}</button>
      </div>
    </form></ModalDialog
  >
  </section>
</template>
<style scoped>
.requests-intro { display: flex; justify-content: space-between; align-items: start; gap: 12px; margin-bottom: 16px; }
.requests-intro p, .requests-intro a { font-size: 14px; }
.requests-intro a { flex-shrink: 0; color: #2563eb; }
.request-filters { align-items: end; gap: 12px; padding: 12px 16px; }
.request-filters label { display: grid; gap: 4px; font-size: 13px; font-weight: 600; color: #475569; }
.request-filters { justify-content: space-between; flex-wrap: wrap; }
.request-filters label { flex: 0 1 280px; min-width: 0; margin-left: auto; }
.request-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.request-tabs button { padding: 8px 12px; }
.application .request-filters :is(input,select) { height: 40px; font-size: 14px; font-weight: 400; padding: 8px 12px; }
.application .requests-results { margin: 0 0 8px; }
.request-list { display: grid; gap: 12px; }
.application .request-card { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 8px 16px; margin: 0; padding: 14px 16px; border-radius: 12px; }
.application .request-identity h2 { font-size: 14px; margin: 0 0 4px; }
.request-identity p { font-size: 12px; color: #64748b; }
.request-card > .status-badge { align-self: start; justify-self: end; font-size: 12px; white-space: nowrap; }
.request-evidence { grid-column: 1; justify-self: start; font-size: 14px; color: #2563eb; }
.request-evidence summary { color: #2563eb; cursor: pointer; font-weight: 600; }
.request-evidence summary svg { display: inline; vertical-align: middle; margin-right: 6px; }
.request-evidence ul { list-style: disc; padding-left: 20px; margin-top: 10px; }
.request-reason { grid-column: 1; font-size: 13px; }
.request-blockers { grid-column: 1 / -1; padding: 12px; background: #fffbeb; color: #92400e; border-radius: 8px; font-size: 13px; }
.request-blockers ul { list-style: disc; padding-left: 20px; }
.request-actions button:disabled { opacity: .5; cursor: not-allowed; }
.request-actions { grid-column: 2; grid-row: 2 / span 2; align-self: center; flex-direction: row-reverse; }
.application .request-actions { align-items: stretch; }
.application .request-actions button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 12px; font-weight: 700; padding: 10px 14px; }
.application .approve-request { background: #15803d; color: white; border-color: #15803d; }
.application .approve-request:hover { background: #15803d; }
.application .reject-request { background: #fef2f2; color: #dc2626; border-color: #fee2e2; }
.application .reject-request:hover { background: #fee2e2; }
.requests-empty { padding: 40px; text-align: center; color: #64748b; }
@media (max-width: 767px) {
 .requests-intro { flex-direction: column; gap: 8px; }
 .application .request-card { padding: 16px; gap: 12px; }
 .request-actions { grid-row: auto; grid-column: 1 / -1; flex-wrap: wrap; }
 .request-actions button { flex: 1; }
 .request-evidence, .request-reason { grid-column: 1 / -1; }
 .request-filters label { flex: 1 1 100%; min-width: 0; }
}
</style>
