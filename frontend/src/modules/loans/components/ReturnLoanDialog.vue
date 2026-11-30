<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { Award, CircleCheck, CircleHelp, CircleMinus, Clock, Minus, Plus, TriangleAlert, UserRound } from '@lucide/vue'
import { ApiError } from '../../../shared/api/client'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import { operationError, operationMessage, severityText } from '../operation-presentation'
import { getReturnPolicy, getLoanEvidence, type Loan } from '../api/loans-api'
import type { LoanEvidence } from '../api/closure-contracts'
import { returnInput, type ReturnPolicy, type PhysicalCondition, type Severity } from '../return-policy'
import { useLoanClosure } from '../useLoanClosure'
import ReturnChecklist from './ReturnChecklist.vue'
import ReturnSeverityChoices from './ReturnSeverityChoices.vue'
import { severityPresentation } from './return-severity-presentation'
import ReturnReceipt from './ReturnReceipt.vue'
import { inventoryActionAllowed, inventoryCompatibilityMessage, type InventoryCompatibility } from '../../inventory/api/compatibility-contracts'
const props = defineProps<{ loan: Loan; copyLabel: string; holderName?: string; compatibility?: InventoryCompatibility | null }>()
const emit = defineEmits<{ close: []; changed: []; success: [] }>()
const formId = useId()
const conditions = [
  { value: 'SANO', label: 'Buen estado', icon: CircleCheck },
  { value: 'DESGASTE_NORMAL', label: 'Desgaste normal', icon: CircleMinus },
  { value: 'DANADO', label: 'Dañado', icon: TriangleAlert },
] as const
const closure = useLoanClosure(props.loan.id, () => emit('success'))
const { busy, error, notice, result, locked, pending, reconciled } = closure
const receipt = computed(() => result.value?.closure?.reason === 'DEVOLUCION' ? result.value : null)
const policy = ref<ReturnPolicy | null>(null), loading = ref(false), loadError = ref('')
const parts = ref<Record<string, boolean | null>>({}), condition = ref<PhysicalCondition | ''>('')
const damage = ref<Severity | ''>(''), missing = ref<Severity | ''>(''), description = ref(''), observation = ref('')
const observationExpanded = ref(false)
const evidence = ref<LoanEvidence[]>([]), evidenceIds = ref<string[]>([])
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())
const hasMissing = computed(() => Object.values(parts.value).some(v => v === false))
const hasDamage = computed(() => condition.value === 'DANADO')
const incident = computed(() => hasDamage.value || hasMissing.value)
const classified = computed(() => (!hasDamage.value || !!damage.value) && (!hasMissing.value || !!missing.value))
const severity = computed(() => severityPresentation(policy.value?.damageOptions ?? []))
const anticipatedSanction = computed(() => {
  if (!incident.value || !classified.value) return null
  // Options are ordered by severity. Show the single rule used for the inspection,
  // without adding it to the separate lateness assessment.
  return severity.value.choices.filter(choice =>
    (hasDamage.value && choice.severity === damage.value) || (hasMissing.value && choice.severity === missing.value),
  ).at(-1) ?? null
})
const incidentLabel = computed(() => hasDamage.value && hasMissing.value ? 'Daño y faltantes' : hasDamage.value ? 'Daño físico' : 'Accesorios faltantes')
const descriptionHint = computed(() => hasDamage.value && hasMissing.value ? 'Describe el daño y qué piezas faltan.'
  : hasDamage.value ? 'Indica qué se dañó y en qué parte del ejemplar.' : 'Indica qué piezas faltan y qué observaste al revisar.')
