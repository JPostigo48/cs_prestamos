<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import {
  listRegistrationRequests,
  approveRequest,
  rejectRequest,
  getRegistrationEvidenceUrl,
  type RegistrationRequest,
} from '../api/users-admin-api'
import { errorMessage, useRemote } from '../../../shared/composables/useRemote'
import RemoteState from '../../../shared/components/RemoteState.vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { ClipboardList, Check, X } from '@lucide/vue'
import { ApiError } from '../../../shared/api/client'
import { registrationEvidenceMetadata, registrationImageSource } from '../../auth/registration-image'
import { registrationApprovalBlockers } from '../registration-review'
import { useDebouncedText, usePeoplePage } from '../usePeoplePage'
import { peopleError } from '../people-presentation'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
const status = ref('PENDIENTE'),
  institutionalId = ref('')
const { text: appliedId, composition: idComposition } = useDebouncedText(() => institutionalId.value, () => status.value)
const requests = usePeoplePage(
  () => ({ status: status.value, institutionalId: appliedId.value }),
  (filters, page, limit, signal) => listRegistrationRequests({ ...filters, page: String(page), limit: String(limit) }, signal),
)
const statusLabel = { PENDIENTE: 'Pendiente', APROBADA: 'Aprobada', RECHAZADA: 'Rechazada' }
const selected = ref<RegistrationRequest | null>(null),
  approve = ref(true),
  reason = ref(''),
  sending = ref(false),
  error = ref(''),
  notice = ref(''),
  uncertain = ref(false)
