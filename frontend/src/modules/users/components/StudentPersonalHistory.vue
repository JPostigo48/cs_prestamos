<script setup lang="ts">
import { onScopeDispose, ref } from 'vue'
import { getSanctions, submitAppeal, appealBlocked, confirmedAppeal, appealDraft, type Sanction } from '../api/student-api'
import { useRemote } from '../../../shared/composables/useRemote'
import { ApiError } from '../../../shared/api/client'
import { dateTime } from '../../../shared/format'
import { canAppeal } from '../appeal-policy'
import { readError } from '../student-presentation'
import type { LoadOwnSanction } from '../useOwnSanctionDetails'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import RemoteState from '../../../shared/components/RemoteState.vue'
import SanctionDetails from '../../trust/components/SanctionDetails.vue'
import MyAppeals from '../../trust/components/MyAppeals.vue'

const props = defineProps<{
  userId: string
  loadDetail: LoadOwnSanction
  invalidateDetails: () => void
  refreshSituation: () => Promise<unknown> | undefined
}>()
const sanctions = useRemote(signal => getSanctions(props.userId, signal))
let mounted = true
onScopeDispose(() => { mounted = false })
function refreshSanctions() {
  props.invalidateDetails()
  return sanctions.refresh()
}
const appealing = ref<Sanction | null>(null)
const reason = ref('')
const appealError = ref('')
const sending = ref(false)
const notice = ref('')
const appealsRevision = ref(0)
const date = dateTime
function openAppeal(sanction: Sanction) {
  if (confirmedAppeal(sanction.id)) return
  appealing.value = sanction
  reason.value = appealDraft(sanction.id) ?? ''
  appealError.value = ''
}
async function sendAppeal() {
  if (!appealing.value || sending.value || !reason.value.trim() || appealBlocked(appealing.value.id)) return
  sending.value = true
  appealError.value = ''
  try {
    await submitAppeal(appealing.value.id, reason.value.trim())
    appealing.value = null
    notice.value = 'Apelación enviada. Pendiente de revisión.'
    appealsRevision.value++
    if (!mounted) props.invalidateDetails()
    await Promise.all([mounted ? refreshSanctions() : undefined, props.refreshSituation()])
  } catch (cause) {
    appealError.value = cause instanceof ApiError && cause.status === 403
      ? 'No tienes permiso para enviar esta apelación.'
      : appealBlocked(appealing.value?.id ?? '')
        ? 'No se confirmó el envío de la apelación.'
        : 'No se pudo enviar la apelación. Revisa el motivo e inténtalo de nuevo.'
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <section class="panel sanction-history" aria-labelledby="personal-sanctions-title">
    <h2 id="personal-sanctions-title">Historial de sanciones</h2>
    <RemoteState
      :loading="sanctions.loading.value"
      :error="readError(sanctions, 'tu historial de sanciones')"
      @retry="refreshSanctions"
    >
      <article v-for="sanction in sanctions.data.value" :key="sanction.id" class="sanction-entry">
        <SanctionDetails :sanction-id="sanction.id" :revision="appealsRevision" :load-detail="loadDetail" personal-history />
        <footer v-if="confirmedAppeal(sanction.id) || canAppeal(sanction) || (appealDraft(sanction.id) && appealBlocked(sanction.id))" class="sanction-actions">
          <p v-if="confirmedAppeal(sanction.id)" role="status">Apelación enviada · pendiente de revisión</p>
          <button v-if="canAppeal(sanction)" type="button" :disabled="appealBlocked(sanction.id)" @click="openAppeal(sanction)">Apelar sanción</button>
          <button v-if="appealDraft(sanction.id) && appealBlocked(sanction.id) && !confirmedAppeal(sanction.id)" type="button" @click="openAppeal(sanction)">Ver motivo del envío pendiente</button>
        </footer>
      </article>
      <p v-if="sanctions.data.value?.length === 0" class="muted history-empty" role="status">No tienes sanciones en tu historial.</p>
    </RemoteState>
  </section>
  <MyAppeals :user-id="userId" :revision="appealsRevision" />
  <ModalDialog v-if="appealing" title="Apelar sanción" :busy="sending" compact @close="appealing = null">
    <form class="stack appeal-form" @submit.prevent="sendAppeal">
      <div class="appeal-context"><strong>Detalle de la sanción</strong><p>Desde {{ date(appealing.startsAt) }} hasta {{ appealing.endsAt ? date(appealing.endsAt) : 'sin fecha registrada' }}.</p><p>Confianza: {{ appealing.previousTrust }} % → {{ appealing.resultingTrust }} %</p></div>
      <p>Explica por qué solicitas una revisión. El envío no anula la sanción; recibirás la decisión de administración.</p>
      <p v-if="appealBlocked(appealing.id) && !confirmedAppeal(appealing.id)" class="error" role="status">El envío está pendiente de verificar. Tu motivo se conserva y no se reenviará. Consulta el estado con el personal.</p>
      <label
        >Motivo de la apelación<textarea
          v-model="reason"
          required
          maxlength="2000"
          placeholder="Explica tu solicitud de revisión…"
          rows="5"
          :disabled="sending"
          :readonly="appealBlocked(appealing.id)"
        />
      </label>
      <p v-if="appealError" class="error" role="alert">{{ appealError }}</p>
      <div class="row">
        <button type="button" :disabled="sending" @click="appealing = null">Cancelar</button
        ><button class="primary" type="submit" :disabled="sending || !reason.trim() || appealBlocked(appealing.id)">
          {{ sending ? 'Enviando…' : 'Enviar apelación' }}
        </button>
      </div>
    </form>
  </ModalDialog>
</template>
<style scoped>
.sanction-entry { padding-block: 12px; border-top: 1px solid #e2e8f0; }
.sanction-entry:last-child { padding-bottom: 0; }
.sanction-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: end; gap: 6px 12px; margin-top: 8px; font-size: 14px; }
.sanction-actions p { margin-inline-end: auto; }
.history-empty { font-size: 14px; }
@media (max-width: 600px) {
  .application .sanction-history { padding: 14px; }
}
.appeal-context { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; border-radius: 8px; padding: 16px; font-size: 13px; line-height: 1.7; }
.appeal-form .row > button { flex: 1; font-size: 14px; font-weight: 600; }
.appeal-form > label { font-size: 13px; color: #475569; }
</style>
