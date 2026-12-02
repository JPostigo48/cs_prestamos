<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleHelp, Clock, Info, ShieldCheck, ShieldOff, TriangleAlert } from '@lucide/vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { dateTime, shortDate } from '../../../shared/format'
import type { LoanEligibility } from '../api/loan-eligibility'
import type { LoadOwnSanction } from '../useOwnSanctionDetails'
import EligibilitySanctionDetail from './EligibilitySanctionDetail.vue'

const props = defineProps<{
  eligibility: LoanEligibility | null
  loading: boolean
  error: string
  /** Change when the route or authenticated context changes; closes any open dialog. */
  contextKey: string
  /** Owner-scoped loader, shared with existing readers when available. */
  loadDetail: LoadOwnSanction
}>()
const emit = defineEmits<{ retry: [] }>()
const open = ref(false)
const trigger = ref<HTMLButtonElement>()
const modalState = ref<HTMLElement>()
watch(() => props.contextKey, () => { open.value = false }, { flush: 'sync' })
function show() {
  trigger.value?.focus()
  open.value = true
}
function retryInDialog() {
  modalState.value?.focus()
  emit('retry')
}

const suspension = computed(() => props.loading || props.error ? null : props.eligibility?.suspension ?? null)
const reasons = computed(() => props.loading || props.error ? [] : props.eligibility?.reasons ?? [])
const state = computed(() => {
  if (props.loading) return 'loading'
  if (props.error) return 'error'
  if (suspension.value?.type === 'TEMPORAL') return 'temporary'
  if (suspension.value?.type === 'INDEFINIDA') return 'indefinite'
  if (suspension.value?.type === 'NO_CONFIRMADA') return 'unconfirmed'
  if (suspension.value?.type === 'NINGUNA') {
    if (props.eligibility?.enabled === false) return 'restricted'
    if (props.eligibility?.enabled === true && props.eligibility.reasons?.length === 0) return 'enabled'
  }
  return 'unknown'
})
const states = {
  loading: { label: 'Consultando habilitación…', icon: Clock, tone: 'neutral' },
  error: { label: 'Habilitación no disponible', icon: CircleHelp, tone: 'neutral' },
  temporary: { label: 'Suspensión temporal', icon: Clock, tone: 'warning' },
  indefinite: { label: 'Suspensión indefinida', icon: ShieldOff, tone: 'danger' },
  unconfirmed: { label: 'Suspensión sin confirmar', icon: TriangleAlert, tone: 'warning' },
  restricted: { label: 'Préstamos no habilitados', icon: ShieldOff, tone: 'danger' },
  enabled: { label: 'Préstamos habilitados', icon: ShieldCheck, tone: 'success' },
  unknown: { label: 'Habilitación sin confirmar', icon: CircleHelp, tone: 'neutral' },
} as const
const status = computed(() => states[state.value])
const endsAt = computed(() => suspension.value?.type === 'TEMPORAL' ? suspension.value.endsAt : null)
const otherReasons = computed(() => suspension.value?.sanctions.length ? reasons.value.filter(reason => reason !== 'SANCION_ACTIVA') : reasons.value)
const reasonLabels = new Map([
  ['BLOQUEO_INSTITUCIONAL', 'Existe un bloqueo institucional de préstamos, independiente de las sanciones. Puedes consultar tu historial y devolver préstamos iniciados.'],
  ['VINCULACION_NO_VIGENTE', 'Tu vinculación institucional no está vigente. Consulta con el personal si necesitas actualizarla.'],
  ['CONFIANZA_INSUFICIENTE', 'Tu nivel de confianza no alcanza el mínimo para préstamos.'],
  ['SANCION_ACTIVA', 'La consulta indica una sanción vigente, pero no confirma el tipo ni el plazo.'],
])
const reasonLabelsToShow = computed(() => {
  const known = otherReasons.value.flatMap(code => code === 'BLOQUEO_INSTITUCIONAL' && props.eligibility?.institutionalBlock?.blocked
    ? [`${reasonLabels.get(code)} Motivo: ${props.eligibility.institutionalBlock.reason}. ${props.eligibility.institutionalBlock.justification}`]
    : reasonLabels.get(code) ?? [])
  const unknown = otherReasons.value.length - known.length
  if (unknown === 1) known.push('Hay otro motivo registrado. Consulta con el personal para conocerlo.')
  if (unknown > 1) known.push(`Hay ${unknown} motivos adicionales registrados. Consulta con el personal para conocerlos.`)
  return known
})
</script>

