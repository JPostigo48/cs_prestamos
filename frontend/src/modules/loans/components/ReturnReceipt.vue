<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ArrowRight, Award, Box, CalendarX, CircleCheck, Clock, TriangleAlert } from '@lucide/vue'
import { dateTime } from '../../../shared/format'
import type { Loan } from '../api/loans-api'
import type { LoanConsequence } from '../api/closure-contracts'
import { closedCopyCondition } from '../operation-presentation'

const props = defineProps<{ loan: Loan }>()
const heading = ref<HTMLHeadingElement>()
onMounted(() => heading.value?.focus({ preventScroll: true }))

const closedAt = computed(() => props.loan.closure!.effectiveAt)
// El cierre integral persiste el mismo instante de devolución y conserva el plazo original.
const punctuality = computed(() => {
  const closure = Date.parse(closedAt.value), due = Date.parse(props.loan.endsAt)
  if (!Number.isFinite(closure) || !Number.isFinite(due) || closure !== Date.parse(props.loan.return?.returnedAt ?? '')) return 'Sin confirmar'
  return closure <= due ? 'A tiempo' : 'Con retraso'
})
const copy = computed(() => props.loan.copy)
const condition = computed(() => copy.value?.condicionFisica === 'APTO'
  ? props.loan.closure?.inspection?.condition === 'DESGASTE_NORMAL' ? 'Desgaste normal' : 'Sin daño ni faltantes'
  : closedCopyCondition(copy.value?.condicionFisica ?? null))
const retained = computed(() => copy.value?.estado === 'NO_DISPONIBLE' &&
  ['DANADO', 'INCOMPLETO', 'DANADO_E_INCOMPLETO'].includes(copy.value.condicionFisica ?? ''))
const consequences = computed(() => props.loan.consequences ?? [])
const reward = computed(() => (props.loan.reward?.effectivePoints ?? 0) > 0 ? props.loan.reward : null)
// El saldo de la evaluación de recompensa ocurre después de las sanciones; no pertenece a un episodio.
const finalTrust = computed(() => !reward.value && consequences.value.length ? props.loan.reward?.resultingTrust : undefined)
const cancelled = computed(() => props.loan.cancelledReservationIds?.length ?? 0)
const number = new Intl.NumberFormat('es-PE')
const amount = (value: number) => `${number.format(value)} ${value === 1 ? 'punto' : 'puntos'}`

function sanctionTitle(episode: LoanConsequence) {
  const severity = episode.severity
  if (episode.kind === 'LATENESS') return severity === 'LEVE' ? 'Tardanza leve' : severity === 'MODERADA' ? 'Tardanza moderada' : severity === 'GRAVE' ? 'Tardanza grave' : 'Tardanza'
  if (episode.kind === 'DAMAGE') {
    const inspection = props.loan.closure?.inspection
    const damage = inspection?.condition === 'DANADO', missing = inspection?.parts.some(part => !part.received)
    const level = severity === 'LEVE' ? 'leve' : severity === 'MODERADA' ? 'moderado' : severity === 'GRAVE' ? 'grave' : ''
    if (damage && !missing) return level ? `Daño ${level}` : 'Daño'
    if (missing && !damage) return level ? `Faltantes de gravedad ${level === 'moderado' ? 'moderada' : level}` : 'Piezas faltantes'
    return level ? `Daño y faltantes de gravedad ${level === 'moderado' ? 'moderada' : level}` : 'Daño o piezas faltantes'
  }
  if (episode.kind === 'LOSS') return 'Pérdida o robo'
  if (episode.kind === 'NO_SHOW') return 'Reserva no recogida'
  return 'Sanción registrada'
}

function suspension(episode: LoanConsequence) {
  const scheduled = Date.parse(episode.startsAt) > Date.parse(closedAt.value)
  if (episode.suspensionType === 'TEMPORAL') return scheduled ? 'Suspensión temporal programada' : 'Suspensión temporal'
  if (episode.suspensionType === 'INDEFINIDA') return scheduled ? 'Suspensión indefinida programada' : 'Suspensión indefinida'
  return null
}
</script>