watch([hasDamage, hasMissing], ([damaged, incomplete]) => {
  if (locked.value || busy.value) return
  if (!damaged) damage.value = ''
  if (!incomplete) missing.value = ''
  if (!damaged && !incomplete) description.value = ''
}, { flush: 'sync' })
const delayAtConsultation = computed(() => {
  if (!policy.value) return null
  // Difference between the two server instants, not a live clock or a policy threshold.
  const elapsed = Date.parse(policy.value.serverNow) - Date.parse(policy.value.endsAt)
  return Number.isFinite(elapsed) ? elapsed : null
})
const latenessState = computed(() => {
  const elapsed = delayAtConsultation.value
  const data = policy.value?.lateness
  if (elapsed === null || !data) return 'unknown'
  if (elapsed > 0) return 'late'
  return data.currentSeverity || data.appliedPenaltyPoints || data.targetSeverity || data.targetPenaltyPoints || data.targetSuspensionDays
    ? 'unknown' : 'onTime'
})
const delayText = computed(() => {
  let remainder = delayAtConsultation.value ?? 0
  if (remainder <= 0) return ''
  const segments = []
  for (const [size, unit] of [[86_400_000, 'd'], [3_600_000, 'h'], [60_000, 'min'], [1_000, 's'], [1, 'ms']] as const) {
    const amount = Math.floor(remainder / size)
    if (amount) segments.push(`${amount} ${unit}`)
    remainder %= size
  }
  return segments.join(' ')
})
const possibleReward = computed(() => latenessState.value === 'onTime' && !incident.value &&
  !!condition.value && policy.value?.accessories.every(p => parts.value[p.id] === true))
const ready = computed(() => inventoryActionAllowed(props.compatibility, 'release') && props.loan.status === 'ACTIVO' && !!policy.value && !!condition.value && policy.value.accessories.every(p => typeof parts.value[p.id] === 'boolean') &&
  (!incident.value || !!description.value.trim()) && classified.value)
