<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowLeft, CircleHelp, Clock } from '@lucide/vue'
import { durationLabel, getAccessories, getCopies, getResource } from '../api/inventory-api'
import { RECENT_READ_MS, useRemote } from '../../../shared/composables/useRemote'
import RemoteState from '../../../shared/components/RemoteState.vue'
import ResourceHistory from '../../loans/components/ResourceHistory.vue'
import ReservationDialog from '../../loans/components/ReservationDialog.vue'
import { useSessionContext } from '../../auth/useSessionContext'
import { isStaff } from '../../auth/access-policy'
import { catalogDestination } from '../catalog-query'
import { listReservations } from '../../loans/api/reservations-api'
import { validLoan } from '../../loans/api/loan-contracts'
import { getHistory } from '../../users/api/student-api'
import { ApiError } from '../../../shared/api/client'
import { isCopyEligibleForLoan } from '../api/copy-contracts'
import { availabilityLabel, availabilityNotice, copyCondition, copyStatus, exampleCount, stockBreakdown } from '../inventory-presentation'
const reserving = ref(false)
const reservationChanged = ref(false)
const context = useSessionContext()
const { active: sessionActive, isCurrent: sameSession } = context
const session = context.session!
const route = useRoute()
const id = computed(() => String(route.params.resourceId))
const resource = useRemote((signal) => getResource(id.value, signal), id, true, {
  capabilityMessage: 'La disponibilidad del recurso no se puede comprobar en este momento.',
}, context)
const copies = useRemote((signal) => getCopies(id.value, signal), id, true, {
  capabilityMessage: 'Los ejemplares de este recurso no se pueden consultar en este momento.',
}, context)
const accessories = useRemote((signal) => getAccessories(id.value, signal), id, true, {
  capabilityMessage: 'Las partes y accesorios no se pueden consultar en este momento.',
}, context)
// Keep the heading, independent sections and staff history mounted during a recheck.
// The snapshot is never used to enable a reservation or present stale availability as current.
const lastResource = shallowRef(resource.data.value)
watch(resource.data, value => { if (value) lastResource.value = value }, { flush: 'sync' })
const detail = computed(() => lastResource.value?.id === id.value ? lastResource.value : null)
const verifiedCount = computed(() => resource.data.value?.compatibility?.capabilities.verifiedAvailability ? resource.data.value.availableCopies : null)
const staff = !!session && isStaff(session.user.role)
const userDetail = session?.user.role === 'USUARIO'
const backHintDismissed = ref(false)
const currentResource = resource.data
// The server can count physically eligible copies even when circulation is closed for the resource/category.
const circulationClosed = computed(() => currentResource.value?.activo === false ||
  (currentResource.value?.available === false && (verifiedCount.value ?? 0) > 0))
const stockFields = [
  { key: 'libres', label: 'Libres' },
  { key: 'prestados', label: 'Prestados' },
  { key: 'reservados', label: 'Reservados' },
  { key: 'retenidos', label: 'Retenidos' },
] as const
const currentOperation = useRemote(async (signal) => {
  const [reservations, loans] = await Promise.all([
    listReservations({ userId: session.user.id, status: 'CONFIRMADA', page: '1', limit: '1' }, signal, context.key),
    getHistory(session.user.id, signal, context.key),
  ])
  if (!Array.isArray(loans) || loans.some((loan) => !validLoan(loan) || loan.userId !== session.user.id))
    throw new ApiError('No se pudo confirmar el estado de tus préstamos.', 0)
  return {
    reservation: reservations.total > 0,
    loan: loans.some((loan) => loan.status === 'ACTIVO' || loan.status === 'PLANIFICADO'),
  }
}, id, true, undefined, context)
const reservationBlockedMessage = computed(() => {
  if (resource.loading.value || copies.loading.value) return 'Comprobando los ejemplares para la reserva…'
  if (resource.error.value || copies.error.value) return 'No se pudo comprobar la disponibilidad para reservar.'
  if (!resource.data.value?.compatibility?.capabilities.verifiedAvailability) return availabilityNotice(resource.data.value?.compatibility) || 'La disponibilidad no se puede verificar. No se admiten reservas.'
  if (resource.data.value.available !== true) return 'Este recurso no admite nuevas reservas en este momento.'
  if (!copies.data.value?.some(isCopyEligibleForLoan)) return 'No hay ejemplares habilitados para nuevas reservas.'
  if (currentOperation.loading.value) return 'Consultando tus reservas y préstamos…'
  if (currentOperation.error.value || !currentOperation.data.value) return 'No pudimos comprobar tus reservas y préstamos.'
  if (session.user.userType === 'ESTUDIANTE' && currentOperation.data.value.reservation) return 'Ya tienes una reserva activa.'
  if (session.user.userType === 'ESTUDIANTE' && currentOperation.data.value.loan) return 'Ya tienes un préstamo activo o pendiente de entrega.'
  return ''
})
const canReserve = computed(() => !reservationChanged.value && !reservationBlockedMessage.value && resource.data.value?.available === true && resource.data.value.compatibility?.capabilities.verifiedAvailability === true
  && !resource.loading.value && !resource.error.value && !copies.loading.value && !copies.error.value
  && !!copies.data.value?.some(isCopyEligibleForLoan))