<template>
  <section class="receipt" aria-label="Comprobante de devolución">
    <div class="receipt-success">
      <CircleCheck :size="26" aria-hidden="true" />
      <div>
        <h3 ref="heading" tabindex="-1">¡Devolución exitosa!</h3>
        <p><time :datetime="closedAt">{{ dateTime(closedAt) }}</time> <span>(hora de Lima)</span></p>
      </div>
    </div>

    <div class="receipt-metrics">
      <section class="receipt-metric">
        <h4><Clock :size="16" aria-hidden="true" /> Puntualidad</h4>
        <p class="metric-value">{{ punctuality }}</p>
      </section>
      <section class="receipt-metric">
        <h4><Box :size="16" aria-hidden="true" /> Estado del ejemplar</h4>
        <dl v-if="copy" class="copy-facts">
          <div><dt>Ocupación</dt><dd>{{ copy.estado === 'DISPONIBLE' ? 'Libre al cierre' : 'Sin confirmar' }}</dd></div>
          <div><dt>Condición física</dt><dd>{{ condition }}</dd></div>
          <div><dt>Habilitación</dt><dd>{{ copy.habilitado ? 'Habilitado' : 'Deshabilitado' }}</dd></div>
        </dl>
        <p v-else class="metric-value">Sin confirmar</p>
        <p v-if="retained" class="copy-warning"><strong>Retenido.</strong> No prestar hasta completar la revisión.</p>
        <p v-else-if="copy?.estado === 'NO_DISPONIBLE'" class="copy-warning">No disponible al cierre.</p>
      </section>
    </div>

    <section v-if="reward" class="receipt-effect receipt-reward">
      <Award :size="20" aria-hidden="true" />
      <div class="effect-detail">
        <h4>Recompensa</h4>
        <p v-if="reward.reason === 'PUNTUAL_Y_COMPLETO'">Devolución puntual y completa</p>
        <p v-else-if="reward.reason === 'Devolución puntual'">Devolución puntual</p>
        <p v-if="reward.calculatedPoints > reward.effectivePoints && reward.resultingTrust === 100">Se alcanzó el tope de confianza.</p>
        <p class="trust-change">
          Confianza: <span class="sr-only">de </span><span>{{ number.format(reward.previousTrust) }} %</span>
          <ArrowRight :size="16" aria-hidden="true" /><span class="sr-only"> a </span><strong>{{ number.format(reward.resultingTrust) }} %</strong>
        </p>
      </div>
      <strong class="reward-points">+{{ amount(reward.effectivePoints) }}</strong>
    </section>

    <ul v-if="consequences.length" class="receipt-sanctions" aria-label="Sanciones registradas">
      <li v-for="episode in consequences" :key="episode.violationId" class="receipt-effect receipt-sanction">
        <TriangleAlert :size="20" aria-hidden="true" />
        <div class="effect-detail">
          <h4>{{ sanctionTitle(episode) }}</h4>
          <p v-if="episode.effectivePenaltyTotal > 0">
            {{ episode.kind === 'DAMAGE' ? 'Descuento efectivo' : 'Descuento efectivo acumulado' }}: <strong>{{ amount(episode.effectivePenaltyTotal) }}</strong>
          </p>
          <p v-if="suspension(episode)">
            <strong>{{ suspension(episode) }}</strong><template v-if="episode.suspensionType === 'TEMPORAL' && episode.endsAt"> · Fin registrado: <time :datetime="episode.endsAt">{{ dateTime(episode.endsAt) }}</time></template>
          </p>
        </div>
      </li>
    </ul>
    <p v-if="finalTrust !== undefined" class="receipt-summary">Confianza al cierre: <strong>{{ number.format(finalTrust) }} %</strong></p>
    <p v-if="cancelled > 0" class="receipt-summary"><CalendarX :size="16" aria-hidden="true" /> <strong>{{ cancelled }} {{ cancelled === 1 ? 'reserva cancelada' : 'reservas canceladas' }}</strong></p>
  </section>
</template>

<style scoped>
.receipt { display: grid; gap: 12px; color: #172b44; font-size: 14px; line-height: 1.4; }
.receipt :is(h3, h4, p, dl, dd, ul) { margin: 0; }
.receipt h3 { font-size: 19px; font-weight: 750; }
.receipt h4 { font-weight: 700; }
.receipt svg { flex: none; }
.receipt-success { display: flex; align-items: center; gap: 12px; padding: 12px 14px; color: #065f46; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; }
.receipt-success p { margin-top: 2px; color: #334155; font-size: 13px; }
.receipt-success p span { color: #526174; }
.receipt-metrics { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.65fr); gap: 10px; }
.receipt-metric { min-width: 0; padding: 11px 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }
.receipt-metric h4 { display: flex; align-items: center; gap: 6px; color: #475569; font-size: 13px; }
.receipt-metric .metric-value { margin-top: 6px; font-weight: 700; }
.receipt-metric .copy-facts { display: grid; gap: 4px; margin-top: 6px; font-size: 13px; }
.copy-facts > div { display: flex; flex-wrap: wrap; column-gap: 8px; }
.copy-facts dt { color: #526174; }
.copy-facts dd { font-weight: 650; }
.receipt-metric .copy-warning { margin-top: 7px; color: #92400e; font-size: 12px; }
.receipt-effect { display: flex; align-items: start; flex-wrap: wrap; gap: 4px 10px; padding: 10px 12px; border: 1px solid; border-radius: 8px; }
.receipt-effect > svg { margin-top: 1px; }
.effect-detail { flex: 1 1 160px; min-width: 0; }
.effect-detail p { margin-top: 3px; font-size: 13px; }
.receipt-reward { color: #065f46; background: #ecfdf5; border-color: #a7f3d0; }
.reward-points { font-size: 16px; white-space: nowrap; }
.effect-detail .trust-change { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
.trust-change strong { font-size: 15px; }
.receipt-sanctions { list-style: none; padding: 0; display: grid; gap: 8px; }
.receipt-sanction { color: #92400e; background: #fffbeb; border-color: #fde68a; }
.receipt-sanction p { color: #475569; }
.receipt-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-size: 13px; color: #475569; }
@media (max-width: 480px) {
  .receipt { gap: 10px; }
  .receipt-metrics { grid-template-columns: minmax(0, 1fr) minmax(0, 1.7fr); gap: 8px; }
  .receipt-metric { padding-inline: 8px; }
  .receipt-success { padding: 10px; }
}
</style>
