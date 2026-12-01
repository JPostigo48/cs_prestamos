<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useRouter, type RouteLocationRaw } from 'vue-router'
import { CalendarClock, CalendarX, Check, Info, TriangleAlert } from '@lucide/vue'
import type { Copy } from '../../inventory/api/inventory-api'
import { isCopyEligibleForLoan } from '../../inventory/api/copy-contracts'
import { inventoryActionAllowed, inventoryCompatibilityMessage } from '../../inventory/api/compatibility-contracts'
import CategoryIcon from '../../inventory/components/CategoryIcon.vue'
import { useSessionContext } from '../../auth/useSessionContext'
import { cancelReservation, createReservation, listReservations, type Reservation } from '../api/reservations-api'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import { operationError, operationMessage } from '../operation-presentation'
import { pendingMutation } from '../../../shared/api/mutation-guard'
import { ApiError } from '../../../shared/api/client'
import { pickupWindow } from '../reservation-receipt'
import AlertHint from '../../../shared/components/AlertHint.vue'
import { useRemote } from '../../../shared/composables/useRemote'
import { getReservationSettings } from '../../system/api/reservation-settings-api'
import { futurePreset, limaInstant, reservationTimeError } from '../../system/reservation-time'
const props = defineProps<{ copies: Copy[]; resourceName: string; categoryName?: string; catalogTo?: RouteLocationRaw; returnFocus?: HTMLElement | null }>()
const emit = defineEmits<{ close: []; created: [] }>()
const router = useRouter()
const context = useSessionContext()
const { active: sessionActive, isCurrent: sameContext, signal } = context
const owner = context.session?.user.id
const headingId = useId()
const heading = ref<HTMLHeadingElement>(), keepButton = ref<HTMLButtonElement>(), cancelButton = ref<HTMLButtonElement>()
const verificationButton = ref<HTMLButtonElement>(), formError = ref<HTMLParagraphElement>()
const copyId = ref(''),
  selectedDate = ref(futurePreset(Date.now(), 1).date),
  selectedTime = ref(futurePreset(Date.now(), 1).time),
  sending = ref(false),
  error = ref(''),
  uncertain = ref(false),
  result = ref<Reservation | null>(null)
const cancelling = ref(false), rejected = ref(false), checking = ref(false), navigating = ref(false)
let submitted: { owner: string; copyId: string; requestedAt: string } | undefined
const settings = useRemote(getReservationSettings, undefined, true, { capabilityMessage: 'No pudimos consultar el horario de reservas. Vuelve a intentarlo más tarde.' }, context)
const eligibleCopies = computed(() => props.copies.filter(isCopyEligibleForLoan))
const resultCopy = computed(() => props.copies.find(copy => copy.id === result.value?.copyId))
const compatibilityNotice = computed(() => props.copies.map(c => inventoryCompatibilityMessage(c.compatibility)).find(Boolean) || '')
const now = ref(Date.now())
if (sessionActive.value) {
  const timer = setInterval(() => { now.value = Date.now() }, 1000)
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })
}
const validation = computed(() => settings.data.value
  ? reservationTimeError(selectedDate.value, selectedTime.value, settings.data.value, now.value) : '')
const windowLabel = computed(() => pickupWindow(result.value?.requestedAt, result.value?.pickupDeadline, now.value))
const mode = computed(() => !result.value ? 'form' : result.value.status === 'CANCELADA' ? 'cancelled'
  : uncertain.value ? 'uncertain' : rejected.value ? 'rejected' : cancelling.value ? 'question' : 'receipt')
const title = computed(() => ({ form: 'Reservar ejemplar', receipt: '¡Reserva confirmada!', question: '¿Cancelar tu reserva?',
  cancelled: 'Reserva cancelada', uncertain: 'No se confirmó la cancelación', rejected: 'No se pudo cancelar la reserva' })[mode.value])
