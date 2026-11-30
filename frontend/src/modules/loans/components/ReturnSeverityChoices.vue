<script setup lang="ts">
import { ref, useId } from 'vue'
import { Check, CircleHelp } from '@lucide/vue'
import { severityText } from '../operation-presentation'
import type { Severity } from '../return-policy'
import type { SeverityChoice } from './return-severity-presentation'

defineProps<{ legend: string; choices: SeverityChoice[]; help?: string; combined?: boolean }>()
const value = defineModel<Severity | ''>({ required: true })
const group = useId()
const helpOpen = ref(false)
</script>

<template>
  <fieldset class="severity-group" :aria-labelledby="`${group}-legend`">
    <legend>
      <span class="severity-heading">
        <span :id="`${group}-legend`">{{ legend }}</span>
        <button v-if="help !== undefined" class="severity-help-trigger" type="button" :aria-expanded="helpOpen"
          :aria-controls="`${group}-help`" :aria-label="combined ? 'Ayuda para clasificar daño y faltantes' : `Ayuda: ${legend}`" @click="helpOpen = !helpOpen">
          <CircleHelp :size="17" aria-hidden="true" />
        </button>
      </span>
    </legend>
    <div v-if="help !== undefined" v-show="helpOpen" :id="`${group}-help`" class="severity-help">
      <p>Usa los criterios de la categoría y las condiciones vigentes al iniciar el préstamo. Los valores de la regla son previstos; el resultado muestra lo aplicado.</p>
      <p v-if="combined">Clasifica ambos y describe el hecho una sola vez. Se registra la mayor gravedad, sin sumar las opciones.</p>
      <p v-if="help">{{ help }}</p>
      <dl v-if="choices.some(choice => choice.helpCriterion)">
        <template v-for="choice in choices" :key="choice.severity">
          <template v-if="choice.helpCriterion">
            <dt>{{ severityText(choice.severity) }}</dt>
            <dd>{{ choice.helpCriterion }}</dd>
          </template>
        </template>
      </dl>
    </div>
    <div class="severity-grid">
      <label v-for="choice in choices" :key="choice.severity" class="severity-choice" :data-severity="choice.severity">
        <input v-model="value" type="radio" :name="group" :value="choice.severity" required
          :aria-labelledby="`${group}-${choice.severity}-label`" :aria-describedby="`${group}-${choice.severity}-criterion ${group}-${choice.severity}-impact`" />
        <span class="severity-card">
          <span :id="`${group}-${choice.severity}-label`" class="severity-label">{{ severityText(choice.severity) }}<span aria-hidden="true" class="severity-mark"><Check :size="12" :stroke-width="3" /></span></span>
          <span :id="`${group}-${choice.severity}-criterion`" class="severity-criterion">{{ choice.criterion }}</span>
          <span :id="`${group}-${choice.severity}-impact`" class="severity-impact">
            <span class="severity-trust"><strong>{{ choice.penalty }}</strong> <span>{{ choice.trustAtZero ? 'Confianza final prevista' : 'Puntos de confianza' }}</span></span>
            <span class="severity-days">
              <strong v-if="choice.suspension === 'indefinite'">Suspensión indefinida</strong>
              <template v-else-if="choice.suspension === null">Días de suspensión: no disponibles</template>
              <template v-else><strong>{{ choice.suspension }}</strong> Días de suspensión</template>
            </span>
          </span>
        </span>
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.severity-group { min-inline-size: 0; }
.severity-group legend { padding: 0; margin-bottom: 4px; font-size: 14px; font-weight: 650; }
.severity-heading { display: inline-flex; align-items: center; gap: 3px; min-height: 32px; }
.severity-group .severity-help-trigger { display: inline-grid; place-items: center; width: 34px; height: 34px; padding: 0; border: 0; background: transparent; color: #526174; }
.severity-group .severity-help-trigger:hover, .severity-group .severity-help-trigger[aria-expanded='true'] { background: #f1f5f9; color: #172b44; }
.severity-help { margin-bottom: 8px; padding: 8px 11px; border-inline-start: 2px solid #cbd5e1; background: #f8fafc; color: #526174; font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
.severity-help p, .severity-help dl, .severity-help dd { margin: 0; }
.severity-help p + p, .severity-help dl, .severity-help dd + dt { margin-top: 5px; }
.severity-help dt { font-weight: 650; color: #172b44; }
.severity-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.severity-choice { position: relative; min-inline-size: 0; --severity-ink: #854d0e; --severity-line: #a16207; --severity-wash: #fefce8; }
.severity-choice[data-severity='MODERADA'] { --severity-ink: #9a3412; --severity-line: #c2410c; --severity-wash: #fff7ed; }
.severity-choice[data-severity='GRAVE'] { --severity-ink: #991b1b; --severity-line: #b91c1c; --severity-wash: #fff1f2; }
.severity-choice input { position: absolute; inline-size: 1px; block-size: 1px; inset: 50% auto auto 50%; clip-path: inset(50%); }
.severity-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  height: 100%;
  padding: 9px 11px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #fff;
  color: #172b44;
  line-height: 1.35;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.severity-label { display: flex; align-items: center; justify-content: space-between; gap: 7px; color: var(--severity-ink); font-size: 14px; font-weight: 750; }
.severity-mark { display: grid; place-items: center; flex: 0 0 16px; height: 16px; border: 1px solid #64748b; border-radius: 50%; }
.severity-mark svg { visibility: hidden; }
.severity-criterion { color: #526174; font-size: 13px; }
.severity-impact { display: grid; gap: 3px; margin-top: auto; padding-top: 6px; border-top: 1px solid #e2e8f0; color: #526174; font-size: 12px; }
.severity-trust { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 6px; }
.severity-impact strong { color: var(--severity-ink); font-weight: 700; font-variant-numeric: tabular-nums; }
.severity-trust strong { font-size: 22px; line-height: 1.15; }
.severity-choice input:enabled:not(:checked) + .severity-card:hover { background: #f8fafc; border-color: #64748b; }
.severity-choice input:checked + .severity-card { background: var(--severity-wash); border-color: var(--severity-line); box-shadow: inset 0 0 0 1px var(--severity-line); }
.severity-choice input:checked + .severity-card .severity-mark { border-color: var(--severity-ink); background: var(--severity-ink); color: white; }
.severity-choice input:checked + .severity-card .severity-mark svg { visibility: visible; }
.severity-choice input:focus-visible + .severity-card { outline: 2px solid #2563eb; outline-offset: 2px; }
.severity-choice input:disabled + .severity-card { opacity: .65; cursor: not-allowed; }
.severity-help-trigger:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
@media (forced-colors: active) {
  .severity-choice input:checked + .severity-card .severity-mark { color: Highlight; }
}
@media (max-width: 600px) {
  .severity-grid { grid-template-columns: minmax(0, 1fr); gap: 6px; }
  .severity-card { padding: 8px 10px; gap: 4px; }
  .severity-impact { padding-top: 4px; }
  .severity-trust strong { font-size: 19px; }
}
</style>
