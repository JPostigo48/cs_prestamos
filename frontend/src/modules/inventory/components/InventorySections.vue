<script setup lang="ts">
defineOptions({ name: 'InventorySections' })
defineProps<{ active: 'resources' | 'categories' }>()
</script>
<template>
  <div class="inventory-toolbar">
    <nav class="inventory-sections" aria-label="Secciones de inventario">
      <RouterLink to="/app/admin/inventory" :aria-current="active === 'resources' ? 'page' : undefined">Recursos y ejemplares</RouterLink>
      <RouterLink to="/app/admin/inventory/categories" :aria-current="active === 'categories' ? 'page' : undefined">Categorías</RouterLink>
    </nav>
    <slot />
  </div>
</template>
<style scoped>
.inventory-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.inventory-sections { display: flex; flex-wrap: wrap; gap: 8px; }
.inventory-sections a { padding: 10px 14px; border: 1px solid #cbd5e1; border-radius: 10px; color: #475569; text-decoration: none; font-size: 14px; }
.inventory-sections [aria-current] { background: #1e3a5f; border-color: #1e3a5f; color: white; }
@media (max-width: 600px) { .inventory-toolbar > :deep(button) { flex: 1 1 100%; justify-content: center; } }
</style>
