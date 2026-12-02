<script setup lang="ts">
import { ref } from 'vue'
import { getCategories, getInventoryCompatibility, durationLabel, type Category } from '../api/inventory-api'
import { inventoryActionAllowed } from '../api/compatibility-contracts'
import InventoryCompatibilityNotice from '../components/InventoryCompatibilityNotice.vue'
import { setCategoryActive, readCategory } from '../api/categories-api'
import { mutationConfirmation, pendingMutation } from '../../../shared/api/mutation-guard'
import { errorMessage, useRemote } from '../../../shared/composables/useRemote'
import RemoteState from '../../../shared/components/RemoteState.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import CategoryEditorDialog from '../components/CategoryEditorDialog.vue'
import CategoryDeleteDialog from '../components/CategoryDeleteDialog.vue'
import CategoryIcon from '../components/CategoryIcon.vue'
import InventorySections from '../components/InventorySections.vue'

const categories = useRemote(getCategories)
const compatibility = useRemote(getInventoryCompatibility)
const editing = ref(false), selected = ref<Category | null>(null), deleting = ref<Category | null>(null)
const busy = ref(false), error = ref(''), notice = ref('')
function edit(category: Category | null) { if (!category && (compatibility.loading.value || compatibility.error.value || !inventoryActionAllowed(compatibility.data.value, 'create'))) return; selected.value = category; editing.value = true }
async function toggle(category: Category) {
  if (busy.value || (!category.activo && (compatibility.loading.value || compatibility.error.value || !inventoryActionAllowed(compatibility.data.value, 'activate')))) return
  busy.value = true; error.value = ''; notice.value = ''
  try {
    await setCategoryActive(category.id, !category.activo)
    notice.value = category.activo ? 'Categoría desactivada. Todos los datos se conservan.' : 'Categoría activada. Las nuevas reservas requieren políticas publicadas completas.'
    await categories.refresh()
  } catch (cause) { error.value = errorMessage(cause) }
  finally { busy.value = false }
}
async function consult(category: Category) {
  if (busy.value) return
  busy.value = true; error.value = ''; notice.value = ''
  try {
    const confirm = mutationConfirmation()
    const result = await readCategory(category.id)
    if (result.id !== category.id || typeof result.activo !== 'boolean') throw new Error('No se confirmó el estado actual.')
    confirm('category-active:' + category.id)
    notice.value = `Estado consultado: ${result.activo ? 'activa' : 'inactiva'}.`
    await categories.refresh()
  } catch (cause) { error.value = errorMessage(cause) }
  finally { busy.value = false }
}
</script>
<template>
  <InventorySections active="categories"><button class="primary" :disabled="busy || compatibility.loading.value || !!compatibility.error.value || !inventoryActionAllowed(compatibility.data.value, 'create')" @click="edit(null)">Nueva categoría</button></InventorySections>
  <RemoteState :loading="compatibility.loading.value" :error="compatibility.error.value" @retry="compatibility.refresh"><InventoryCompatibilityNotice :compatibility="compatibility.data.value" management /></RemoteState>
  <p v-if="error" class="error" role="alert">{{ error }}</p><p v-if="notice" role="status">{{ notice }}</p>
  <RemoteState :loading="categories.loading.value" :error="categories.error.value" @retry="categories.refresh">
    <div class="category-list">
      <article v-for="category in categories.data.value" :key="category.id" class="panel category-item">
        <div>
          <div class="category-name">
            <h2><CategoryIcon :name="category.nombre" :size="18" /><span>{{ category.nombre }}</span></h2>
            <StatusBadge :tone="category.activo ? 'success' : 'neutral'">{{ category.activo ? 'Activa' : 'Inactiva' }}</StatusBadge>
          </div>
          <p v-if="category.descripcion" class="category-description">{{ category.descripcion }}</p>
        </div>
        <dl><div><dt>Duración general</dt><dd>{{ durationLabel(category) }}</dd></div><div><dt>Recursos</dt><dd>{{ category.resourceCount }}</dd></div><div><dt>Ejemplares</dt><dd>{{ category.copyCount }}</dd></div></dl>
        <div class="row category-actions"><button :disabled="busy" @click="edit(category)">Editar</button><button :disabled="busy || pendingMutation('category-active:' + category.id) || (!category.activo && (compatibility.loading.value || !!compatibility.error.value || !inventoryActionAllowed(compatibility.data.value, 'activate')))" @click="toggle(category)">{{ category.activo ? 'Desactivar' : 'Activar' }}</button><button v-if="pendingMutation('category-active:' + category.id)" :disabled="busy" @click="consult(category)">Consultar estado</button><button :disabled="busy" @click="deleting = category">Eliminar</button></div>
      </article>
      <p v-if="categories.data.value?.length === 0" class="panel">No hay categorías registradas.</p>
    </div>
  </RemoteState>
  <CategoryEditorDialog v-if="editing" :category="selected" :compatibility="compatibility.loading.value || compatibility.error.value ? null : compatibility.data.value" @close="editing = false" @changed="categories.refresh" />
  <CategoryDeleteDialog v-if="deleting" :category="deleting" @close="deleting = null" @changed="categories.refresh" />
</template>
<style scoped>
.category-list { display: grid; gap: 10px; }
.category-item { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); align-items: start; gap: 12px 16px; margin: 0; padding: 14px 16px; }
.category-name { display: flex; gap: 6px 10px; align-items: center; flex-wrap: wrap; }
.category-item h2 { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 18px; margin: 0; overflow-wrap: anywhere; }
.category-item h2 > svg { flex: none; color: #64748b; }
.category-description { color: #64748b; overflow-wrap: anywhere; font-size: 14px; margin: 4px 0 0; max-width: 68ch; }
.category-item dl { display: grid; grid-template-columns: minmax(0, 1.3fr) repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0; }
.category-item dt { color: #64748b; font-size: 12px; }
.category-item dd { margin: 4px 0 0; font-weight: 700; font-size: 14px; }
.category-actions { grid-column: 1 / -1; gap: 8px; }
@media (min-width: 1200px) {
  .category-item { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr) auto; }
  .category-actions { grid-column: auto; justify-content: end; }
}
@media (max-width: 600px) { .category-item { grid-template-columns: minmax(0, 1fr); } .category-actions button { flex: 1; min-height: 44px; } }
</style>
