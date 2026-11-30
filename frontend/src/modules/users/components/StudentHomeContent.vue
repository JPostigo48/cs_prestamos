<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight } from '@lucide/vue'
import { ApiError } from '../../../shared/api/client'
import { validInstant } from '../../../shared/api/calendar'
import { useRemote } from '../../../shared/composables/useRemote'
import { dateTime } from '../../../shared/format'
import RemoteState from '../../../shared/components/RemoteState.vue'
import { categoryAvailability, getGlobalAvailability, getCategories } from '../../inventory/api/inventory-api'
import CategoryIcon from '../../inventory/components/CategoryIcon.vue'
import { availabilityLabel } from '../../inventory/inventory-presentation'
import { useCopyDetails } from '../../inventory/useCopyDetails'
import { listReservations } from '../../loans/api/reservations-api'
import { parseLoans } from '../../loans/api/loan-contracts'
import { getHistory } from '../api/student-api'
import { readError, reservationSummary } from '../student-presentation'

const props = defineProps<{ userId: string }>()
const previewLimit = 2
const historyPath = '/app/history'
const reservations = useRemote(signal => listReservations({
  userId: props.userId, status: 'CONFIRMADA', page: '1', limit: String(previewLimit),
}, signal))
// The personal loan endpoint is not paginated; parse the same contract as Mis reservas y préstamos.
const loans = useRemote(async signal => {
  const items = parseLoans(await getHistory(props.userId, signal))
  if (items.some(loan => loan.userId !== props.userId)) throw new ApiError('Los préstamos no corresponden a tu cuenta.', 403)
  return items
})
const categories = useRemote(signal => getCategories(signal, true))
const availability = useRemote(signal => getGlobalAvailability(signal))
const now = ref(Date.now())
watch(reservations.data, (page, _, onCleanup) => {
  if (!page?.items.length) return
  const deadlines = page.items.map(item => item.pickupDeadline).filter(validInstant).map(Date.parse)
  let timer: ReturnType<typeof setTimeout> | undefined
  function schedule() {
    now.value = Date.now()
    const next = Math.min(...deadlines.filter(deadline => deadline >= now.value))
    if (Number.isFinite(next)) timer = setTimeout(schedule, Math.min(next - now.value + 1, 2_147_483_647))
  }
  schedule()
  onCleanup(() => clearTimeout(timer))
})
const upcoming = computed(() => reservationSummary(reservations.data.value, now.value))
const activeLoans = computed(() => (loans.data.value ?? []).filter(loan => loan.status === 'ACTIVO'))
const hasPlanned = computed(() => loans.data.value?.some(loan => loan.status === 'PLANIFICADO'))
// The history already joins RECOGIDA to the matching loan ID (same owner and copy).
// Do not fetch converted reservations or repeat a programado here as another transaction.
const loanPreview = computed(() => [...activeLoans.value].sort((a, b) => dueOrder(a.endsAt) - dueOrder(b.endsAt)).slice(0, previewLimit))
const copies = useCopyDetails(() => [...upcoming.value.items, ...loanPreview.value])
const categoryStock = computed(() => (categories.data.value ?? []).map(category => ({
  ...category, available: categoryAvailability(availability.data.value, category.id),
})))
const dueOrder = (endsAt: string) => validInstant(endsAt) ? Date.parse(endsAt) : Infinity
const overdue = (endsAt: string) => dueOrder(endsAt) < Date.now()
const copyTitle = (id: string) => copies.value[id]?.recurso?.nombre?.trim() || 'Recurso no disponible'
</script>