const reservationTrigger = shallowRef<HTMLElement | null>(null)
async function openReservation(event: MouseEvent) {
  if (reserving.value || !canReserve.value || !sameSession()) return
  const trigger = event.currentTarget as HTMLElement
  const currentId = id.value
  if (!currentOperation.isFresh(RECENT_READ_MS)) await currentOperation.refresh()
  if (id.value === currentId && sameSession() && canReserve.value) {
    reservationTrigger.value = trigger
    reserving.value = true
  }
}
let leftView = false
let deferredStockCheck = false
function refreshStock() {
  if (!detail.value) return
  if (!resource.loading.value) void resource.refresh()
  if (!copies.loading.value) void copies.refresh()
}
function onBlur() { leftView = true }
function onReturn() {
  if (!leftView || document.hidden) return
  leftView = false
  if (!sameSession()) return
  if (!currentOperation.loading.value) void currentOperation.refresh()
  // Keep the open form's options stable. Check stock once when it closes instead.
  if (reserving.value) deferredStockCheck = true
  else refreshStock()
}
function onVisibilityChange() {
  if (document.hidden) leftView = true
  else onReturn()
}
onMounted(() => {
  leftView = document.hidden
  window.addEventListener('blur', onBlur)
  window.addEventListener('focus', onReturn)
  document.addEventListener('visibilitychange', onVisibilityChange)
})
onBeforeUnmount(() => {
  window.removeEventListener('blur', onBlur)
  window.removeEventListener('focus', onReturn)
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
watch(id, () => {
  lastResource.value = null
  reserving.value = false
  reservationChanged.value = false
  deferredStockCheck = false
}, { flush: 'sync' })
function reservationUpdated() {
  // El recibo ya tiene la respuesta del servidor. Si navega desde ahí, el destino
  // lee sus datos. Si se queda, se invalida el detalle una sola vez al cerrar.
  if (reserving.value && sameSession()) reservationChanged.value = true
}
function closeReservation() {
  reserving.value = false
  if (!sameSession()) return
  if (reservationChanged.value) {
    reservationChanged.value = false
    // No reutilizar una lectura que pudo haber empezado antes de la escritura.
    void currentOperation.refresh()
    void copies.refresh()
    void resource.refresh()
  } else if (deferredStockCheck) refreshStock()
  deferredStockCheck = false
}
</script>
<template>
  <RouterLink v-if="sessionActive && (!userDetail || !detail || resource.status.value === 404)" class="back-link" :class="{ 'user-back-link': userDetail }"
    :to="catalogDestination(route.query, route.query.origin === 'management' && session.user.role === 'ADMINISTRADOR')">
    <template v-if="userDetail"><span aria-hidden="true">←</span> Volver al catálogo</template>
    <template v-else>← {{ route.query.origin === 'management' && session.user.role === 'ADMINISTRADOR' ? 'Volver al inventario' : 'Volver al catálogo' }}</template>
  </RouterLink>
  <template v-if="!sessionActive" />
  <section v-else-if="resource.status.value === 404" class="panel">
    <h1>Recurso no encontrado</h1>
    <p>Puede haber sido retirado del catálogo.</p>
  </section>
  <template v-else-if="!detail">
    <h1 class="sr-only">Detalle del recurso</h1>
    <RemoteState :loading="resource.loading.value" :error="resource.error.value" @retry="resource.refresh" />
  </template>
  <template v-else>
    <header v-if="userDetail" class="resource-heading resource-user-heading">
      <RouterLink class="back-link user-back-link user-back-icon" :to="catalogDestination(route.query, false)" aria-label="Volver al catálogo"
        @keydown.esc="backHintDismissed = true" @blur="backHintDismissed = false" @pointerleave="backHintDismissed = false">
        <ArrowLeft :size="20" aria-hidden="true" />
        <span v-if="!backHintDismissed" class="user-back-hint" aria-hidden="true">Volver al catálogo</span>
      </RouterLink>
      <div class="user-heading-copy">
        <h1>{{ detail.nombre }}</h1>
        <div class="user-heading-meta">
          <span class="resource-category">{{ detail.categoria?.nombre || 'Categoría no disponible' }}</span>
          <span class="user-loan-duration">
            <Clock :size="15" aria-hidden="true" />
            <span>Préstamo máximo: {{ detail.categoria ? durationLabel({ ...detail.categoria, tiempoMaximoPrestamoHoras: detail.loanPolicy.effectiveDurationHours }) : 'sin verificar' }}<template v-if="detail.categoria && detail.loanPolicy.source === 'RESOURCE'"> para este recurso</template></span>
          </span>
        </div>
      </div>
    </header>
    <header v-else class="resource-heading">
      <h1>{{ detail.nombre }}</h1>
      <span class="resource-category">{{ detail.categoria?.nombre || 'Categoría no disponible' }}</span>
    </header>
    <div class="detail-columns" :class="{ 'user-columns': userDetail }">
      <section class="panel detail-panel availability-panel" :class="{ 'user-availability': userDetail }" aria-labelledby="availability-title">
        <h2 id="availability-title">{{ userDetail ? 'Disponibilidad' : 'Disponibilidad actual' }}</h2>
        <RemoteState :loading="resource.loading.value" :error="resource.error.value" @retry="resource.refresh">
          <template v-if="userDetail && currentResource">
            <p v-if="circulationClosed" class="user-availability-status">No disponible para reservar</p>
            <p v-else-if="verifiedCount === null" class="user-availability-status">{{ availabilityLabel(verifiedCount) }}</p>
            <p v-else class="user-availability-count" :class="{ positive: verifiedCount > 0 }">
              <strong>{{ verifiedCount }}</strong>
              <span>{{ verifiedCount === 1 ? 'ejemplar disponible' : 'ejemplares disponibles' }}</span>
            </p>
            <p v-if="currentResource.totalCopies !== null" class="muted">{{ exampleCount(currentResource.totalCopies) }} en inventario</p>
            <meter v-if="!circulationClosed && verifiedCount !== null && currentResource.totalCopies !== null && currentResource.totalCopies > 0 && verifiedCount <= currentResource.totalCopies"
              class="user-availability-meter" :max="currentResource.totalCopies" :value="verifiedCount" aria-label="Ejemplares disponibles respecto al total en inventario" />
          </template>
          <p v-else-if="resource.data.value" class="availability-summary" :class="{ positive: (verifiedCount ?? 0) > 0 }">
            {{ availabilityLabel(verifiedCount) }}<span v-if="verifiedCount !== null && detail.totalCopies !== null" class="muted"> · {{ exampleCount(detail.totalCopies) }} en inventario</span>
          </p>
        </RemoteState>
        <button class="primary" :disabled="!canReserve" :aria-describedby="reservationBlockedMessage ? 'reservation-blocked-status' : undefined" @click="openReservation">Reservar ejemplar</button>
        <p v-if="reservationBlockedMessage" id="reservation-blocked-status" class="reservation-reason" role="status">
          {{ userDetail && currentResource?.activo === false && verifiedCount !== null && !copies.loading.value && !copies.error.value
            ? 'Este recurso está inactivo y no admite reservas.' : reservationBlockedMessage }}
        </p>
        <button v-if="currentOperation.error.value && !resource.error.value && !copies.error.value" type="button" @click="currentOperation.refresh">Reintentar consulta de reservas y préstamos</button>
        <div v-if="userDetail && currentResource?.registeredStock" class="user-stock">
          <div class="user-stock-heading">
            <h3>Estado del inventario</h3>
            <details class="user-stock-help">
              <summary aria-label="Cómo interpretar el estado del inventario"><CircleHelp :size="17" aria-hidden="true" /></summary>
              <p class="muted">Un ejemplar libre no siempre se puede reservar.</p>
            </details>
          </div>
          <dl class="user-stock-counts">
            <div v-for="field in stockFields" :key="field.key">
              <dt>{{ field.label }}</dt>
              <dd>{{ currentResource.registeredStock[field.key] }}</dd>
            </div>
          </dl>
          <p v-if="verifiedCount === null" class="muted">El inventario no confirma cuántos ejemplares se pueden reservar.</p>
        </div>
        <p v-else-if="userDetail && currentResource && verifiedCount === null && currentResource.totalCopies !== null" class="muted">El total en inventario no indica cuántos ejemplares se pueden reservar.</p>
      </section>
      <div class="resource-content" :class="{ 'user-content': userDetail }">
        <section class="panel detail-panel resource-facts" :class="{ 'user-facts': userDetail }" aria-labelledby="description-title">
          <h2 id="description-title">Descripción</h2>
          <p :class="{ 'resource-description': userDetail }">{{ detail.descripcion || 'Sin descripción registrada.' }}</p>
          <p v-if="!userDetail && detail.categoria" class="muted"><strong>Duración máxima:</strong> {{ durationLabel({ ...detail.categoria, tiempoMaximoPrestamoHoras: detail.loanPolicy.effectiveDurationHours }) }}<span v-if="detail.loanPolicy.source === 'RESOURCE'"> para este recurso</span></p>
          <div class="accessories">
            <h3>Partes y accesorios</h3>
            <RemoteState :loading="accessories.loading.value" :error="accessories.error.value" @retry="accessories.refresh">
              <ul v-if="accessories.data.value?.items.length" class="accessory-list"><li v-for="part in accessories.data.value.items" :key="part.id">{{ part.nombre }}</li></ul>
              <p v-else class="muted">{{ userDetail ? accessories.data.value ? 'No incluye partes ni accesorios.' : 'Partes y accesorios sin verificar.' : 'No hay accesorios registrados.' }}</p>
            </RemoteState>
          </div>
        </section>
        <section class="panel detail-panel copy-panel" :class="{ 'user-copies': userDetail }" aria-labelledby="copies-title">
          <h2 id="copies-title">Ejemplares</h2>
          <p v-if="!userDetail && verifiedCount === null && resource.data.value && resource.data.value.totalCopies !== null" class="muted">{{ exampleCount(resource.data.value.totalCopies) }} en inventario. Esta cifra no indica cuántos se pueden prestar.</p>
          <p v-if="staff && resource.data.value?.registeredStock" class="muted">{{ stockBreakdown(resource.data.value.registeredStock) }}. Un ejemplar libre registrado no siempre se puede prestar.</p>
          <RemoteState :loading="copies.loading.value" :error="copies.error.value" @retry="copies.refresh">
            <ul v-if="copies.data.value?.length" class="copy-list">
              <li v-for="copy in copies.data.value" :key="copy.id">
                <div class="copy-heading"><strong>{{ copy.codigoInventario }}</strong><span class="badge">{{ userDetail && copy.estado === 'DISPONIBLE' ? 'Libre' : copyStatus(copy) }}</span></div>
                <p class="muted">Condición: {{ copyCondition(copy) }}<span v-if="copy.habilitado !== true"> · {{ copy.habilitado === false ? 'Deshabilitado' : 'Habilitación sin verificar' }}</span></p>
              </li>
            </ul>
            <p v-else class="muted">No hay ejemplares registrados.</p>
          </RemoteState>
        </section>
      </div>
    </div>
    <div v-if="staff" class="resource-history-slot">
      <ResourceHistory :key="id + '-history'" :resource-id="id" />
    </div>
    <ReservationDialog
      v-if="reserving"
      :key="id"
      :copies="copies.data.value ?? []"
      :resource-name="detail.nombre"
      :category-name="detail.categoria?.nombre"
      :catalog-to="catalogDestination(route.query, false)"
      :return-focus="reservationTrigger"
      @close="closeReservation"
      @created="reservationUpdated"
    />
  </template>
</template>
<style scoped>
.back-link { display: inline-flex; align-items: center; min-height: 36px; margin-bottom: 8px; font-size: 14px; font-weight: 600; color: #64748b; text-decoration: none; }
.back-link:hover { text-decoration: underline; }
.resource-heading { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px; margin-bottom: 14px; }
.resource-heading h1 { max-inline-size: 100%; margin: 0; font-size: clamp(1.5rem, 2.5vw, 2rem); line-height: 1.2; overflow-wrap: anywhere; }
.resource-category { background: #e2e8f0; color: #475569; padding: 4px 10px; border-radius: 99px; font-size: 12px; font-weight: 700; }
.detail-columns { display: grid; grid-template-columns: minmax(250px, 1fr) minmax(0, 1.35fr); gap: 12px; align-items: stretch; }
.resource-content { display: contents; }
.copy-panel { grid-column: 1 / -1; }
.detail-panel { display: grid; align-content: start; gap: 8px; min-width: 0; margin: 0; padding: 16px; overflow-wrap: anywhere; }
.detail-panel :is(h2,h3,p,ul) { margin: 0; }
.detail-panel h2 { font-size: 1rem; }
.detail-panel p { font-size: .875rem; line-height: 1.5; max-width: 68ch; }
.accessories { border-top: 1px solid #e2e8f0; margin-top: 2px; padding-top: 8px; }
.accessories h3 { margin-bottom: 6px; font-size: .875rem; }
.accessory-list { display: flex; flex-wrap: wrap; gap: 6px 26px; list-style: disc; padding: 0 0 0 16px; font-size: .875rem; }
.availability-panel .availability-summary { font-size: 1.125rem; font-weight: 700; }
.availability-summary.positive { color: #047857; }
.availability-summary span { font-size: .875rem; font-weight: 400; }
.availability-panel > button { justify-self: start; min-height: 44px; }
.reservation-reason { color: #475569; }
.copy-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 8px; list-style: none; padding: 0; }
.copy-list li { min-width: 0; padding: 8px 10px; border: 1px solid #e2e8f0; border-radius: 8px; font-size: .875rem; background: #f8fafc; }
.copy-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-bottom: 2px; }
.resource-history-slot { margin-top: 16px; }
@media (max-width: 767px) { .detail-columns { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 600px) {
  .resource-heading { align-items: start; flex-direction: column; }
  .availability-panel > button { justify-self: stretch; }
  .copy-panel, .detail-panel { padding: 12px; }
}

.user-back-link { gap: 7px; min-height: 44px; margin-bottom: 6px; color: #1e3a5f; }
.user-back-link:focus-visible { outline: 2px solid #1e3a5f; outline-offset: 3px; border-radius: 4px; }
/* Use the scroll container's real inset only when this loaded user heading is present. */
:global(#app-content:has(> .resource-user-heading)) { padding-top: 22px; }
.resource-user-heading { display: grid; grid-template-columns: 44px minmax(0, 1fr); align-items: start; gap: 12px; margin-bottom: 18px; }
.user-back-icon { position: relative; justify-content: center; block-size: 44px; margin: 0; border: 1px solid #dbe2ea; border-radius: 8px; background: white; }
.user-back-icon:hover { background: #f8fafc; }
.user-back-icon:focus-visible { border-radius: 8px; }
.user-back-hint { display: none; position: absolute; z-index: 1; inset-block-start: 100%; inset-inline-start: 0; width: max-content; padding: 4px 8px; border-radius: 6px; background: #1e3a5f; color: white; font-size: .75rem; }
.user-back-icon:is(:hover, :focus-visible) .user-back-hint { display: block; }
.user-heading-copy { display: grid; min-width: 0; gap: 6px; }
.resource-user-heading h1 { color: #1e3a5f; font-size: clamp(1.375rem, 2.65vw, 1.875rem); }
.user-heading-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.user-heading-meta .resource-category { max-width: 100%; overflow-wrap: anywhere; }
.user-loan-duration { display: inline-flex; align-items: baseline; gap: 6px; min-width: 0; color: #475569; font-size: .8125rem; overflow-wrap: anywhere; }
.user-loan-duration svg { align-self: start; margin-top: 1px; }
.user-columns {
  /* Availability stays first in reading/tab order, and above the description on narrow screens. */
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  grid-template-areas: 'content availability';
  align-items: start;
  gap: 18px;
}
.user-content { grid-area: content; display: grid; gap: inherit; min-width: 0; }
.detail-panel:is(.user-availability, .user-facts, .user-copies) { padding: clamp(16px, 2vw, 24px); gap: 10px; }
.detail-panel:is(.user-availability, .user-facts, .user-copies) h2 { color: #1e3a5f; font-size: 1.125rem; }
.user-facts .resource-description { white-space: pre-wrap; font-size: .9375rem; line-height: 1.65; }
.user-facts .accessories { padding-top: 14px; margin-top: 4px; }
.user-facts .accessories h3, .user-stock h3 { font-size: .875rem; font-weight: 700; color: #1e293b; }
.user-availability { grid-area: availability; }
.user-availability .user-availability-count { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 9px; font-weight: 600; }
.user-availability-count strong { font-size: 2.5rem; line-height: 1; font-variant-numeric: tabular-nums; }
.user-availability-count.positive { color: #047857; }
.user-availability .user-availability-status { font-size: 1rem; font-weight: 700; }
.user-availability-meter { display: block; width: 100%; height: 6px; border: 0; border-radius: 4px; background: #e2e8f0; }
.user-availability-meter::-webkit-meter-bar { height: 6px; border: 0; background: #e2e8f0; }
.user-availability-meter::-webkit-meter-optimum-value { border-radius: 4px; background: #047857; }
.user-availability-meter::-moz-meter-bar { border-radius: 4px; background: #047857; }
.user-availability > button { justify-self: stretch; }
.user-availability > button.primary { margin-top: 4px; font-weight: 600; }
.user-stock { display: grid; gap: 4px; border-top: 1px solid #e2e8f0; margin-top: 4px; padding-top: 8px; }
.user-stock-heading { display: grid; }
.user-stock-heading > * { grid-area: 1 / 1; }
.user-stock-heading h3 { align-self: start; padding: 7px 36px 7px 0; }
.user-stock-help summary { display: grid; place-items: center; width: 32px; height: 32px; margin-inline-start: auto; border-radius: 6px; color: #475569; cursor: pointer; list-style: none; }
.user-stock-help summary::-webkit-details-marker { display: none; }
.user-stock-help summary:hover { background: #f1f5f9; }
.user-stock-help p { padding: 6px 0; }
.user-stock-counts { display: grid; margin: 0; }
.user-stock-counts > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 12px; padding: 4px 0; font-size: .875rem; }
.user-stock-counts dt { color: #475569; }
.user-stock-counts dd { margin: 0; font-weight: 700; font-variant-numeric: tabular-nums; }
.user-copies .copy-list { grid-template-columns: minmax(0, 1fr); }
.user-copies .copy-list li { display: grid; grid-template-columns: minmax(0, 1fr) fit-content(45%); grid-template-areas: 'code status' 'condition status'; align-items: center; gap: 2px 12px; padding: 8px 12px; }
.user-copies .copy-heading { display: contents; }
.user-copies .copy-heading strong { grid-area: code; }
.user-copies .copy-heading .badge { grid-area: status; justify-self: end; background: #f1f5f9; color: #334155; }
.user-copies .copy-list p { grid-area: condition; font-size: .8125rem; }
@media (max-width: 767px) {
  .user-columns { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'availability' 'content'; }
}
@media (max-width: 600px) {
  .resource-user-heading { margin-bottom: 14px; }
  .user-columns { gap: 14px; }
}
</style>
