<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { getActiveLoans, getOverdueLoans, type Loan } from '../api/loans-api'
import { getSession } from '../../auth/api/auth-api'
import { useSessionContext } from '../../auth/useSessionContext'
import { ArrowLeftRight, CalendarDays, Check, ClockAlert } from '@lucide/vue'
import { useCopyDetails } from '../../inventory/useCopyDetails'
import { useUserDetails } from '../../users/useUserDetails'
import { RECENT_READ_MS, useRemote } from '../../../shared/composables/useRemote'
import { loanStatusLabel, operationMessage } from '../operation-presentation'
import RemoteState from '../../../shared/components/RemoteState.vue'
import ReturnLoanDialog from '../components/ReturnLoanDialog.vue'
import CloseIncidentDialog from '../components/CloseIncidentDialog.vue'
import ReservationsPanel from '../components/ReservationsPanel.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { dateTime } from '../../../shared/format'

const active = useRemote(getActiveLoans)
const overdue = useRemote(getOverdueLoans)
const tab = ref<'active' | 'overdue' | 'pickups'>('active')
const sessionContext = useSessionContext()
const pickupTotal = ref<number | null>(null)
watch(sessionContext.active, active => { if (!active) pickupTotal.value = null })
const current = computed(() => (tab.value === 'active' ? active : overdue))
const selected = ref<Loan | null>(null)
const incidentLoan = ref<Loan | null>(null)
const selectedLabel = ref('')
const selectedHolder = ref('')
const incidentLabel = ref('')
let pickupRefreshSession: string | undefined
function selectTab(next: typeof tab.value) {
  if (tab.value === next) return
  const justPickedUp = next === 'active' && tab.value === 'pickups' && pickupRefreshSession === JSON.stringify(getSession())
  pickupRefreshSession = undefined
  tab.value = next
  // Ambas listas se consultan al entrar para mantener sus conteos; al volver se revalida
  // solo la lista visible. El panel de entregas se monta al seleccionarlo.
  const list = next === 'active' ? active : next === 'overdue' ? overdue : null
  if (!list || list.loading.value) return
  // La recogida ya ordenó una lectura de Activos. No repetirla al seguir el aviso.
  if (!justPickedUp || !list.isFresh(RECENT_READ_MS)) void list.refresh()
}
function selectLoan(loan: Loan) {
  selectedLabel.value = copyLabel(loan)
  selectedHolder.value = holderName(loan)
  selected.value = loan
  notice.value = ''
}
function selectIncident(loan: Loan) {
  incidentLabel.value = copyLabel(loan) || 'Datos del ejemplar no disponibles'
  incidentLoan.value = loan
}
const notice = ref('')
const copies = useCopyDetails(() => [...(active.data.value ?? []), ...(overdue.data.value ?? [])], { revalidateOnChange: true })
const users = useUserDetails(() => [...(active.data.value ?? []), ...(overdue.data.value ?? [])])
function refreshLoans() {
  void active.refresh()
  void overdue.refresh()
}
function refreshAfterPickup() {
  pickupRefreshSession = JSON.stringify(getSession())
  refreshLoans()
}
function success() {
  notice.value = 'Cierre confirmado. El resultado y sus consecuencias están disponibles en el diálogo.'
  refreshLoans()
}
const date = dateTime
const isLate = (loan: Loan) => new Date(loan.endsAt).getTime() < Date.now()
const holderName = (loan: Loan) => users.value[loan.userId]?.name?.trim() ?? ''
const copyLabel = (loan: Loan) =>
  copies.value[loan.copyId]
    ? `${copies.value[loan.copyId]!.recurso.nombre} · ${copies.value[loan.copyId]!.codigoInventario}`
    : ''
