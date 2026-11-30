<script setup lang="ts">
import { computed, useId } from 'vue'
import { Package } from '@lucide/vue'

const props = defineProps<{ parts: { id: string; nombre: string }[]; modelValue: Record<string, boolean | null>; disabled: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: Record<string, boolean | null>] }>()
const titleId = useId()
const received = computed(() => props.parts.filter(part => props.modelValue[part.id] === true).length)
</script>
<template>
  <p v-if="!parts.length" class="accessories-empty"><Package :size="18" aria-hidden="true" /> Sin accesorios</p>
  <fieldset v-else :disabled="disabled" :aria-labelledby="titleId" class="accessories-checklist">
    <div class="accessories-heading">
      <h3 :id="titleId"><Package :size="18" aria-hidden="true" /> Accesorios</h3>
      <span role="status">{{ received }} de {{ parts.length }} recibidos</span>
    </div>
    <div class="accessories-rows">
      <label v-for="part in parts" :key="part.id" class="accessories-row">
        <span>{{ part.nombre }}</span>
        <select
          :value="typeof modelValue[part.id] === 'boolean' ? String(modelValue[part.id]) : ''"
          :data-state="modelValue[part.id] === true ? 'received' : modelValue[part.id] === false ? 'missing' : 'pending'"
          required
          @change="emit('update:modelValue', { ...modelValue, [part.id]: ($event.target as HTMLSelectElement).value === '' ? null : ($event.target as HTMLSelectElement).value === 'true' })"
        >
          <option value="">Sin verificar</option>
          <option value="true">Recibido</option>
          <option value="false">Faltante</option>
        </select>
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.accessories-empty, .accessories-checklist { min-width: 0; margin: 0; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }
.accessories-empty, .accessories-heading h3 { display: flex; align-items: center; gap: 8px; color: #172b44; font-size: 14px; font-weight: 650; line-height: 1.35; }
.accessories-heading h3 { margin: 0; }
.accessories-empty svg, .accessories-heading svg { flex: none; color: #526174; }
.accessories-heading { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 3px 12px; margin-bottom: 6px; }
.accessories-heading span { color: #526174; font-size: 13px; font-variant-numeric: tabular-nums; }
.accessories-row { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; padding-block: 3px; border-top: 1px solid #e2e8f0; font-size: 14px; }
.accessories-row span { min-width: 0; overflow-wrap: anywhere; }
.accessories-row select { flex: 0 0 9rem; min-width: 0; width: 9rem; min-height: 44px; margin: 0; color: #526174; }
.accessories-row select[data-state='received'] { color: #065f46; background-color: #ecfdf5; }
.accessories-row select[data-state='missing'] { color: #991b1b; background-color: #fff1f2; }
.accessories-row option { color: #172b44; background-color: #fff; }
</style>
