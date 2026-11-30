<script setup lang="ts">
import { computed } from 'vue'
import type { InventoryCompatibility } from '../api/compatibility-contracts'
import { availabilityNotice } from '../inventory-presentation'
const props = defineProps<{ compatibility: InventoryCompatibility | null | undefined; management?: boolean }>()
const message = computed(() => availabilityNotice(props.compatibility, props.management))
</script>
<template>
  <p v-if="message" class="inventory-compatibility-notice" role="status">{{ message }}</p>
</template>
<style scoped>
.inventory-compatibility-notice { margin: 0 0 10px; padding: 8px 12px; border-inline-start: 3px solid #cbd5e1; background: #f8fafc; color: #475569; font-size: .875rem; line-height: 1.45; }
</style>
