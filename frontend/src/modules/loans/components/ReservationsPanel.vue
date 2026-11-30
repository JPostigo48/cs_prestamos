<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue'
import { getSession } from '../../auth/api/auth-api'
import { isStaff } from '../../auth/access-policy'
import {
  listReservations,
  cancelReservation,
  pickupReservation,
  type Reservation,
} from '../api/reservations-api'
import { operationError, operationMessage, reservationStatusLabel } from '../operation-presentation'
import { useOperationPage } from '../useOperationPage'
import RemoteState from '../../../shared/components/RemoteState.vue'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { useCopyDetails } from '../../inventory/useCopyDetails'
import { useUserDetails } from '../../users/useUserDetails'
import { dateTime } from '../../../shared/format'
import { ApiError } from '../../../shared/api/client'
import { inventoryActionAllowed, inventoryCompatibilityMessage } from '../../inventory/api/compatibility-contracts'
const props = defineProps<{ staff?: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const session = getSession()!
const view = ref<'CONFIRMADA' | 'TODOS' | 'VENCIDA'>('CONFIRMADA')
const staffQueue = () => props.staff && isStaff(session.user.role)
const { remote, result, pagerModel, changePage } = useOperationPage(
  () => staffQueue() ? 'staff' : view.value,
  (page, signal) => listReservations({ ...(staffQueue() ? { status: 'CONFIRMADA' } : { userId: session.user.id, ...(view.value !== 'TODOS' ? { status: view.value } : {}) }), page: String(page), limit: '20' }, signal),
  { capabilityMessage: 'No podemos consultar las reservas en este momento. Vuelve a intentarlo más tarde.' },
)
const loadError = computed(() => operationMessage(remote.error.value, 'No pudimos consultar las reservas. Vuelve a intentarlo.'))
let timer: ReturnType<typeof setInterval> | undefined
function refreshVisible() {
  if (remote.data.value && !remote.loading.value && !sending.value && !selected.value)
    void remote.refresh()
}
onMounted(() => {
  // La vista del operador se monta al abrir su pestaña y se revalida al volver;
  // los recordatorios periódicos existentes se reservan para la vista personal.
  if (!props.staff) {
    window.addEventListener('focus', refreshVisible)
    timer = setInterval(refreshVisible, 60_000)
  }
})
onScopeDispose(() => {
  window.removeEventListener('focus', refreshVisible)
  if (timer) clearInterval(timer)
})
const copies = useCopyDetails(() => result.value?.items ?? null, { revalidateOnChange: true })
const users = useUserDetails(() => props.staff ? result.value?.items ?? null : null)
const selected = ref<Reservation | null>(null),
  reason = ref(''),
  sending = ref(false),
  error = ref(''),
  notice = ref(''),
  uncertain = ref(false)
function select(item: Reservation) {
  if (props.staff && !isStaff(session.user.role)) return
  selected.value = item
  reason.value = ''
  error.value = ''
  uncertain.value = false
}
async function confirm() {
  if (!selected.value || sending.value || uncertain.value) return
  if (!inventoryActionAllowed(copies.value[selected.value.copyId]?.compatibility, 'release')) return
  if (props.staff && !isStaff(session.user.role)) return
  sending.value = true
  error.value = ''
  try {
    if (props.staff) {
      await pickupReservation(selected.value.id)
      notice.value = 'Entrega confirmada. Consulta el préstamo en Activos.'
    } else {
      await cancelReservation(selected.value.id, reason.value)
      notice.value = 'Cancelación confirmada.'
    }
    selected.value = null
    emit('changed')
    await remote.refresh()
  } catch (cause) {
    error.value = operationError(cause)
    uncertain.value = cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)
  } finally {
    sending.value = false
  }
}
</script>
<template>
  <section class="panel stack reservations-panel" :class="{ 'staff-reservations': staff }">
    <h2 ref="operationHeading" tabindex="-1">{{ staff ? 'Entregas de reservas' : 'Mis reservas' }}</h2>
    <div v-if="!staff" class="row" role="group" aria-label="Vista de reservas">
      <button :aria-pressed="view === 'CONFIRMADA'" @click="view = 'CONFIRMADA'">Activas</button>
      <button :aria-pressed="view === 'TODOS'" @click="view = 'TODOS'">Historial completo</button>
      <button :aria-pressed="view === 'VENCIDA'" @click="view = 'VENCIDA'">Vencidas</button>
    </div>
    <p class="muted">{{ staff ? 'Verifica las reservas confirmadas y la identidad del titular antes de entregar un equipo.' : 'Consulta tus reservas y su hora límite de recogida. Si la consulta falla, no podremos confirmar su estado.' }}</p>
    <p v-if="notice" role="status" class="notice">{{ notice }}</p>
    <RemoteState :loading="remote.loading.value" :error="loadError" @retry="remote.refresh"
      ><template v-if="result">
        <p v-if="result.total">{{ result.total }} {{ result.total === 1 ? 'reserva' : 'reservas' }}</p>
        <div v-if="result.items.length" class="cards">
          <article v-for="item in result.items" :key="item.id" class="panel stack reservation-card">
            <h3 v-if="staff">{{ users[item.userId]?.name || 'Datos del titular no disponibles' }}</h3>
            <h3 v-else><RouterLink v-if="copies[item.copyId]" :to="'/app/catalog/' + copies[item.copyId]!.recurso.id">{{ copies[item.copyId]!.recurso.nombre }}</RouterLink><span v-else>Reserva de recurso</span></h3>
            <StatusBadge :tone="item.status === 'CONFIRMADA' ? 'info' : 'neutral'">{{ reservationStatusLabel[item.status] }}</StatusBadge>
            <p v-if="item.status === 'VENCIDA'" class="muted">La reserva venció y conserva su historial. <RouterLink to="/app/personal">Consultar mi historial de sanciones</RouterLink>.</p>
            <p v-if="staff" class="reservation-resource"><RouterLink v-if="copies[item.copyId]" :to="'/app/catalog/' + copies[item.copyId]!.recurso.id">{{ copies[item.copyId]!.recurso.nombre }}</RouterLink><span v-else>Reserva de recurso</span></p>
            <p class="muted">{{ copies[item.copyId]?.codigoInventario ? 'Ejemplar ' + copies[item.copyId]!.codigoInventario : 'Datos del ejemplar no disponibles' }}</p>
            <p v-if="item.status === 'CONFIRMADA' && inventoryCompatibilityMessage(copies[item.copyId]?.compatibility)" role="status">{{ inventoryCompatibilityMessage(copies[item.copyId]?.compatibility) }}</p>
            <dl class="reservation-dates"><div><dt>Hora de recogida</dt><dd>{{ dateTime(item.requestedAt) }}</dd></div><div><dt>Límite de recogida</dt><dd>{{ dateTime(item.pickupDeadline) }}</dd></div></dl>
            <button
              :class="{ primary: staff }"
              v-if="item.status === 'CONFIRMADA' && (staff || item.userId === session.user.id)"
              :disabled="!inventoryActionAllowed(copies[item.copyId]?.compatibility, 'release')"
              @click="select(item)"
            >
              {{ staff ? 'Confirmar entrega' : 'Cancelar mi reserva' }}
            </button>
          </article>
        </div>
        <p v-else role="status">{{ result.total ? 'No hay reservas para mostrar en esta página.' : (staff || view === 'CONFIRMADA') ? 'No hay reservas pendientes de recogida.' : view === 'VENCIDA' ? 'No hay reservas vencidas.' : 'Aún no tienes reservas.' }}</p>
      </template></RemoteState
    >
    <div v-if="pagerModel && (pagerModel.page > 1 || pagerModel.next === 'yes')" ref="operationPager">
      <PaginationControls :model="pagerModel" label="Páginas de reservas" :busy="remote.loading.value" @page-change="changePage" />
    </div>
  </section>
  <ModalDialog
    v-if="selected"
    :title="staff ? 'Confirmar recogida' : 'Cancelar reserva propia'"
     :subtitle="copies[selected.copyId]?.recurso.nombre || 'Datos del recurso no disponibles'"
    compact
    :busy="sending"
    @close="selected = null"
    ><form class="stack" @submit.prevent="confirm">
       <p>{{ copies[selected.copyId]?.codigoInventario ? 'Ejemplar ' + copies[selected.copyId]!.codigoInventario : 'Datos del ejemplar no disponibles' }}</p>
      <label v-if="!staff">Motivo opcional<textarea v-model="reason" maxlength="500" /></label>
      <p v-else>Verifica la identidad del titular antes de entregar el ejemplar.</p>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <p v-if="uncertain" class="error">
         Resultado incierto. Consulta reservas y préstamos antes de repetir la operación.
      </p>
      <div class="row">
        <button type="button" :disabled="sending" @click="selected = null">Cerrar</button
        ><button class="primary" :disabled="sending || uncertain || !inventoryActionAllowed(copies[selected.copyId]?.compatibility, 'release')">{{ sending ? 'Procesando…' : 'Confirmar' }}</button>
      </div>
    </form></ModalDialog
  >
