<script setup lang="ts">
import { onMounted, ref } from 'vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import { operationError, operationMessage } from '../operation-presentation'
import { getLoanEvidence, getReturnPolicy, type Loan } from '../api/loans-api'
import type { LoanEvidence } from '../api/closure-contracts'
import type { ReturnPolicy } from '../return-policy'
import { useLoanClosure } from '../useLoanClosure'
import ClosureResult from './ClosureResult.vue'
import { inventoryActionAllowed, inventoryCompatibilityMessage, type InventoryCompatibility } from '../../inventory/api/compatibility-contracts'
const props = defineProps<{ loan: Loan; copyLabel: string; compatibility?: InventoryCompatibility | null }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const closure = useLoanClosure(props.loan.id, () => emit('changed'))
const { busy, locked, result, error, notice, pending, reconciled } = closure
const kind = ref<'' | 'PERDIDA' | 'ROBO'>(''), description = ref(''), confirmed = ref(false)
const evidence = ref<LoanEvidence[]>([]), evidenceIds = ref<string[]>([]), policy = ref<ReturnPolicy | null>(null), loading = ref(false)
async function load() {
  loading.value = true; error.value = ''
  try { const [p, e] = await Promise.all([getReturnPolicy(props.loan.id), getLoanEvidence(props.loan.id)]); policy.value = p; evidence.value = e.filter(e => e.type === 'PERDIDA') }
  catch (cause) { error.value = operationError(cause) }
  finally { loading.value = false }
}
async function confirm() {
  if (!inventoryActionAllowed(props.compatibility, 'release') || (kind.value !== 'PERDIDA' && kind.value !== 'ROBO') || props.loan.status !== 'ACTIVO' || !confirmed.value || !description.value.trim() || !policy.value || locked.value || busy.value) return
  await closure.send({ requestId: crypto.randomUUID(), kind: kind.value, confirmed: true, description: description.value.trim(), evidenceIds: [...evidenceIds.value] })
}
onMounted(() => { if (!locked.value) void load() })
</script>
<template>
  <ModalDialog title="Cerrar por pérdida o robo" :subtitle="copyLabel" :busy="busy || loading" @close="emit('close')">
    <p v-if="inventoryCompatibilityMessage(compatibility)" role="status">{{ inventoryCompatibilityMessage(compatibility) }} No se puede iniciar un cierre nuevo hasta verificar el ejemplar. El servidor comprobará nuevamente estas condiciones al cerrar.</p>
    <ClosureResult v-if="result" :loan="result" />
    <form v-else-if="policy && !locked" class="stack" @submit.prevent="confirm">
      <fieldset :disabled="busy" class="stack"><legend>Incidente terminal confirmado</legend>
        <p>No registra devolución ni inspección ficticia. No acredita recompensa. El ejemplar queda retenido.</p>
        <p>{{ policy.lossPolicy.criteria.condition }} · {{ policy.lossPolicy.consequence }}</p>
        <label>Tipo<select v-model="kind" required><option value="" disabled>Selecciona el tipo de incidente</option><option value="PERDIDA">Pérdida</option><option value="ROBO">Robo</option></select></label>
        <label>Descripción obligatoria<textarea v-model="description" required maxlength="1000" /></label>
        <fieldset><legend>Evidencias de pérdida del mismo préstamo</legend><label v-for="e in evidence" :key="e.id"><input v-model="evidenceIds" type="checkbox" :value="e.id" />{{ operationMessage(e.originalName, 'Evidencia de la incidencia') }}</label><p v-if="!evidence.length">No hay evidencias disponibles para adjuntar.</p></fieldset>
        <label><input v-model="confirmed" type="checkbox" required /> Confirmo la pérdida o robo y el cierre irreversible por incidencia, no una devolución.</label>
      </fieldset>
      <button class="primary" :disabled="!inventoryActionAllowed(compatibility, 'release') || (kind !== 'PERDIDA' && kind !== 'ROBO') || loan.status !== 'ACTIVO' || busy || !confirmed || !description.trim()">Confirmar cierre por incidencia</button>
    </form>
    <p v-if="loading" role="status">Consultando política y evidencias…</p>
    <button v-if="!loading && !policy && !locked" @click="load">Reintentar lectura</button>
    <div v-if="locked"><p role="alert">Resultado incierto; los datos originales permanecen guardados para evitar un cierre duplicado.</p><button :disabled="busy" @click="closure.check">Consultar cierre del préstamo</button><button v-if="pending && reconciled" :disabled="busy" @click="closure.retry">Reintentar la misma operación</button></div>
    <p v-if="error" class="error" role="alert">{{ error }}</p><p v-if="notice" role="status">{{ notice }}</p>
    <button :disabled="busy || loading" @click="emit('close')">Cerrar</button>
  </ModalDialog>
</template>
