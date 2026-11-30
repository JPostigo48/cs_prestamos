<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import { errorMessage, useRemote } from '../../../shared/composables/useRemote'
import { mutationConfirmation, pendingMutation } from '../../../shared/api/mutation-guard'
import { categoryDeleteKey, deleteCategory, readCategory, readDeletionPreview, setCategoryActive, type DeletionPreview } from '../api/categories-api'
import type { Category } from '../api/inventory-api'

const props = defineProps<{ category: Category }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const preview = useRemote(signal => readDeletionPreview(props.category.id, signal))
const previous = shallowRef<DeletionPreview | null>(null)
watch(preview.data, value => { if (value) previous.value = value })
const context = computed(() => preview.data.value ?? previous.value)
const dependencyLabels = new Map([
  ['reservas', 'Reservas'], ['prestamos', 'Préstamos'], ['observaciones_ejemplar', 'Observaciones de ejemplares'],
  ['inspecciones_devolucion', 'Inspecciones de devolución'], ['versiones_regla', 'Versiones de reglas'],
  ['versiones_terminos', 'Versiones de términos'], ['auditorias_usuario', 'Registros de auditoría'],
  ['operaciones_pendientes', 'Ejemplares prestados o reservados'],
])
const busy = ref(false), error = ref(''), notice = ref(''), needsConsult = ref(false)
async function consult() {
  if (busy.value || preview.loading.value) return
  const confirm = mutationConfirmation()
  await preview.refresh()
  if (!preview.error.value && preview.data.value) {
    // Una lectura nueva confirma que la categoría aún existe, no autoriza el DELETE.
    confirm(categoryDeleteKey(props.category.id))
    needsConsult.value = false
    notice.value = 'Dependencias actualizadas. Se volverán a comprobar antes de eliminar.'
    emit('changed')
    if (pendingMutation('category-active:' + props.category.id)) {
      try {
        await readCategory(props.category.id)
        confirm('category-active:' + props.category.id)
      } catch (cause) { error.value = errorMessage(cause) }
    }
  }
}
async function mutate(kind: 'delete' | 'deactivate') {
  if (busy.value || preview.loading.value || (kind === 'delete' && (needsConsult.value || preview.error.value || !preview.data.value?.canDelete || pendingMutation(categoryDeleteKey(props.category.id))))) return
  busy.value = true; error.value = ''; notice.value = ''
  try {
    if (kind === 'delete') await deleteCategory(props.category.id)
    else await setCategoryActive(props.category.id, false)
    emit('changed'); emit('close')
  } catch (cause) {
    error.value = errorMessage(cause)
    needsConsult.value = true
  } finally { busy.value = false }
}
</script>
<template>
  <ModalDialog title="Eliminar categoría" :subtitle="category.nombre" :busy="busy || preview.loading.value" @close="emit('close')">
    <div class="deletion-context stack">
      <p>Eliminar es irreversible. Si solo quieres impedir nuevas operaciones, desactiva la categoría para conservar sus datos.</p>
      <p v-if="preview.loading.value" role="status">Consultando dependencias…</p>
      <p v-if="preview.error.value" class="error" role="alert">{{ preview.error.value }} No se confirma ningún borrado.</p>
      <p v-if="error" class="error" role="alert">{{ error }} Vuelve a consultar las dependencias antes de repetir el intento.</p>
      <p v-if="notice" role="status">{{ notice }}</p>
      <p v-if="context && (needsConsult || preview.error.value)">Se muestra la última consulta informativa; puede estar desactualizada.</p>
      <template v-if="context">
        <dl class="affected-counts">
          <div><dt>Recursos</dt><dd>{{ context.canDelete ? context.wouldDelete.resources : context.resourceCount }}</dd></div>
          <div><dt>Ejemplares</dt><dd>{{ context.canDelete ? context.wouldDelete.copies : context.copyCount }}</dd></div>
          <div><dt>Accesorios</dt><dd>{{ context.canDelete ? context.wouldDelete.accessories : context.accessoryIds.length }}</dd></div>
        </dl>
        <template v-if="!context.canDelete">
          <h3>Dependencias que impiden eliminar</h3>
          <ul><li v-for="blocker in context.blockers" :key="blocker.dependency">{{ dependencyLabels.get(blocker.dependency) || 'Otros registros vinculados' }}: {{ blocker.count }}</li></ul>
        </template>
        <p v-else>Según la última consulta, se eliminarían la categoría y los recursos, ejemplares y accesorios indicados. Se verificarán las dependencias antes de eliminar.</p>
      </template>
      <p>No se borran préstamos, reservas, reglas, términos, sanciones, auditorías ni ningún registro histórico.</p>
      <div class="row">
        <button :disabled="busy || preview.loading.value" @click="consult">Consultar previsualización</button>
        <button :disabled="busy || preview.loading.value" @click="mutate('deactivate')">Desactivar y conservar datos</button>
        <button class="danger" :disabled="busy || preview.loading.value || !!preview.error.value || !preview.data.value?.canDelete || needsConsult || pendingMutation(categoryDeleteKey(category.id))" @click="mutate('delete')">Eliminar definitivamente</button>
      </div>
    </div>
  </ModalDialog>
</template>
<style scoped>
.deletion-context { font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.deletion-context h3 { margin: 0; font-size: 15px; }
.deletion-context ul { padding-left: 20px; list-style: disc; }
.affected-counts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 8px 0; border-block: 1px solid #e2e8f0; }
.affected-counts dt { color: #475569; font-size: 13px; }
.affected-counts dd { margin: 0; font-weight: 700; }
.danger { background: #b91c1c; color: white; }
@media (max-width: 600px) { .deletion-context .row > button { width: 100%; } }
</style>