</template>
<style scoped>
.reservations-panel > p { font-size: 14px; }
.reservation-card h3 { font-size: 14px; font-weight: 700; }
.reservation-card h3 a { color: #0f172a; text-decoration: none; }
.reservation-card > p, .reservation-card details { font-size: 12px; }
.reservation-card button { font-size: 13px; }
.reservation-dates { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: 12px; border-top: 1px solid #f1f5f9; padding-top: 12px; }
.reservation-dates dt { font-size: 11px; font-weight: 600; color: #64748b; margin-bottom: 4px; }
.reservation-dates dd { font-size: 13px; line-height: 1.6; }
.application .staff-reservations { border: 0; padding: 0; background: transparent; }
.staff-reservations :deep(.cards) { grid-template-columns: minmax(0,1fr); gap: 12px; }
.application .staff-reservations .reservation-card { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 8px 24px; padding: 20px; border-radius: 12px; margin: 0; box-shadow: 0 1px 2px #0f172a0d; }
.staff-reservations .reservation-card > * { margin: 0; }
.staff-reservations .reservation-card h3 { grid-column: 1; font-size: 14px; }
.staff-reservations .reservation-card > .status-badge { grid-column: 2; grid-row: 1; justify-self: end; }
.staff-reservations .reservation-card > .muted { grid-column: 1; }
.staff-reservations .reservation-dates { grid-column: 1; border: 0; padding-top: 0; }
.staff-reservations .reservation-card > details { grid-column: 1; }
.staff-reservations .reservation-resource { grid-column: 1; font-size: 13px; color: #475569; }
.application .staff-reservations .reservation-resource a { text-decoration: none; }
.staff-reservations .reservation-card > button { grid-column: 2; grid-row: 2 / span 4; align-self: center; font-weight: 700; }
@media (max-width: 639px) {
 .application .staff-reservations .reservation-card { padding: 16px; gap: 10px; }
 .staff-reservations .reservation-card > button { grid-column: 1 / -1; grid-row: auto; width: 100%; }
 .staff-reservations .reservation-dates { grid-column: 1 / -1; }
}
</style>