// Completa el contexto con la caché de la fila y consérvalo al retirarla tras el cierre.
watch(() => selected.value ? { copy: copyLabel(selected.value), holder: holderName(selected.value) } : null, context => {
  if (context?.copy && !selectedLabel.value) selectedLabel.value = context.copy
  if (context?.holder && !selectedHolder.value) selectedHolder.value = context.holder
})
let away = false
function markAway() { away = true }
function revalidateOnReturn() {
  if (!away || document.hidden) return
  away = false
  if (selected.value || incidentLoan.value || active.loading.value || overdue.loading.value) return
  void active.refresh()
  void overdue.refresh()
}
function visibilityChanged() {
  if (document.hidden) markAway()
  else revalidateOnReturn()
}
onMounted(() => {
  window.addEventListener('blur', markAway)
  window.addEventListener('focus', revalidateOnReturn)
  document.addEventListener('visibilitychange', visibilityChanged)
})
onScopeDispose(() => {
  window.removeEventListener('blur', markAway)
  window.removeEventListener('focus', revalidateOnReturn)
  document.removeEventListener('visibilitychange', visibilityChanged)
})
</script>
<template>
  <section class="operator-page">
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <div class="operator-tabs" role="group" aria-label="Tipo de préstamos">
    <button :aria-pressed="tab === 'active'" @click="selectTab('active')">
      <ArrowLeftRight :size="16" aria-hidden="true" /><span>Activos · {{ active.data.value?.length ?? '—' }}</span></button
    ><button class="overdue-tab" :aria-pressed="tab === 'overdue'" @click="selectTab('overdue')">
      <ClockAlert :size="16" aria-hidden="true" /><span>En mora · {{ overdue.data.value?.length ?? '—' }}</span></button
    ><button :aria-pressed="tab === 'pickups'" @click="selectTab('pickups')"><CalendarDays :size="16" aria-hidden="true" /><span>Entregas de reservas · {{ pickupTotal ?? '—' }}</span></button>
  </div>
  <div v-if="tab === 'pickups'" data-reservations-panel>
    <ReservationsPanel staff @changed="refreshAfterPickup" @total="pickupTotal = sessionContext.isCurrent() ? $event : null" />
  </div>
  <p v-if="tab !== 'pickups' && (tab === 'active' ? overdue.error.value : active.error.value)" class="error" role="alert">
    La otra lista no pudo cargarse. Selecciónala para consultar el error y reintentar.
  </p>
  <RemoteState
    v-if="tab !== 'pickups'"
    :loading="current.loading.value"
    :error="operationMessage(current.error.value, 'No pudimos consultar los préstamos. Vuelve a intentarlo.')"
    @retry="current.refresh"
  >
    <p v-if="current.data.value?.length === 0" class="panel operator-empty">
      No hay préstamos {{ tab === 'active' ? 'activos' : 'vencidos' }}.
    </p>
    <div class="operator-loans">
      <article v-for="loan in current.data.value" :key="loan.id" class="panel loan-card" :class="{ overdue: isLate(loan) }">
        <div class="loan-card-heading"><h2>{{ holderName(loan) || 'Datos del titular no disponibles' }}</h2></div>
        <div class="loan-resource-summary"><p class="loan-resource">{{ copies[loan.copyId]?.recurso.nombre || 'Datos del recurso no disponibles' }}</p>
        <p class="loan-code">{{ copies[loan.copyId]?.codigoInventario || 'Datos del ejemplar no disponibles' }}</p></div>
        <dl class="loan-deadline"><dt>Límite</dt><dd>{{ date(loan.endsAt) }}</dd></dl>
        <StatusBadge class="loan-status" :tone="isLate(loan) ? 'danger' : 'info'">{{ isLate(loan) ? 'En mora' : loanStatusLabel[loan.status] }}</StatusBadge>
        <div class="loan-actions">
          <button class="receive-loan" @click="selectLoan(loan)"><Check :size="16" aria-hidden="true" />Registrar devolución</button>
          <button type="button" @click="selectIncident(loan)">Cerrar por pérdida o robo</button>
        </div>
        <details class="loan-details"><summary>Detalles del préstamo</summary><p>Inicio: {{ date(loan.startsAt) }}</p>
        <RouterLink
          v-if="copies[loan.copyId]"
          :to="'/app/catalog/' + copies[loan.copyId]!.recurso.id"
          >Ver recurso y disponibilidad</RouterLink
        >
        </details>
      </article>
    </div>
  </RemoteState>
  <ReturnLoanDialog
    v-if="selected"
    :loan="selected"
    :copy-label="selectedLabel"
    :holder-name="selectedHolder"
    :compatibility="copies[selected.copyId]?.compatibility"
    @close="selected = null"
    @success="success"
  />
  <CloseIncidentDialog v-if="incidentLoan" :loan="incidentLoan" :copy-label="incidentLabel" :compatibility="copies[incidentLoan.copyId]?.compatibility" @close="incidentLoan = null" @changed="success" />
  </section>