const uncertainRequests = ref(new Set<string>())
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
const failedImages = ref(new Map<string, string>())
const pdfUrls = ref(new Map<string, string>())
const pdfLoading = ref(new Set<string>())
const pdfErrors = ref(new Map<string, string>())
const pdfControllers = new Map<string, AbortController>()
const pdfTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pdfDeadlines = new Map<string, number>()
let pdfGeneration = 0
function clearPdfs() {
  pdfGeneration++
  for (const controller of pdfControllers.values()) controller.abort()
  for (const timer of pdfTimers.values()) clearTimeout(timer)
  pdfControllers.clear()
  pdfTimers.clear()
  pdfDeadlines.clear()
  pdfUrls.value.clear()
  pdfLoading.value.clear()
  pdfErrors.value.clear()
}
watch(requests.data, clearPdfs, { flush: 'sync' })
onBeforeUnmount(clearPdfs)
async function openPdf(item: RegistrationRequest, index: number) {
  const key = `${item.id}:${index}`
  if (pdfLoading.value.has(item.id)) return
  const generation = pdfGeneration
  // Storage signs for 15 minutes. Bound lifetime from BEFORE the request, not
  // response receipt, so a slow response can never extend a link's validity.
  const deadline = performance.now() + 14 * 60 * 1000
  const controller = new AbortController()
  pdfControllers.set(key, controller)
  pdfUrls.value.delete(key)
  pdfErrors.value.delete(key)
  pdfLoading.value.add(item.id)
  try {
    const url = await getRegistrationEvidenceUrl(item.id, index, controller.signal)
    if (generation !== pdfGeneration || controller.signal.aborted) return
    if (performance.now() >= deadline) throw new Error('La preparación del enlace tardó demasiado. Vuelve a preparar el PDF.')
    pdfUrls.value.set(key, url)
    pdfDeadlines.set(key, deadline)
    clearTimeout(pdfTimers.get(key))
    pdfTimers.set(key, setTimeout(() => { pdfUrls.value.delete(key); pdfTimers.delete(key); pdfDeadlines.delete(key) }, Math.max(0, deadline - performance.now())))
  } catch (cause) {
    if (generation === pdfGeneration && !controller.signal.aborted) pdfErrors.value.set(key, peopleError(errorMessage(cause)))
  } finally {
    if (generation === pdfGeneration) { pdfLoading.value.delete(item.id); pdfControllers.delete(key) }
  }
}
function consumePdf(event: MouseEvent, key: string) {
  if (performance.now() >= (pdfDeadlines.get(key) ?? 0)) {
    event.preventDefault()
    pdfUrls.value.delete(key)
    pdfErrors.value.set(key, 'El enlace venció. Vuelve a preparar el PDF.')
    return
  }
  // Keep the href until native navigation has consumed this gesture, then discard it.
  const generation = pdfGeneration
  const consumed = pdfUrls.value.get(key)
  setTimeout(() => {
    if (generation !== pdfGeneration || pdfUrls.value.get(key) !== consumed) return
    pdfUrls.value.delete(key)
    clearTimeout(pdfTimers.get(key))
    pdfTimers.delete(key)
    pdfDeadlines.delete(key)
  }, 0)
}
function imageSource(item: RegistrationRequest, index: number): string | null {
  const source = item.evidence[index]?.information
  return failedImages.value.get(`${item.id}:${index}`) === source ? null : registrationImageSource(source)
}
function blockers(item: RegistrationRequest): string[] {
  const reasons = registrationApprovalBlockers(item)
  if (
    item.evidence?.length
    && !item.evidence.some((evidence, index) =>
      registrationEvidenceMetadata(evidence.information)?.kind === 'pdf'
      || imageSource(item, index),
    )
  ) reasons.push('No se pudo visualizar una evidencia válida de vinculación. Solicita una imagen o PDF corregido.')
  return [...new Set(reasons)]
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
    <label
      >Estado<select v-model="status">
        <option value="PENDIENTE">Pendientes</option>
        <option value="APROBADA">Aprobadas</option>
        <option value="RECHAZADA">Rechazadas</option>
        <option value="">Todos</option>
      </select></label
    ><label
      >Identificador institucional exacto<input v-model="institutionalId" v-on="idComposition" maxlength="80" /></label
    >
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
           <details class="request-evidence"><summary><ClipboardList :size="16" aria-hidden="true" />Revisar evidencia de vinculación</summary><ul>
            <li v-for="(_, index) in item.evidence" :key="index">
               <template v-if="registrationEvidenceMetadata(item.evidence[index]?.information)?.kind === 'pdf'">
               <button
                 type="button"
                 class="pdf-evidence"
                 :disabled="pdfLoading.has(item.id)"
                 @click="openPdf(item, index)"
               >
                 {{ pdfLoading.has(item.id) ? 'Preparando PDF…' : pdfErrors.has(`${item.id}:${index}`) ? 'Reintentar abrir PDF' : 'Abrir constancia PDF' }}
                </button>
                <p v-if="pdfErrors.has(`${item.id}:${index}`)" role="alert">{{ pdfErrors.get(`${item.id}:${index}`) }}</p>
                <p v-if="pdfUrls.has(`${item.id}:${index}`)" role="status"><a :href="pdfUrls.get(`${item.id}:${index}`)" target="_blank" rel="noopener noreferrer" @click="consumePdf($event, `${item.id}:${index}`)">Ver PDF en una nueva pestaña</a> · Si no se abre, permite la nueva pestaña y vuelve a preparar el enlace.</p>
               </template>
               <img v-else-if="imageSource(item, index)" :src="imageSource(item, index)!" alt="Evidencia de vinculación presentada por el solicitante" class="max-h-64 max-w-full object-contain" @error="failedImages.set(`${item.id}:${index}`, item.evidence[index]!.information)" />
              <p v-else>La evidencia no es una imagen PNG/JPEG válida o no pudo visualizarse. Solicita una imagen corregida; no se muestra el contenido crudo.</p>
            </li>
           </ul><p v-if="!item.evidence?.length">No se adjuntó información de vinculación.</p></details>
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
.request-filters label:nth-child(2) { flex: 0 1 360px; min-width: 0; }
.application .request-filters :is(input,select) { height: 40px; font-size: 14px; font-weight: 400; padding: 8px 12px; }
.application .requests-results { margin: 0 0 8px; }
.request-list { display: grid; gap: 12px; }
.application .request-card { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 8px 16px; margin: 0; padding: 14px 16px; border-radius: 12px; }
.application .request-identity h2 { font-size: 14px; margin: 0 0 4px; }
.request-identity p { font-size: 12px; color: #64748b; }
.request-card > .status-badge { align-self: start; justify-self: end; font-size: 12px; white-space: nowrap; }
.request-evidence { grid-column: 1; font-size: 14px; color: #475569; line-height: 1.7; }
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