const busy = computed(() => sending.value || checking.value || navigating.value)
const canCancel = computed(() => {
  const item = result.value
  return sessionActive.value && item?.status === 'CONFIRMADA' && item.userId === owner && !rejected.value && !uncertain.value &&
    !!windowLabel.value && Date.parse(item.pickupDeadline) >= now.value &&
    inventoryActionAllowed(resultCopy.value?.compatibility, 'release') && !pendingMutation('cancel:' + item.id)
})
watch(mode, (next, previous) => {
  if (next === 'form') return
  const target = next === 'question' ? keepButton.value
    : next === 'receipt' && previous === 'question' && canCancel.value ? cancelButton.value : heading.value
  target?.focus()
}, { flush: 'post' })
watch(canCancel, allowed => {
  if (!allowed && mode.value === 'receipt' && document.activeElement === document.body) heading.value?.focus()
}, { flush: 'post' })
watch(sending, active => {
  if (!active && mode.value === 'form' && error.value) (uncertain.value ? verificationButton.value : formError.value)?.focus()
}, { flush: 'post' })

function beginCancel() {
  now.value = Date.now()
  if (!canCancel.value || busy.value) return
  error.value = ''
  cancelling.value = true
}
function keepReservation() {
  if (busy.value || mode.value !== 'question') return
  error.value = ''
  cancelling.value = false
}
function confirmed(item: Reservation) {
  if (!sameContext()) return
  result.value = item
  uncertain.value = false
  error.value = ''
  emit('created')
}
function rejectCancellation(cause: unknown) {
  // The cancellation endpoint has no typed reason for a definitive conflict.
  return cause instanceof ApiError && (cause.status === 404 || cause.status === 410 || (cause.status === 409 && [
    'La reserva no existe.', 'La reserva no pertenece al usuario autenticado.', 'Solo se pueden cancelar reservas confirmadas.',
    'La ventana de cancelación terminó.', 'La reserva ya no puede cancelarse.', 'La ventana de recogida venció.',
    'El usuario tiene una sanción activa.',
  ].includes(cause.message)))
}
function preset(minutes: number) {
  const next = futurePreset(Date.now(), minutes)
  selectedDate.value = next.date
  selectedTime.value = next.time
  now.value = Date.now()
}
async function cancelConfirmed() {
  now.value = Date.now()
  const item = result.value
  if (!item || mode.value !== 'question' || busy.value || !canCancel.value || !sameContext()) return
  sending.value = true
  error.value = ''
  try {
    confirmed(await cancelReservation(item.id, '', item.userId))
  } catch (cause) {
    if (!sameContext()) return
    error.value = operationError(cause)
    uncertain.value = pendingMutation('cancel:' + item.id)
    if (!uncertain.value && rejectCancellation(cause)) {
      rejected.value = true
      emit('created') // The authoritative rejection can reflect expiry or a concurrent release.
    }
  } finally { sending.value = false }
}

async function verifyResult() {
  if (!uncertain.value || busy.value || !sameContext()) return
  const item = result.value, attempt = submitted
  if (!owner || owner !== (item?.userId ?? attempt?.owner) || (!item && !attempt)) return
  checking.value = true
  error.value = ''
  try {
    const { items } = await listReservations({ userId: owner, copyId: item?.copyId ?? attempt!.copyId,
      status: item ? 'CANCELADA' : 'CONFIRMADA', page: '1', limit: '20' }, signal, context.key)
    if (!sameContext()) return
    const match = items.find(row => item ? row.id === item.id :
      Date.parse(row.requestedAt) === Date.parse(attempt!.requestedAt) && Date.parse(row.pickupDeadline) >= Date.now())
    const operation = item ? 'cancel:' + item.id : 'reserve:' + attempt!.copyId
    if (match && !pendingMutation(operation)) confirmed(match)
    else error.value = 'La consulta aún no confirma el resultado. Puedes volver a verificarlo sin reenviar la solicitud.'
  } catch (cause) {
    if (sameContext()) error.value = operationError(cause)
  } finally { checking.value = false }
}

async function goTo(destination: RouteLocationRaw) {
  if (busy.value || !sameContext()) return
  navigating.value = true
  try {
    // Leaving the detail unmounts the dialog. The destination loads current data;
    // there is no reason to also refresh stock in the page being left.
    if (!await router.push(destination)) {
      await nextTick()
      document.getElementById('app-content')?.focus({ preventScroll: true })
    }
  } finally { navigating.value = false }
}