</template>
<style scoped>
.operator-tabs { display: flex; gap: 8px; overflow-x: auto; max-width: 100%; border-bottom: 1px solid #e2e8f0; margin-bottom: 28px; padding: 0 0 1px; }
.application .operator-tabs button { display: inline-flex; align-items: center; justify-content: center; gap: 8px; flex-shrink: 0; border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: transparent; color: #64748b; padding: 16px 24px; font-size: 14px; font-weight: 700; white-space: nowrap; }
.operator-tabs svg { flex: none; }
.application .operator-tabs [aria-pressed='true'] { border-color: #1e3a5f; color: #1e3a5f; }
.application .operator-tabs .overdue-tab[aria-pressed='true'] { color: #dc2626; border-color: #dc2626; }
.application .operator-tabs button:not([aria-pressed='true']):hover { background: #f1f5f9; }
.operator-loans { display: grid; gap: 10px; }
.application .loan-card { display: grid; grid-template-columns: minmax(140px, 1.15fr) minmax(150px, 1.4fr) minmax(140px, 1fr) auto minmax(185px, auto); align-items: center; gap: 8px 18px; padding: 16px 20px; border-radius: 12px; margin: 0; min-width: 0; box-shadow: 0 1px 2px #0f172a0d; }
.application .loan-card.overdue { border-color: #fca5a5; background: #fef2f24d; }
.application .loan-card-heading h2 { font-size: 15px; line-height: 1.4; margin: 0; overflow-wrap: anywhere; }
.loan-resource { font-size: 14px; font-weight: 700; color: #1e293b; line-height: 1.4; }
.loan-code { font-size: 12px; color: #64748b; margin: 3px 0 0; overflow-wrap: anywhere; }
.loan-deadline { font-size: 13px; }
.loan-deadline dt { font-size: 11px; font-weight: 600; color: #64748b; margin-bottom: 3px; }
.loan-deadline dd { font-weight: 600; line-height: 1.4; }
.overdue .loan-deadline dd { color: #b91c1c; }
.loan-status { justify-self: start; white-space: nowrap; }
.loan-actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.application .loan-actions button { padding: 7px 10px; font-size: 12px; line-height: 1.4; }
.loan-details { grid-column: 1 / -1; font-size: 12px; color: #64748b; line-height: 1.6; }
.loan-details summary { cursor: pointer; width: fit-content; }
.loan-details summary:focus-visible { outline: 2px solid #1e3a5f; outline-offset: 3px; }
.application .receive-loan { display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-weight: 700; border-color: #a7f3d0; color: #047857; background: #ecfdf5; }
.application .receive-loan:hover { background: #d1fae5; }
.application .overdue .receive-loan { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
.application .overdue .receive-loan:hover { background: #fee2e2; }
.operator-empty { padding: 48px; text-align: center; color: #64748b; }
@media (max-width: 1100px) {
 .application .loan-card { grid-template-columns: minmax(0,1fr) auto; gap: 7px 12px; padding: 16px; }
 .loan-card-heading { grid-column: 1; }
 .loan-status { grid-column: 2; grid-row: 1; }
 .loan-resource-summary, .loan-deadline, .loan-actions, .loan-details { grid-column: 1 / -1; }
 .loan-actions { justify-content: stretch; }
 .application .loan-actions button { flex: 1 1 170px; }
}
@media (max-width: 639px) {
 .application .operator-tabs button { border: 1px solid #e2e8f0; border-radius: 12px; min-height: 44px; padding: 8px 14px; font-size: 12px; background: white; }
 .application .operator-tabs [aria-pressed='true'] { background: #1e3a5f; color: white; }
 .application .operator-tabs .overdue-tab[aria-pressed='true'] { background: #fef2f2; }
 .operator-tabs { padding-bottom: 12px; margin-bottom: 16px; }
 .application .loan-card-heading h2 { font-size: 14px; }
 .loan-resource-summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 6px; margin-bottom: 6px; }
 .loan-resource { font-size: 12px; font-weight: 500; color: #475569; }
 .loan-code { margin: 0; font-size: 11px; }
 .loan-deadline :is(dt,dd) { display: inline; font-size: 11px; font-weight: 500; }
 .loan-deadline dt::after { content: ': '; }
 .loan-details { font-size: 11px; }
 .loan-actions { flex-direction: column; }
 .application .loan-actions button { flex: auto; width: 100%; padding: 9px 10px; }
}
@media (max-width: 480px) {
 .operator-tabs { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.25fr); gap: 6px; overflow-x: visible; }
 .application .operator-tabs button { min-width: 0; gap: 5px; white-space: normal; line-height: 1.3; text-align: center; padding: 7px 5px; }
}
</style>
