<script setup lang="ts">
import type { Loan } from '../api/loans-api'
import { onMounted, ref } from 'vue'
import { dateTime } from '../../../shared/format'
import { closedCopyCondition, consequenceLabel, operationMessage, severityText, suspensionText } from '../operation-presentation'
import ClosureHistoryNotice from './ClosureHistoryNotice.vue'
defineProps<{ loan: Loan }>()
const heading = ref<HTMLElement>()
onMounted(() => heading.value?.focus())
</script>
<template>
  <section class="panel stack" role="status" aria-label="Resultado del cierre">
    <ClosureHistoryNotice :loan="loan" />
    <template v-if="loan.closure">
    <h3 ref="heading" tabindex="-1">{{ loan.closure?.reason === 'DEVOLUCION' ? 'Devolución real confirmada' : 'Cierre por ' + (loan.closure?.reason === 'ROBO' ? 'robo' : 'pérdida') }}</h3>
    <p>Fecha de cierre: <time :datetime="loan.closure.effectiveAt">{{ dateTime(loan.closure.effectiveAt) }}</time></p>
    <template v-if="loan.copy">
      <p>Condición física: {{ closedCopyCondition(loan.copy.condicionFisica) }} · {{ loan.copy.habilitado ? 'Habilitado' : 'Deshabilitado' }}.</p>
      <p v-if="loan.copy.estado === 'NO_DISPONIBLE'">Retenido: no puede prestarse sin revisión y disponibilidad confirmada.</p>
      <p v-else>Registrado como libre al cerrar. Vuelve a verificar la disponibilidad antes de prestar.</p>
    </template>
    <p v-else>Estado físico y disponibilidad del ejemplar sin confirmar.</p>
    <ul v-if="loan.consequences?.length"><li v-for="c in loan.consequences" :key="c.violationId">{{ consequenceLabel[c.kind] ?? 'Consecuencia registrada (tipo no reconocido)' }}<template v-if="c.severity"> · {{ severityText(c.severity) }}</template>: descuento efectivo acumulado {{ c.effectivePenaltyTotal }} puntos. {{ suspensionText(c.suspensionType, c.suspensionDays) }}.</li></ul>
    <p v-if="loan.closureHistory === 'AVAILABLE' && loan.consequences?.length === 0">Sin consecuencias sancionadoras registradas.</p>
    <p v-if="loan.reward">Recompensa: {{ operationMessage(loan.reward.reason, 'Motivo no disponible') }} · {{ loan.reward.effectivePoints }} {{ loan.reward.effectivePoints === 1 ? 'punto efectivo' : 'puntos efectivos' }} (calculados: {{ loan.reward.calculatedPoints }}). Confianza: de {{ loan.reward.previousTrust }} a {{ loan.reward.resultingTrust }}.</p>
    <p v-else-if="loan.closureHistory === 'AVAILABLE' && loan.reward === null">Sin recompensa.</p>
    <p v-if="loan.cancelledReservationIds">Reservas canceladas: {{ loan.cancelledReservationIds.length }}.</p>
    </template>
  </section>
</template>