async function load() {
  if (busy.value || loading.value || locked.value) return
  loading.value = true; loadError.value = ''; policy.value = null
  try {
    const [historical, available] = await Promise.all([getReturnPolicy(props.loan.id, controller.signal), getLoanEvidence(props.loan.id, controller.signal)])
    policy.value = historical
    parts.value = Object.fromEntries(historical.accessories.map(p => [p.id, null]))
    evidence.value = available.filter(e => e.type === 'DEVOLUCION' || e.type === 'DANO')
    evidenceIds.value = []
  } catch (cause) {
    if (!controller.signal.aborted) {
      if (cause instanceof Error && cause.message === 'No se confirmó la política histórica completa.') {
        loadError.value = 'La política histórica del préstamo está incompleta o no se reconoce.'
      } else if (cause instanceof ApiError && cause.status === 0 && cause.message === 'Evidencias incompatibles con este préstamo.') {
        loadError.value = 'No se pudo verificar la evidencia del préstamo.'
      } else {
        loadError.value = operationError(cause)
      }
    }
  }
  finally { loading.value = false }
}
async function confirm() {
  if (!ready.value || locked.value || busy.value || !policy.value) return
  try {
    const body = returnInput(crypto.randomUUID(), policy.value, parts.value, condition.value, damage.value, missing.value, description.value, evidenceIds.value, observation.value)
    await closure.send(body)
  } catch (cause) { error.value = operationError(cause) }
}
onMounted(() => { void load() })
</script>
<template>
  <ModalDialog class="return-dialog" :class="{ 'return-receipt-dialog': receipt }"
    :title="receipt ? 'Devolución registrada' : 'Registrar devolución'" :busy="busy || loading"
    scroll-body :mobile-sheet="!receipt" @close="emit('close')">
    <template #context>
      <p class="return-holder"><UserRound :size="16" aria-hidden="true" /><span>{{ holderName || 'Datos del titular no disponibles' }}</span></p>
      <p class="return-copy">{{ copyLabel || 'Datos del ejemplar no disponibles' }}</p>
    </template>
    <div class="stack" :aria-busy="busy || loading">
      <ReturnReceipt v-if="receipt" :loan="receipt" />
      <template v-else>
        <p v-if="inventoryCompatibilityMessage(compatibility)" role="status">{{ inventoryCompatibilityMessage(compatibility) }} No se puede iniciar una nueva devolución hasta verificar el ejemplar.</p>
        <p v-if="loan.status !== 'ACTIVO'" role="alert">Solo se puede registrar la devolución de un préstamo activo.</p>
        <p v-if="loading" role="status">Cargando datos de la devolución…</p>
        <p v-if="loadError" class="error" role="alert">{{ loadError }} Reintenta la consulta antes de registrar la devolución.</p>
        <button v-if="loadError" type="button" :disabled="loading" @click="load">Reintentar consulta</button>
        <form v-if="policy" :id="formId" class="return-form" @submit.prevent="confirm">
          <div class="return-summary">
            <section aria-label="Puntualidad" class="return-lateness" :data-state="latenessState">
              <div class="lateness-heading">
                <CircleCheck v-if="latenessState === 'onTime'" :size="18" aria-hidden="true" />
                <Clock v-else-if="latenessState === 'late'" :size="18" aria-hidden="true" />
                <CircleHelp v-else :size="18" aria-hidden="true" />
                <h3>{{ latenessState === 'onTime' ? 'Devolución a tiempo' : latenessState === 'late' ? 'Devolución con retraso' : 'Puntualidad por confirmar' }}</h3>
              </div>
              <p v-if="latenessState === 'late'" class="lateness-elapsed">
                Retraso al consultar: <strong>{{ delayText }}</strong><template v-if="!policy.lateness.targetPenaltyPoints && !policy.lateness.targetSuspensionDays"><br />Sin penalización ni suspensión previstas</template>
              </p>
              <dl v-if="latenessState !== 'onTime'" class="lateness-metrics">
                <div v-if="policy.lateness.targetSeverity"><dt>Gravedad prevista</dt><dd>{{ severityText(policy.lateness.targetSeverity) }}</dd></div>
                <div v-if="policy.lateness.targetPenaltyPoints || policy.lateness.targetSuspensionDays">
                  <dt>Descuento total previsto</dt>
                  <dd v-if="policy.lateness.targetPenaltyPoints">{{ policy.lateness.targetPenaltyPoints }} {{ policy.lateness.targetPenaltyPoints === 1 ? 'punto de confianza' : 'puntos de confianza' }}</dd>
                  <dd v-else>Sin descuento previsto</dd>
                </div>
                <div v-if="policy.lateness.targetSuspensionDays"><dt>Suspensión total prevista</dt><dd>{{ policy.lateness.targetSuspensionDays }} {{ policy.lateness.targetSuspensionDays === 1 ? 'día' : 'días' }}</dd></div>
                <div v-if="policy.lateness.currentSeverity || policy.lateness.appliedPenaltyPoints">
                  <dt>Penalización ya aplicada</dt>
                  <dd>
                    <template v-if="policy.lateness.currentSeverity">{{ severityText(policy.lateness.currentSeverity) }} · </template>{{ policy.lateness.appliedPenaltyPoints ? `${policy.lateness.appliedPenaltyPoints} ${policy.lateness.appliedPenaltyPoints === 1 ? 'punto descontado' : 'puntos descontados'}` : 'Sin descuento efectivo' }}
                  </dd>
                </div>
              </dl>
            </section>
            <ReturnChecklist v-model="parts" :parts="policy.accessories" :disabled="busy || locked" />
          </div>
          <fieldset :disabled="busy || locked" class="return-fields">
            <fieldset class="return-condition">
              <legend>Condición física <span class="required-mark">*</span></legend>
              <div class="condition-segments">
                <label v-for="option in conditions" :key="option.value">
                  <input v-model="condition" type="radio" name="condition" :value="option.value" required />
                  <span class="condition-option"><component :is="option.icon" :size="18" aria-hidden="true" />{{ option.label }}</span>
                </label>
              </div>
            </fieldset>
            <div v-if="incident" class="return-incident">
              <ReturnSeverityChoices v-if="hasDamage" v-model="damage" legend="Gravedad del daño" :choices="severity.choices" :help="severity.clarifications" :combined="hasMissing" />
              <ReturnSeverityChoices v-if="hasMissing" v-model="missing" legend="Gravedad de faltantes" :choices="severity.choices" :help="hasDamage ? undefined : severity.clarifications" />
              <section v-if="anticipatedSanction" class="return-projection" :aria-labelledby="`${formId}-projection`" role="status">
                <h3 :id="`${formId}-projection`">Sanción prevista</h3>
                <p><strong>{{ incidentLabel }} · {{ severityText(anticipatedSanction.severity) }}.</strong> {{ anticipatedSanction.consequence }}</p>
              </section>
              <label class="incident-description">Descripción de la incidencia <span class="required-mark">*</span><textarea v-model="description" required rows="2" maxlength="1000" :placeholder="descriptionHint" /></label>
            </div>
            <div class="return-notes">
              <button v-if="incident" type="button" class="observation-toggle" :aria-expanded="observationExpanded" :aria-controls="`${formId}-observation`" @click="observationExpanded = !observationExpanded">
                <Minus v-if="observationExpanded" :size="16" aria-hidden="true" /><Plus v-else :size="16" aria-hidden="true" />
                {{ observationExpanded ? 'Ocultar observación adicional' : 'Añadir observación adicional' }}
              </button>
              <label v-show="!incident || observationExpanded" :id="`${formId}-observation`" class="return-observation">Observaciones <span>(opcional)</span><textarea v-model="observation" rows="2" maxlength="1000" /></label>
            </div>
            <fieldset v-if="evidence.length" class="return-evidence">
              <legend>Evidencias existentes <span>(opcional)</span></legend>
              <label v-for="e in evidence" :key="e.id">
                <input v-model="evidenceIds" type="checkbox" :value="e.id" />
                <span>{{ operationMessage(e.originalName, 'Evidencia de la devolución') }}<small v-if="e.description">{{ operationMessage(e.description, 'Descripción no disponible') }}</small></span>
              </label>
            </fieldset>
            <p v-if="possibleReward" class="return-reward" role="status"><Award :size="18" aria-hidden="true" /><span><strong>Posible recompensa</strong> por devolución a tiempo y completa. Se confirma al registrar.</span></p>
          </fieldset>
        </form>
      </template>
    </div>
    <template #footer>
      <div v-if="receipt" class="return-actions"><button class="primary" type="button" @click="emit('close')">Aceptar</button></div>
      <template v-else>
      <div v-if="error || notice || locked" class="return-feedback">
        <p v-if="error" role="alert" class="error">{{ error }}</p>
        <p v-if="notice" role="status">{{ notice }}</p>
        <template v-if="locked">
          <p role="alert">Resultado pendiente. No se pueden modificar ni reenviar datos distintos.</p>
          <div class="return-actions return-recovery">
            <button type="button" :disabled="busy" @click="closure.check">Consultar cierre del préstamo</button>
            <button v-if="pending && reconciled" type="button" :disabled="busy" @click="closure.retry">Reintentar la misma operación</button>
          </div>
        </template>
      </div>
      <div class="return-actions">
        <button type="button" :disabled="busy || loading" @click="emit('close')">Cancelar</button>
        <button v-if="policy" class="primary" type="submit" :form="formId" :disabled="!ready || busy || locked">{{ busy ? 'Registrando…' : 'Confirmar devolución' }}</button>
      </div>
      </template>
    </template>
  </ModalDialog>