<template>
  <div class="eligibility-indicator" role="group" aria-label="Habilitación para préstamos">
    <div class="eligibility-row">
      <span role="status">
        <StatusBadge :tone="status.tone">
          <component :is="status.icon" :size="14" aria-hidden="true" />
          <span>{{ status.label }}</span>
        </StatusBadge>
      </span>
      <button ref="trigger" type="button" class="eligibility-help" aria-haspopup="dialog" aria-label="¿Cómo se calcula? Habilitación para préstamos" @click="show">
        <Info :size="14" aria-hidden="true" />¿Cómo se calcula?
      </button>
    </div>
    <p v-if="endsAt" class="eligibility-deadline">Fin de la suspensión: <time :datetime="endsAt">{{ shortDate(endsAt) }}</time></p>
    <div v-if="error" class="eligibility-error">
      <p role="alert">{{ error }}</p>
      <button type="button" @click="emit('retry')">Reintentar habilitación</button>
    </div>

    <ModalDialog v-if="open" title="Estado de habilitación para préstamos" @close="open = false">
      <div class="eligibility-dialog">
        <div ref="modalState" role="status" tabindex="-1" class="eligibility-row">
          <StatusBadge :tone="status.tone"><component :is="status.icon" :size="14" aria-hidden="true" />{{ status.label }}</StatusBadge>
        </div>
        <template v-if="state === 'temporary'">
          <p v-if="endsAt"><strong>Fin del tramo continuo de suspensión:</strong> <time :datetime="endsAt">{{ dateTime(endsAt) }}</time> (hora de Lima).</p>
          <p v-else>No hay una fecha de fin confirmada para este tramo de suspensión.</p>
          <p>El fin del tramo no habilita automáticamente los préstamos: pueden seguir aplicando otras restricciones.</p>
        </template>
        <p v-else-if="state === 'indefinite'">La suspensión no tiene una fecha de fin determinada. Su levantamiento depende de una resolución administrativa.</p>
        <p v-else-if="state === 'unconfirmed'">La consulta registra una suspensión, pero no confirma su tipo ni cuándo termina.</p>
        <p v-else-if="state === 'restricted' && !reasonLabelsToShow.length">La consulta no informa el motivo de la restricción. Consulta con el personal.</p>
        <p v-else-if="state === 'enabled'">Tu habilitación general está confirmada. Esto no garantiza que puedas reservar cualquier recurso.</p>
        <p v-else-if="state === 'unknown'">La respuesta no permite confirmar el estado completo. No indica que puedas reservar ni que no haya restricciones.</p>
        <p v-else-if="state === 'error'">{{ error }} No podemos confirmar si hay restricciones ni cuándo terminarían.</p>
        <button v-if="state === 'error' || state === 'unknown' || state === 'unconfirmed'" type="button" class="dialog-retry" @click="retryInDialog">Reintentar habilitación</button>

        <section v-if="reasonLabelsToShow.length">
          <h3>{{ suspension?.sanctions.length ? 'Otras restricciones' : 'Motivos informados' }}</h3>
          <ul><li v-for="reason in reasonLabelsToShow" :key="reason">{{ reason }}</li></ul>
        </section>
        <section v-if="suspension?.sanctions.length" class="contributing-list">
          <h3>Sanciones que afectan este estado</h3>
          <EligibilitySanctionDetail v-for="item in suspension.sanctions" :key="item.id" :reference="item" :confirmed="suspension.type !== 'NO_CONFIRMADA'" :load-detail="loadDetail" @retry-eligibility="retryInDialog" />
        </section>
        <section class="eligibility-criteria">
          <h3>Qué se revisa</h3>
          <p>La habilitación general depende de tu vinculación institucional, tu confianza, el bloqueo institucional y si tienes una suspensión vigente. No indica el estado de tu cuenta de acceso.</p>
          <p>Para cada reserva también cuentan los términos aceptados, tu cupo y que el recurso esté disponible.</p>
          <p v-if="suspension?.sanctions.length">Para apelar, la sanción debe ser propia, no estar absuelta, estar asociada a un incumplimiento y seguir dentro del plazo. Se admite un recurso por incumplimiento.</p>
        </section>
      </div>
    </ModalDialog>
  </div>
</template>

<style scoped>
.eligibility-indicator { min-width: 0; max-width: 100%; }
.eligibility-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; }
.eligibility-row svg { flex: none; }
.eligibility-help { display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 0; border: 0; background: transparent; color: #1d4ed8; font-size: 13px; font-weight: 600; }
.eligibility-help:hover { text-decoration: underline; }
.eligibility-help:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
.eligibility-deadline { margin: 0; color: #475569; font-size: 12px; }
.eligibility-deadline time { font-weight: 600; }
.eligibility-error p { color: #b91c1c; margin: 0 0 4px; }
.eligibility-dialog { display: grid; gap: 10px; font-size: 14px; line-height: 1.55; }
.eligibility-dialog :is(p, h3, ul) { margin: 0; }
.eligibility-dialog h3 { font-size: 14px; font-weight: 750; margin-bottom: 4px; }
.eligibility-dialog ul { list-style: disc; padding-inline-start: 19px; }
.eligibility-dialog li + li { margin-top: 3px; }
.dialog-retry { justify-self: start; }
.eligibility-criteria { border-top: 1px solid #e2e8f0; padding-top: 10px; color: #475569; }
.eligibility-criteria p + p { margin-top: 5px; }
@media (pointer: coarse) { .eligibility-help { min-height: 44px; } }
</style>
