<script lang="ts">
export { historyState, type HistoryState } from '../personal-history'
</script>
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { CalendarClock, BookOpen, Clock, CircleCheck, TriangleAlert } from '@lucide/vue'
import { useSessionContext } from '../../auth/useSessionContext'
import { getHistory } from '../../users/api/student-api'
import { parseLoans } from '../api/loan-contracts'
import type { Loan } from '../api/loans-api'
import { cancelReservation, type Reservation } from '../api/reservations-api'
import { combineHistory, getPersonalReservations, type OperationState } from '../personal-history'
import { pendingMutation } from '../../../shared/api/mutation-guard'
import { useCopyDetails } from '../../inventory/useCopyDetails'
import { RECENT_READ_MS, useRemote } from '../../../shared/composables/useRemote'
import { operationError, operationMessage } from '../operation-presentation'
import RemoteState from '../../../shared/components/RemoteState.vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { dateTime } from '../../../shared/format'
import { inventoryActionAllowed, inventoryCompatibilityMessage } from '../../inventory/api/compatibility-contracts'

const context = useSessionContext()
const { active: sessionActive, isCurrent: sameSession } = context
const session = context.session!
const loans = useRemote(async signal => parseLoans(await getHistory(session.user.id, signal, context.key)), undefined, true, undefined, context)
const reservations = useRemote(signal => getPersonalReservations(session.user.id, signal, context.key), undefined, true, undefined, context)
const operations = computed(() => combineHistory(loans.data.value ?? [], reservations.data.value ?? []))
const copies = useCopyDetails(() => operations.value, { context })
const filter = ref(useRoute()?.query.filter === 'por-recoger' ? 'PENDIENTES' : 'TODOS')
const filters = [
  { key: 'TODOS', label: 'Todo el historial', states: [] },
  { key: 'PENDIENTES', label: 'Por recoger', states: ['POR_RECOGER'] },
  { key: 'CURSO', label: 'En préstamo', states: ['ACTIVO', 'PROGRAMADO'] },
  { key: 'VENCIDOS', label: 'Vencidos', states: ['VENCIDO', 'RESERVA_VENCIDA'] },
  { key: 'CERRADOS', label: 'Finalizados', states: ['DEVUELTO', 'CERRADO_POR_INCIDENCIA', 'CANCELADA', 'CONVERTIDA'] },
]
const matches = (state: OperationState, key: string) => key === 'TODOS' || !!filters.find(f => f.key === key)?.states.includes(state)
const visible = computed(() => operations.value.filter(item => matches(item.state, filter.value)))
const labels: Record<OperationState, string> = {
  CERRADO_POR_INCIDENCIA: 'Préstamo cerrado por incidencia · no devuelto',
  POR_RECOGER: 'Reserva · pendiente de recogida', RESERVA_VENCIDA: 'Reserva · vencida sin recoger',
  CANCELADA: 'Reserva cancelada', CONVERTIDA: 'Reserva convertida a préstamo',
  ACTIVO: 'Préstamo activo', VENCIDO: 'Préstamo vencido', DEVUELTO: 'Préstamo devuelto', PROGRAMADO: 'Préstamo programado',
}
// El aviso compartido también se usa en vistas operativas: aquí solo hay un cierre
// pendiente de explicar si el préstamo ya terminó o el registro contradice su estado.
function historyNotice(loan: Loan): string {
  if (loan.status === 'ACTIVO' || loan.status === 'PLANIFICADO')
    return loan.return ? 'Hay una devolución registrada, pero el préstamo aún figura en curso. Consulta con el personal.' : ''
  if (loan.closure) return ''
  if (loan.status === 'CERRADO_POR_INCIDENCIA')
    return 'Este préstamo figura cerrado por incidencia, pero no hay detalles del cierre disponibles. Consulta con el personal si necesitas conocer sus efectos.'
  return loan.return
    ? 'Tu devolución está registrada, pero no hay detalles del cierre disponibles. Consulta con el personal si necesitas conocer sus efectos.'
    : 'Este préstamo figura como devuelto, pero no se muestra la fecha de devolución ni el detalle del cierre. Consulta con el personal.'
}
const readableConsequence: Record<string, string> = {
  LATE: 'Retraso', DAMAGE: 'Daño', LOSS: 'Pérdida', OVERDUE: 'Retraso',
}
const selected = ref<Reservation | null>(null), reason = ref(''), sending = ref(false), error = ref(''), notice = ref('')
function select(item: Reservation) { selected.value = item; reason.value = ''; error.value = '' }
async function cancel() {
  const item = selected.value
  if (!item || sending.value || !sameSession() || pendingMutation('cancel:' + item.id)) return
  if (!inventoryActionAllowed(copies.value[item.copyId]?.compatibility, 'release')) return
  sending.value = true
  error.value = ''
  try {
    await cancelReservation(item.id, reason.value, session.user.id)
    if (!sameSession()) return
    selected.value = null
    notice.value = 'Reserva cancelada.'
    // El DELETE cambia reservas, no préstamos. Conservamos una lectura de
    // préstamos en curso o reciente; si es antigua o falló, volvemos a pedirla.
    await Promise.all([reservations.refresh(), !loans.loading.value && !loans.isFresh(RECENT_READ_MS) ? loans.refresh() : undefined])
  } catch (cause) { if (sameSession()) error.value = operationError(cause) }
  finally { sending.value = false }
}
</script>
<template>
  <p v-if="sessionActive" class="muted history-intro">De la reserva a la devolución, en un solo historial.</p>
  <section v-if="sessionActive" class="panel stack">
    <div class="row history-filters" role="group" aria-label="Filtrar historial">
      <button v-for="option in filters" :key="option.key" type="button" :class="{ primary: filter === option.key }" :aria-pressed="filter === option.key" @click="filter = option.key">
        {{ option.label }} ({{ operations.filter(item => matches(item.state, option.key)).length }})
      </button>
    </div>
    <div aria-label="Carga de reservas"><RemoteState :loading="reservations.loading.value" :error="operationMessage(reservations.error.value, 'No pudimos consultar tus reservas. Vuelve a intentarlo.')" @retry="reservations.refresh" /></div>
    <div aria-label="Carga de préstamos"><RemoteState :loading="loans.loading.value" :error="operationMessage(loans.error.value, 'No pudimos consultar tus préstamos. Vuelve a intentarlo.')" @retry="loans.refresh" /></div>
    <p v-if="reservations.error.value || loans.error.value || reservations.loading.value || loans.loading.value" class="muted">El historial y los contadores estarán completos cuando terminen ambas consultas.</p>
    <p v-if="notice" role="status" class="notice">{{ notice }}</p>
    <p v-if="reservations.data.value && loans.data.value && !operations.length">Aún no tienes reservas ni préstamos. <RouterLink to="/app/catalog">Explora el catálogo</RouterLink>.</p>
    <p v-else-if="reservations.data.value && loans.data.value && !visible.length">No hay operaciones en este estado.</p>
    <div class="history-list">
      <article v-for="item in visible" :key="item.key" class="operation-card">
        <component :is="item.state === 'DEVUELTO' ? CircleCheck : item.state.includes('VENCID') ? TriangleAlert : item.loan ? BookOpen : CalendarClock" :size="22" aria-hidden="true" class="operation-icon" />
        <div class="operation-content">
          <div class="operation-heading"><h2><RouterLink v-if="copies[item.copyId]" :to="'/app/catalog/' + copies[item.copyId]!.recurso.id">{{ copies[item.copyId]!.recurso.nombre }}</RouterLink><span v-else>Recurso de {{ item.loan ? 'préstamo' : 'reserva' }}</span></h2>
            <StatusBadge :tone="item.state.includes('VENCID') ? 'danger' : item.state === 'DEVUELTO' ? 'success' : 'info'">{{ labels[item.state] }}</StatusBadge>
          </div>
          <p v-if="item.loan && item.reservation" class="muted">Originado en tu reserva · recogida <time :datetime="item.reservation.pickedUpAt || item.loan.startsAt">{{ dateTime(item.reservation.pickedUpAt || item.loan.startsAt) }}</time></p>
          <p class="operation-date"><Clock :size="14" aria-hidden="true" />
            <template v-if="item.state === 'POR_RECOGER'">Recoge antes del <time :datetime="item.reservation!.pickupDeadline">{{ dateTime(item.reservation!.pickupDeadline) }}</time></template>
            <template v-else-if="item.loan && ['ACTIVO', 'PROGRAMADO'].includes(item.state)">Devolución límite: <time :datetime="item.loan.endsAt">{{ dateTime(item.loan.endsAt) }}</time></template>
            <template v-else-if="item.state === 'VENCIDO'">Venció el <time :datetime="item.loan!.endsAt">{{ dateTime(item.loan!.endsAt) }}</time></template>
            <template v-else-if="item.state === 'CERRADO_POR_INCIDENCIA' && !item.loan?.closure">Inicio del préstamo: <time :datetime="item.loan!.startsAt">{{ dateTime(item.loan!.startsAt) }}</time></template>
            <template v-else-if="item.state === 'DEVUELTO' && !item.loan?.return">Fecha de devolución no disponible</template>
            <template v-else-if="item.state === 'DEVUELTO' && item.loan?.return">Devuelto el <time :datetime="item.loan.return.returnedAt">{{ dateTime(item.loan.return.returnedAt) }}</time></template>
            <template v-else>{{ item.dateLabel }} <time :datetime="item.relevantAt">{{ dateTime(item.relevantAt) }}</time></template>
          </p>
          <p v-if="item.loan && ['ACTIVO', 'VENCIDO', 'PROGRAMADO'].includes(item.state) && item.loan.startsAt !== item.loan.endsAt" class="muted">{{ item.state === 'PROGRAMADO' ? 'Inicio previsto:' : 'Inicio del préstamo:' }} <time :datetime="item.loan.startsAt">{{ dateTime(item.loan.startsAt) }}</time></p>
          <p v-if="item.state === 'VENCIDO'">Devuelve el recurso cuanto antes.</p>
          <p v-if="item.loan && historyNotice(item.loan)" role="status">{{ historyNotice(item.loan) }}</p>
          <p v-if="item.state === 'CERRADO_POR_INCIDENCIA' && item.loan?.closure">Motivo: {{ item.loan.closure.reason === 'ROBO' ? 'robo' : 'pérdida' }}.</p>
          <details v-if="item.loan?.return?.observation || item.loan?.closure && (item.loan.consequences?.length || item.loan.reward?.effectivePoints || item.loan.closure.inspection?.evidenceIds.length || item.loan.cancelledReservationIds?.length)">
            <summary>{{ !item.loan?.closure ? 'Observación de la devolución' : 'Detalles del cierre' }}</summary>
            <p v-if="item.loan?.return?.observation">Observación: {{ item.loan.return.observation }}</p>
            <ul v-if="item.loan?.consequences?.length"><li v-for="consequence in item.loan.consequences" :key="consequence.violationId">{{ readableConsequence[consequence.kind] ?? 'Consecuencia registrada' }}: {{ consequence.effectivePenaltyTotal }} puntos de descuento<span v-if="consequence.suspensionDays">; suspensión de {{ consequence.suspensionDays }} días</span>.</li></ul>
            <p v-if="item.loan?.reward?.effectivePoints">Recompensa: {{ item.loan.reward.effectivePoints }} puntos de confianza.</p>
            <p v-if="item.loan?.closure?.inspection?.evidenceIds.length">Evidencias de la devolución: {{ item.loan.closure.inspection.evidenceIds.length }}.</p>
            <p v-if="item.loan?.cancelledReservationIds?.length">Reservas canceladas al cerrar: {{ item.loan.cancelledReservationIds.length }}.</p>
          </details>
          <p v-if="item.state === 'RESERVA_VENCIDA'" class="muted">El plazo de recogida terminó. <RouterLink to="/app/personal">Ver mi confianza y sanciones</RouterLink>.</p>
          <details v-if="item.reservation?.cancellationReason"><summary>Motivo de cancelación</summary><p>{{ item.reservation.cancellationReason }}</p></details>
          <p v-if="item.state === 'POR_RECOGER' && inventoryCompatibilityMessage(copies[item.copyId]?.compatibility)" role="status">{{ inventoryCompatibilityMessage(copies[item.copyId]?.compatibility) }}</p>
          <button v-if="item.state === 'POR_RECOGER' && item.reservation?.userId === session.user.id" :disabled="pendingMutation('cancel:' + item.reservation.id) || !inventoryActionAllowed(copies[item.copyId]?.compatibility, 'release')" @click="select(item.reservation)">Cancelar reserva</button>
          <p v-if="item.reservation && pendingMutation('cancel:' + item.reservation.id)" role="status">Cancelación pendiente de verificar. No se reenviará; consulta con el personal.</p>
        </div>
      </article>
    </div>
  </section>
  <ModalDialog v-if="sessionActive && selected" title="Cancelar reserva" :subtitle="copies[selected.copyId]?.recurso.nombre" compact :busy="sending" @close="selected = null">
    <form class="stack" @submit.prevent="cancel"><p>Se liberará tu reserva de este recurso.</p><label>Motivo opcional<textarea v-model="reason" maxlength="500" /></label>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <p v-if="pendingMutation('cancel:' + selected.id) && !sending" role="status">Resultado incierto. No repitas el envío; verifica el estado con el personal.</p>
      <div class="row"><button type="button" :disabled="sending" @click="selected = null">Cerrar</button><button class="primary" :disabled="sending || pendingMutation('cancel:' + selected.id) || !inventoryActionAllowed(copies[selected.copyId]?.compatibility, 'release')">{{ sending ? 'Cancelando…' : 'Confirmar cancelación' }}</button></div>
    </form>
  </ModalDialog>
</template>
<style scoped>
.history-intro { margin: 0 0 24px; font-size: 14px; }
.history-filters { flex-wrap: wrap; }
.history-filters button { font-size: 13px; }
.history-list { display: grid; gap: 12px; }
.operation-card { display: flex; gap: 14px; padding: 18px; border: 1px solid #e2e8f0; border-radius: 12px; background: white; }
.operation-icon { flex-shrink: 0; color: #1e40af; margin-top: 2px; }
.operation-content { min-width: 0; flex: 1; overflow-wrap: anywhere; font-size: 13px; }
.operation-content > * + * { margin-top: 8px; }
.operation-heading { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; align-items: start; }
.operation-heading h2 { font-size: 15px; margin: 0; }
.operation-heading a { color: #1e3a5f; text-decoration: none; }
.operation-date { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; color: #475569; }
summary { cursor: pointer; color: #475569; }
@media (max-width: 639px) { .operation-card { padding: 12px; gap: 10px; } .operation-heading { flex-direction: column; } }
</style>