async function submit() {
  now.value = Date.now()
  if (
    sending.value ||
    uncertain.value ||
    result.value ||
    !sameContext() ||
    !settings.data.value || settings.loading.value || validation.value ||
    !eligibleCopies.value.some((c) => c.id === copyId.value)
  )
    return
  const requestedAt = limaInstant(selectedDate.value, selectedTime.value)!
  submitted = owner ? { owner, copyId: copyId.value, requestedAt } : undefined
  sending.value = true
  error.value = ''
  try {
    confirmed(await createReservation(copyId.value, requestedAt))
  } catch (cause) {
    if (!sameContext()) return
    error.value = operationError(cause)
    uncertain.value = cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)
  } finally {
    sending.value = false
  }
}
</script>
<template>
  <ModalDialog v-if="sessionActive" :title="title" :subtitle="resourceName" :content-title-id="result ? headingId : undefined" :return-focus="returnFocus" :busy="busy" :mobile-sheet="!result" compact @close="emit('close')">
    <form v-if="!result" class="stack reservation-form" @submit.prevent="submit">
        <label
          >Ejemplar disponible<select v-model="copyId" required :disabled="sending || uncertain">
            <option value="">Seleccionar ejemplar</option>
            <option
            v-for="copy in eligibleCopies"
              :key="copy.id"
              :value="copy.id"
            >
              {{ copy.codigoInventario }}
            </option>
          </select></label
        >
        <p v-if="compatibilityNotice" role="status">{{ compatibilityNotice }}</p>
        <p v-if="!eligibleCopies.length" role="status">No hay ejemplares con aptitud y disponibilidad verificadas para reservar.</p>
        <div class="reservation-time">
          <label>Fecha<input v-model="selectedDate" type="date" required :disabled="sending || uncertain" /></label>
          <label>Hora<input v-model="selectedTime" type="time" required :disabled="sending || uncertain" /></label>
        </div>
        <div class="row presets"><button v-for="option in [{ minutes: 1, label: 'En 1 minuto' }, { minutes: 10, label: 'En 10 minutos' }, { minutes: 60, label: 'En 1 hora' }]" :key="option.minutes" type="button" :disabled="sending || uncertain" @click="preset(option.minutes)">{{ option.label }}</button></div>
        <p>Hora de Lima<span v-if="settings.data.value"> · Plazo para recoger: {{ settings.data.value.pickupWaitMinutes }} min</span></p>
        <p v-if="settings.loading.value" role="status">Cargando horario…</p>
        <div v-if="settings.error.value" role="alert"><AlertHint :message="operationMessage(settings.error.value, 'No pudimos consultar el horario de reservas.')" label="Error al cargar horario" /> No pudimos consultar el horario de reservas. <button type="button" @click="settings.refresh">Reintentar</button></div>
        <p v-if="settings.data.value?.scheduleStatus === 'UNCONFIGURED'"> <AlertHint :message="settings.data.value.warning || 'La disponibilidad por horario aún no está configurada.'" /> Horario sin configurar</p>
        <p v-if="validation" role="status"><AlertHint :message="validation" label="Revisar fecha y hora" /> {{ validation }}</p>
      <p v-if="error" ref="formError" tabindex="-1" role="alert" class="error">{{ error }}</p>
      <p v-if="uncertain" role="status" class="error">
        <AlertHint message="Cerrar este diálogo no cancela la solicitud." /> El resultado aún no está confirmado. No vuelvas a enviarla antes de verificar su estado. <RouterLink to="/app/history">Ir a mi historial</RouterLink>
      </p>
      <button v-if="uncertain" ref="verificationButton" type="button" :aria-disabled="checking || undefined" @click="verifyResult">{{ checking ? 'Verificando…' : 'Verificar resultado' }}</button>
      <div class="row reservation-actions">
        <button type="button" :disabled="sending" @click="emit('close')">Cerrar</button
        ><button
          class="primary"
          :disabled="sending || uncertain || !eligibleCopies.some(c => c.id === copyId) || !settings.data.value || settings.loading.value || !!validation"
        >
          Confirmar reserva</button
        ><RouterLink to="/app/terms">Mis términos</RouterLink>
      </div>
    </form>
    <section v-else class="reservation-result">
      <div class="result-header">
        <span class="result-symbol" :class="{ 'result-symbol--warning': mode === 'question' || mode === 'uncertain' || mode === 'rejected' }" aria-hidden="true">
          <CalendarX v-if="mode === 'question'" :size="28" />
          <TriangleAlert v-else-if="mode === 'uncertain' || mode === 'rejected'" :size="26" />
          <Check v-else :size="30" />
        </span>
        <h2 :id="headingId" ref="heading" class="result-title" tabindex="-1">{{ title }}</h2>
        <p v-if="mode === 'receipt' && windowLabel && Date.parse(result.pickupDeadline) >= now">Tu ejemplar estará reservado hasta el límite de recogida.</p>
        <p v-else-if="mode === 'question'">El ejemplar dejará de estar reservado para ti.</p>
        <p v-else-if="mode === 'cancelled'">Se canceló tu reserva de <strong>{{ resourceName }}</strong>.</p>
        <p v-else-if="mode === 'uncertain'">Verifica el estado sin reenviar la solicitud.</p>
      </div>

      <div v-if="mode !== 'cancelled'" class="result-card">
        <div class="result-resource">
          <span class="result-category"><CategoryIcon :name="categoryName ?? ''" :size="22" /></span>
          <div>
            <p class="resource-name">{{ resourceName }}</p>
            <p v-if="resultCopy?.codigoInventario" class="copy-code">Ejemplar {{ resultCopy.codigoInventario }}</p>
          </div>
        </div>
        <div v-if="mode === 'receipt'" class="result-window">
          <CalendarClock :size="20" aria-hidden="true" />
          <div>
            <p>Recoger antes de <span class="window-zone">(hora de Lima)</span></p>
            <template v-if="windowLabel">
              <time class="window-deadline" :datetime="result.pickupDeadline">
                <strong>{{ windowLabel.deadlineDay }}, {{ windowLabel.deadlineTime }}</strong>
                <span>{{ windowLabel.deadlineCalendar }}</span>
              </time>
              <p v-if="windowLabel.start" class="window-start">Desde <time :datetime="result.requestedAt">{{ windowLabel.start }}</time></p>
              <p v-else class="window-start">No consta la hora de inicio.</p>
            </template>
            <p v-else class="window-start">El horario no está disponible. Consulta en Mis reservas y préstamos.</p>
          </div>
        </div>
      </div>

      <p v-if="mode === 'receipt'" class="result-note">
        <Info :size="17" aria-hidden="true" />
        {{ canCancel ? 'Si no puedes recoger el ejemplar, cancela tu reserva a tiempo para evitar una penalización por inasistencia.' : 'Si no recoges el ejemplar a tiempo, tu confianza puede verse afectada.' }}
      </p>
      <p v-if="mode === 'question'" class="result-note">
        <Info :size="17" aria-hidden="true" /> {{ canCancel || sending ? 'Puedes cancelar hasta la hora límite de recogida.' : 'La cancelación ya no está disponible.' }}
      </p>
      <p v-if="error" role="alert" class="result-error">{{ error }}</p>

      <div class="result-actions" :class="{ 'result-actions--question': mode === 'question' }">
        <template v-if="mode === 'receipt'">
          <button type="button" class="primary" :aria-disabled="busy || undefined" @click="goTo({ path: '/app/history', query: { filter: 'por-recoger' } })">Ver mis reservas</button>
          <button type="button" class="secondary-action" :aria-disabled="busy || undefined" @click="goTo(catalogTo ?? '/app/catalog')">Seguir explorando</button>
          <button v-if="canCancel" ref="cancelButton" type="button" class="cancel-link" @click="beginCancel">Cancelar esta reserva</button>
        </template>
        <template v-else-if="mode === 'question'">
          <button ref="keepButton" type="button" class="primary" :aria-disabled="busy || undefined" @click="keepReservation">Mantener reserva</button>
          <button type="button" class="destructive-action" :aria-disabled="(busy || !canCancel) || undefined" @click="cancelConfirmed">{{ sending ? 'Cancelando…' : 'Cancelar reserva' }}</button>
        </template>
        <template v-else-if="mode === 'uncertain'">
          <button type="button" class="primary" :aria-disabled="busy || undefined" @click="verifyResult">{{ checking ? 'Verificando…' : 'Verificar resultado' }}</button>
          <button type="button" class="secondary-action" :aria-disabled="busy || undefined" @click="goTo('/app/history')">Ir a mi historial</button>
        </template>
        <button v-else type="button" class="primary" @click="emit('close')">Aceptar</button>
      </div>
    </section>
  </ModalDialog>
