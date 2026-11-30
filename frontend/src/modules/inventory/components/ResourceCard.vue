<script setup lang="ts">
import { computed } from 'vue'
import { Clock } from '@lucide/vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { useRoute } from 'vue-router'
import { resourceDestination } from '../catalog-query'
import { durationLabel, type Category, type Resource } from '../api/inventory-api'
import InventoryCompatibilityNotice from './InventoryCompatibilityNotice.vue'
import { availabilityLabel, exampleCount, verifiedAvailabilityCount } from '../inventory-presentation'
import type { InventoryCompatibility } from '../api/compatibility-contracts'
const props = defineProps<{ resource: Resource; category?: Category; management?: boolean; grouped?: boolean; listCompatibility?: InventoryCompatibility | null }>()
const count = computed(() => verifiedAvailabilityCount(props.resource))
const route = useRoute()
</script>
<template>
  <article class="panel resource-card" :class="{ grouped, management }">
    <div class="card-content">
      <span class="category-label">{{ category?.nombre || 'Categoría no disponible' }}</span>
      <h2>
        <RouterLink :to="resourceDestination(resource.id, route.query, management)">{{ resource.nombre }}</RouterLink>
      </h2>
      <p class="muted description">{{ resource.descripcion || 'Sin descripción registrada.' }}</p>
      <InventoryCompatibilityNotice v-if="listCompatibility === undefined || listCompatibility?.status !== resource.compatibility?.status" :compatibility="resource.compatibility" :management="management" />
      <footer>
        <StatusBadge :tone="count === null ? 'neutral' : count > 0 ? 'success' : 'danger'">{{ availabilityLabel(count) }}</StatusBadge>
        <span v-if="management" class="muted inventory-count">{{ resource.totalCopies === null ? 'Total en inventario sin verificar' : exampleCount(resource.totalCopies) + ' en inventario' }}</span>
        <span v-if="category" class="duration"><Clock :size="14" aria-hidden="true" /> {{ durationLabel({ ...category, tiempoMaximoPrestamoHoras: resource.durationHours ?? category.tiempoMaximoPrestamoHoras }) }}</span>
        <span class="detail-hint" aria-hidden="true">Ver detalle →</span>
      </footer>
      <slot />
    </div>
  </article>
</template>
<style scoped>
.resource-card {
  padding: 0 !important;
  overflow: hidden;
  margin-bottom: 0;
  transition: border-color .15s, box-shadow .15s;
  position: relative;
}
.resource-card:hover { border-color: #93c5fd; box-shadow: 0 4px 12px #0f172a0a; }
.resource-card:focus-within { outline: 2px solid #60a5fa; outline-offset: 2px; }
.card-content { padding: 20px; height: 100%; display: flex; flex-direction: column; align-items: start; }
.category-label { background: #f1f5f9; color: #475569; padding: 4px 10px; border-radius: 6px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; max-width: 100%; overflow-wrap: anywhere; }
.resource-card h2 { font-size: 18px; line-height: 1.3; margin: 16px 0 4px; overflow-wrap: anywhere; }
.resource-card h2 a { color: #0f172a; text-decoration: none; }
.resource-card h2 a::after { content: ''; position: absolute; inset: 0; }
.resource-card :deep(button) { position: relative; z-index: 1; margin-top: 12px; }
footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; width: 100%; border-top: 1px solid #f1f5f9; padding-top: 12px; margin-top: 20px; }
.duration { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: #64748b; }
.detail-hint { display: none; }
.management .card-content { padding: 16px; }
.management h2 { font-size: 14px; margin-top: 12px; }
.management .description { font-size: 12px; }
.management footer { margin-top: 12px; padding-top: 10px; }
.inventory-count { font-size: 12px; }
.management :deep(button) { width: 100%; background: #eff6ff; color: #1d4ed8; border-color: #dbeafe; font-size: 12px; font-weight: 700; }
.description {
  font-size: 14px;
  line-height: 1.6;
  flex: 1;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.resource-card:not(.management) { display: flex; }
.resource-card:not(.management) .card-content { flex: 1; min-width: 0; padding: 16px 18px; height: auto; }
.resource-card:not(.management) h2 { margin: 10px 0 4px; }
.resource-card:not(.management) .description { flex: none; margin: 0 0 14px; line-height: 1.45; -webkit-line-clamp: 3; }
.resource-card:not(.management) footer { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; justify-items: start; margin-top: auto; }
.resource-card:not(.management) .duration { grid-area: 1 / 2; }
.resource-card:not(.management) :is(.duration, .detail-hint) { padding-block: 5px; }
@media (max-width: 600px) {
  .card-content { padding: 16px; }
  .resource-card h2 { font-size: 16px; }
  .resource-card:not(.management) footer { column-gap: 6px; }
}
@media (max-width: 1023px) {
  .resource-card.grouped:not(.management) footer { grid-template-columns: minmax(0, 1fr) auto auto; }
  .grouped .detail-hint { display: inline; grid-area: 1 / 3; font-size: 12px; font-weight: 600; color: #2563eb; }
  .grouped.management h2 { margin-top: 12px; font-size: 14px; }
  .grouped.management .description { font-size: 12px; }
}
</style>