<template>
  <div class="home-operations">
    <section class="panel home-summary" aria-labelledby="home-reservations-title">
      <div class="home-summary-heading">
        <h2 id="home-reservations-title">Mis reservas</h2>
        <p v-if="upcoming.count" class="home-count"><strong>{{ upcoming.partial ? 'Al menos ' : '' }}{{ upcoming.count }}</strong> {{ upcoming.confirmed ? (upcoming.count === 1 ? 'confirmada' : 'confirmadas') : 'por recoger' }}</p>
      </div>
      <RemoteState :loading="reservations.loading.value" :error="readError(reservations, 'tus reservas')" @retry="reservations.refresh">
        <p v-if="!upcoming.count" class="muted">{{ upcoming.partial ? 'No se pudo confirmar cuántas quedan por recoger.' : 'No tienes reservas por recoger.' }}</p>
        <ul v-if="upcoming.items.length" class="home-preview">
          <li v-for="reservation in upcoming.items" :key="reservation.id">
            <p class="home-resource">{{ copyTitle(reservation.copyId) }}<span v-if="copies[reservation.copyId]?.codigoInventario" class="muted home-code">{{ copies[reservation.copyId]?.codigoInventario }}</span></p>
            <p v-if="validInstant(reservation.pickupDeadline)" class="muted home-date">Recoge hasta el <time :datetime="reservation.pickupDeadline">{{ dateTime(reservation.pickupDeadline) }}</time></p>
          </li>
        </ul>
        <p v-if="upcoming.expired" class="muted home-expired">Hay reservas cuyo plazo terminó. Consulta su estado en el historial.</p>
      </RemoteState>
      <RouterLink class="home-history-link" :to="historyPath">Ver historial de reservas</RouterLink>
    </section>
    <section class="panel home-summary" aria-labelledby="home-loans-title">
      <div class="home-summary-heading">
        <h2 id="home-loans-title">Mis préstamos</h2>
        <p v-if="activeLoans.length" class="home-count"><strong>{{ activeLoans.length }}</strong> {{ activeLoans.length === 1 ? 'activo' : 'activos' }}</p>
      </div>
      <RemoteState :loading="loans.loading.value" :error="readError(loans, 'tus préstamos')" @retry="loans.refresh">
        <p v-if="!activeLoans.length" class="muted">No tienes préstamos activos.</p>
        <ul v-if="loanPreview.length" class="home-preview">
          <li v-for="loan in loanPreview" :key="loan.id">
            <p class="home-resource">{{ copyTitle(loan.copyId) }}<span v-if="copies[loan.copyId]?.codigoInventario" class="muted home-code">{{ copies[loan.copyId]?.codigoInventario }}</span></p>
            <p v-if="validInstant(loan.endsAt)" class="muted home-date" :class="{ 'home-overdue': overdue(loan.endsAt) }">{{ overdue(loan.endsAt) ? 'Venció el' : 'Devuelve hasta el' }} <time :datetime="loan.endsAt">{{ dateTime(loan.endsAt) }}</time></p>
          </li>
        </ul>
      </RemoteState>
      <RouterLink class="home-history-link" :to="historyPath">{{ hasPlanned ? 'Ver historial y préstamos programados' : 'Ver historial de préstamos' }}</RouterLink>
    </section>
  </div>
  <section class="student-catalog" aria-labelledby="home-catalog-title">
    <div class="student-section-heading"><h2 id="home-catalog-title">Explorar catálogo</h2><RouterLink to="/app/catalog">Ver todo <ArrowRight :size="14" aria-hidden="true" /></RouterLink></div>
    <RemoteState :loading="categories.loading.value" :error="readError(categories, 'las categorías')" @retry="categories.refresh">
      <ul v-if="categoryStock.length" class="category-grid">
        <li v-for="category in categoryStock" :key="category.id" class="category-card">
          <CategoryIcon :name="category.nombre" />
          <h3><RouterLink :to="{ path: '/app/catalog', query: { categoryId: category.id } }">{{ category.nombre }}</RouterLink></h3>
          <p v-if="category.available !== null" class="availability-count">{{ availabilityLabel(category.available) }}</p>
          <p v-else-if="!availability.error.value && !availability.loading.value" class="muted category-resources">Disponibilidad sin confirmar</p>
          <p class="muted category-resources desktop-only">{{ category.resourceCount }} {{ category.resourceCount === 1 ? 'recurso registrado' : 'recursos registrados' }}</p>
        </li>
      </ul>
      <p v-else>No hay categorías registradas.</p>
      <p v-if="categoryStock.length && availability.loading.value" class="availability-state muted" role="status">Consultando disponibilidad…</p>
      <div v-if="categoryStock.length && availability.error.value" class="availability-state">
        <p class="error" role="alert">{{ readError(availability, 'la disponibilidad de los ejemplares') }}</p>
        <button type="button" @click="availability.refresh">Reintentar disponibilidad</button>
      </div>
    </RemoteState>
  </section>
</template>

<style scoped>
.home-operations { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; margin-bottom: 16px; }
.panel.home-summary { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 12px 14px 4px; margin: 0; font-size: 14px; line-height: 1.4; overflow-wrap: anywhere; }
.home-summary-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; }
.home-summary h2 { font-size: 16px; margin: 0; }
.home-count { color: #475569; }
.home-count strong { color: #172b44; font-size: 18px; font-variant-numeric: tabular-nums; }
.home-preview { list-style: none; margin: 0; padding: 0; }
.home-preview > li { border-top: 1px solid #e2e8f0; padding-block: 4px; }
.home-resource { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px; font-weight: 600; }
.home-code { font-size: 12px; font-weight: 400; }
.home-date, .home-expired { font-size: 13px; }
.home-date.home-overdue { color: #991b1b; }
.home-history-link { align-self: flex-start; display: inline-flex; align-items: center; min-height: 36px; margin-top: auto; font-weight: 600; text-underline-offset: 3px; }
.home-summary :deep([role="alert"] p) { margin-bottom: 4px; }
.student-section-heading { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 8px; }
.student-section-heading h2 { margin: 0; }
.student-section-heading > a { display: inline-flex; gap: 6px; align-items: center; color: #2563eb; text-decoration: none; font-size: 14px; font-weight: 500; }
.student-catalog { margin-bottom: 16px; }
.category-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.student-catalog .category-grid .category-card { padding: 12px 14px; border-radius: 12px; min-width: 0; overflow-wrap: anywhere; position: relative; border: 1px solid transparent; background: #edf4ff; transition: box-shadow .15s; }
.student-catalog .category-grid .category-card:nth-child(3n + 2) { background: #fbf4ff; border-color: transparent; }
.student-catalog .category-grid .category-card:nth-child(3n) { background: #effbf3; border-color: transparent; }
.category-card > svg { color: #2563eb; margin-bottom: 4px; }
.category-card:nth-child(3n + 2) > svg { color: #9333ea; }
.category-card:nth-child(3n) > svg { color: #059669; }
.category-card h3 { font-weight: 700; margin-bottom: 4px; font-size: 15px; }
.category-card a { color: #1e293b; text-decoration: none; }
.category-card a::after { content: ''; position: absolute; inset: 0; border-radius: 12px; }
.category-card:hover, .category-card:focus-within { box-shadow: 0 0 0 2px #93c5fd; }
.availability-count { color: #047857; font-size: 13px; font-weight: 600; }
.category-resources { font-size: 12px; }
.availability-state { margin-top: 8px; }
.availability-state button { margin-top: 4px; }
@media (max-width: 1023px) {
  .student-section-heading h2 { font-size: 16px; }
}
@media (max-width: 600px) {
  .category-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
}
</style>