</template>
<style scoped>
.reservation-form > label { color: #64748b; font-size: 12px; font-weight: 600; }
.reservation-time { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.reservation-time label { min-width: 0; }
.presets { flex-wrap: wrap; gap: 6px; }
.presets button { font-size: 12px; padding: 6px 10px; }
.reservation-form > p { font-size: 12px; line-height: 1.6; color: #64748b; }
.reservation-actions > button { flex: 1; padding-block: 10px; font-size: 14px; font-weight: 600; }
.reservation-actions > a { flex-basis: 100%; text-align: center; font-size: 12px; color: #2563eb; margin-top: 4px; }
.reservation-result { display: grid; gap: 16px; padding-top: 2px; font-size: 14px; line-height: 1.5; }
.reservation-result p { margin: 0; }
.result-header { display: grid; justify-items: center; gap: 6px; text-align: center; color: #475569; overflow-wrap: anywhere; }
.result-symbol { display: grid; place-items: center; width: 58px; height: 58px; margin-bottom: 5px; border-radius: 50%; background: #ecfdf5; color: #067647; }
.result-symbol--warning { background: #fffbeb; color: #92400e; }
.reservation-result .result-title { margin: 0; color: #172b44; font-size: clamp(21px, 5.6vw, 25px); line-height: 1.2; font-weight: 780; }
.result-card { display: grid; padding: 14px; border: 1px solid #e2e8f0; border-radius: 10px; background: #f8fafc; }
.result-resource, .result-window { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 12px; }
.result-resource { align-items: center; }
.result-category { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 8px; background: #eaf0f8; color: #1e3a5f; }
.resource-name { font-weight: 720; line-height: 1.35; overflow-wrap: anywhere; }
.result-resource .copy-code { margin-top: 3px; color: #475569; font-size: 13px; }
.result-window { margin-top: 12px; padding-top: 12px; border-top: 1px solid #e2e8f0; color: #475569; font-size: 13px; }
.result-window > svg { color: #1e3a5f; }
.window-deadline { display: grid; gap: 2px; margin-block: 3px 5px; }
.window-deadline strong { color: #172b44; font-size: 18px; font-weight: 740; }
.window-zone { white-space: nowrap; }
.window-start { color: #475569; }
.result-note { display: flex; gap: 8px; color: #475569; font-size: 13px; }
.result-note svg { flex: none; margin-top: 1px; color: #475569; }
.result-error { padding: 9px 12px; border-radius: 8px; background: #fef2f2; color: #991b1b; }
.result-actions { display: grid; gap: 8px; }
.result-actions--question { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 359px) {
  .result-actions--question { grid-template-columns: minmax(0, 1fr); }
}
.result-actions button { min-height: 44px; font-size: 14px; font-weight: 650; }
.result-actions .secondary-action { border-color: #bccadd; color: #1e3a5f; }
.result-actions .secondary-action:hover { background: #f1f5f9; }
.result-actions .destructive-action { border-color: #b91c1c; color: #b91c1c; }
.result-actions .destructive-action:hover:not([aria-disabled='true']) { background: #fef2f2; }
.result-actions .cancel-link { justify-self: center; border-color: transparent; color: #b91c1c; }
.result-actions .cancel-link:hover { text-decoration: underline; }
.result-actions button[aria-disabled='true'] { opacity: .55; cursor: not-allowed; }
</style>