</template>
<style scoped>
dialog.return-dialog { max-width: min(800px, calc(100vw - 2rem)); }
dialog.return-dialog :deep(.modal-heading) { align-items: start; }
dialog.return-receipt-dialog :deep(.modal-heading h2) { font-size: 20px; }
.return-holder { display: flex; align-items: start; gap: 6px; margin: 5px 0 0; color: #172b44; font-size: 14px; font-weight: 650; }
.return-holder svg { flex: none; margin-top: 2px; color: #526174; }
.return-copy { margin: 2px 0 0; color: #526174; font-size: 13px; }
fieldset { min-width: 0; }
textarea { max-width: 100%; }
p, li { overflow-wrap: anywhere; }
.return-form, .return-fields { display: grid; gap: 13px; }
.return-summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; align-items: start; }
.return-lateness { min-width: 0; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }
.lateness-heading, .return-reward { display: flex; align-items: center; gap: 8px; }
.lateness-heading svg, .return-reward svg { flex: none; color: #526174; }
.return-lateness[data-state='onTime'] svg { color: #065f46; }
.return-lateness[data-state='late'] svg { color: #92400e; }
.return-lateness h3 { margin: 0; font-size: 14px; line-height: 1.35; color: #172b44; font-weight: 650; }
.lateness-elapsed { margin: 3px 0 0 26px; color: #526174; font-size: 13px; line-height: 1.45; }
.lateness-elapsed strong { color: #172b44; font-variant-numeric: tabular-nums; }
.lateness-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 12px; margin: 8px 0 0; }
.lateness-metrics:empty { display: none; }
.lateness-metrics dt { font-size: 12px; color: #526174; }
.lateness-metrics dd { margin: 0; color: #172b44; font-size: 13px; font-weight: 650; font-variant-numeric: tabular-nums; }
.return-reward { margin: 0; padding: 9px 12px; border: 1px solid #a7f3d0; border-radius: 8px; background: #ecfdf5; color: #065f46; font-size: 13px; line-height: 1.45; }
.return-reward svg { color: inherit; }
.required-mark { color: #991b1b; }
.return-condition legend, .return-observation, .incident-description, .return-evidence legend { font-weight: 650; }
.return-condition legend { margin-bottom: 6px; }
.condition-segments { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.condition-segments label { position: relative; }
.condition-segments input { position: absolute; inline-size: 1px; block-size: 1px; inset: 50% auto auto 50%; clip-path: inset(50%); }
.condition-option {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 100%;
  min-height: 44px;
  padding: 6px 8px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  color: #172b44;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.25;
  text-align: center;
  cursor: pointer;
}
.condition-option svg { flex: none; }
.condition-segments input[value='SANO'] + .condition-option svg { color: #065f46; }
.condition-segments input[value='DANADO'] + .condition-option svg { color: #991b1b; }
.condition-segments input:enabled:not(:checked) + .condition-option:hover { background: #f1f5f9; }
.condition-segments input:focus-visible + .condition-option { outline: 2px solid #2563eb; outline-offset: 2px; }
.condition-segments input:checked + .condition-option { border-color: currentColor; background: #f1f5f9; box-shadow: inset 0 0 0 1px currentColor; }
.condition-segments input[value='SANO']:checked + .condition-option { color: #065f46; background: #ecfdf5; }
.condition-segments input[value='DANADO']:checked + .condition-option { color: #991b1b; background: #fff1f2; }
.condition-segments input:disabled + .condition-option { opacity: .65; cursor: not-allowed; }
.return-incident { display: grid; gap: 10px; }
.observation-toggle:focus-visible, .return-evidence input:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
.return-observation span, .return-evidence legend span { color: #526174; font-weight: 400; }
.return-observation textarea, .incident-description textarea { display: block; margin-top: 5px; resize: vertical; font-size: 14px; font-weight: 400; }
.return-notes .observation-toggle { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 4px 4px 4px 0; border: 0; background: transparent; color: #1e3a5f; font-size: 14px; font-weight: 650; }
.observation-toggle:enabled:hover { text-decoration: underline; }
.observation-toggle + .return-observation { margin-top: 3px; }
.incident-description textarea::placeholder { color: #64748b; }
.return-evidence { display: grid; gap: 4px; }
.return-evidence legend { margin-bottom: 4px; padding: 0; }
.return-evidence label { display: flex; align-items: start; gap: 8px; min-height: 32px; padding-block: 5px; font-size: 14px; cursor: pointer; }
.return-evidence input { flex: none; margin-top: 3px; }
.return-evidence label span { min-width: 0; overflow-wrap: anywhere; }
.return-evidence small { display: block; color: #526174; font-size: 12px; }
.return-projection { padding: 8px 10px; border-inline-start: 2px solid #a16207; background: #fffbeb; }
.return-projection h3 { margin: 0 0 2px; color: #854d0e; font-size: 14px; font-weight: 700; }
.return-projection p { margin: 0; color: #172b44; font-size: 13px; line-height: 1.45; }
.return-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.return-actions button { min-height: 44px; }
.return-feedback { display: grid; gap: 8px; margin-bottom: 10px; font-size: 14px; }
.return-feedback .error { margin: 0; padding: 8px 12px; }
@media (max-width: 600px) {
  dialog.return-dialog.mobile-sheet { max-width: 100%; }
  dialog.return-dialog.return-receipt-dialog { --modal-inset: 16px; max-width: 100%; }
  .return-summary { grid-template-columns: minmax(0, 1fr); gap: 7px; }
  .return-form, .return-fields { gap: 11px; }
  .condition-option { padding-inline: 6px; gap: 5px; font-size: 13px; }
  .condition-option svg { width: 16px; height: 16px; }
  .return-actions .primary { flex: 1; }
  .return-recovery button { flex: 1 1 140px; }
}
</style>
