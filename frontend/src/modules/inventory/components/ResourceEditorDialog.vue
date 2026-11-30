<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  saveResource,
  saveAccessories,
  saveLoanPolicy,
  getAccessories,
  getResource,
  type AccessoryInput,
  durationLabel,
  type Category,
  type Resource,
} from '../api/inventory-api'
import CopyManager from './CopyManager.vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import RemoteState from '../../../shared/components/RemoteState.vue'
import { errorMessage, useRemote } from '../../../shared/composables/useRemote'
import { getSession } from '../../auth/api/auth-api'
import { Package, ClipboardList, Clock, Layers } from '@lucide/vue'
import { inventoryActionAllowed, type InventoryCompatibility } from '../api/compatibility-contracts'
import InventoryCompatibilityNotice from './InventoryCompatibilityNotice.vue'
const props = defineProps<{ resource: Resource | null; categories: Category[]; compatibility?: InventoryCompatibility | null }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const id = ref(props.resource?.id ?? null),
  name = ref(props.resource?.nombre ?? ''),
  categoryId = ref(props.resource?.categoriaId ?? ''),
  description = ref(props.resource?.descripcion ?? '')
const parts = ref(''),
  hours = ref<number | '' | null>(null),
  sending = ref(false),
  error = ref(''),
  notice = ref('')
const copyBusy = ref(false)
const section = ref<'basic' | 'copies' | 'parts' | 'policy'>('basic')
const busy = computed(() => sending.value || copyBusy.value)
const category = computed(() => props.categories.find((c) => c.id === categoryId.value))
const canConfigure = getSession()?.user.role === 'ADMINISTRADOR'
const accessories = useRemote(signal => id.value ? getAccessories(id.value, signal) : Promise.resolve(null), id)
const details = useRemote(signal => id.value ? getResource(id.value, signal) : Promise.resolve(null), id)
const compatibility = computed(() => {
  if (!id.value) return props.compatibility ?? null
  if (details.loading.value || details.error.value) return null
  return details.data.value ? details.data.value.compatibility : props.resource?.compatibility ?? null
})
const descriptiveOnly = computed(() => !inventoryActionAllowed(compatibility.value, 'manageCopy'))
const existingParts = ref<AccessoryInput[]>([])
watch(accessories.data, value => { if (value) existingParts.value = value.items.map(item => ({ ...item })) })
watch(details.data, value => { if (value) hours.value = value.loanPolicy.durationHours })
async function save() {
  if (busy.value || !canConfigure || (!id.value && !inventoryActionAllowed(compatibility.value, 'create'))) return
  sending.value = true
  error.value = ''
  notice.value = ''
  try {
    const result = await saveResource(id.value, {
      nombre: name.value.trim(),
      categoriaId: id.value && descriptiveOnly.value ? details.data.value?.categoriaId ?? props.resource?.categoriaId ?? categoryId.value : categoryId.value,
      ...(description.value.trim()
        ? { descripcion: description.value.trim() }
        : id.value
          ? { descripcion: null }
          : {}),
    }, { descriptiveOnly: !!id.value && descriptiveOnly.value })
    if (id.value === result.id) await details.refresh()
    else id.value = result.id // El nuevo ID inicia la consulta automáticamente.
    notice.value =
      'Datos básicos confirmados. Ejemplares, accesorios y excepción de duración se guardan por separado.'
    emit('changed')
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    sending.value = false
  }
}
async function extra(kind: 'parts' | 'policy') {
  if (!id.value || busy.value || !canConfigure) return
  sending.value = true
  error.value = ''
  notice.value = ''
  try {
    if (kind === 'parts') {
      if (accessories.loading.value || accessories.error.value || !accessories.data.value)
        throw new Error('Consulta los accesorios actuales antes de reemplazarlos.')
      const names = parts.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      if (new Set(names).size !== names.length) throw new Error('No repitas nombres de accesorios.')
      await saveAccessories(id.value, [...existingParts.value, ...names.map(nombre => ({ nombre }))])
      parts.value = ''
      await accessories.refresh()
      notice.value = 'Lista de accesorios guardada.'
    } else {
      if (details.loading.value || details.error.value || !details.data.value)
        throw new Error('Consulta la duración actual antes de modificarla.')
      const duration = hours.value === '' ? null : hours.value
      if (duration !== null && (!Number.isInteger(duration) || duration < 1 || duration > 2147483647))
        throw new Error('La duración debe ser un entero positivo.')
      await saveLoanPolicy(id.value, duration)
      await details.refresh()
      notice.value = duration === null ? 'Herencia de categoría confirmada por el servidor.' : 'Excepción de duración confirmada por el servidor.'
    }
    emit('changed')
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    sending.value = false
  }
}
</script>
<template>
  <ModalDialog
    :title="id ? 'Editar recurso' : 'Nuevo recurso'"
    :subtitle="resource?.nombre"
    :busy="busy"
    @close="emit('close')"
  >
    <div class="resource-editor">
    <RemoteState v-if="id && section !== 'policy' && (details.loading.value || details.error.value)" :loading="details.loading.value" :error="details.error.value" @retry="details.refresh" />
    <InventoryCompatibilityNotice v-if="!id || details.data.value" :compatibility="compatibility" management />
    <nav v-if="id" class="editor-tabs" aria-label="Secciones del recurso"><button :aria-pressed="section === 'basic'" :disabled="busy" @click="section = 'basic'"><Package :size="16" aria-hidden="true" /> Recurso</button><button :aria-pressed="section === 'copies'" :disabled="busy" @click="section = 'copies'"><Layers :size="16" aria-hidden="true" /> Ejemplares</button><button :aria-pressed="section === 'parts'" :disabled="busy" @click="section = 'parts'"><ClipboardList :size="16" aria-hidden="true" /> Accesorios</button><button :aria-pressed="section === 'policy'" :disabled="busy" @click="section = 'policy'"><Clock :size="16" aria-hidden="true" /> Duración</button></nav>
    <form v-show="section === 'basic'" class="stack" @submit.prevent="save">
      <fieldset :disabled="busy || !canConfigure" class="basic-fields">
        <legend>Datos del recurso</legend>
        <label>Nombre<input v-model="name" required maxlength="180" /></label>
        <label
          >Categoría<select v-model="categoryId" required :disabled="!!id && descriptiveOnly">
            <option value="">Seleccionar</option>
            <option v-if="categoryId && !category" :value="categoryId" disabled>Categoría actual no disponible</option>
            <option v-for="item in categories" :key="item.id" :value="item.id" :disabled="item.activo === false">
              {{ item.nombre }}{{ item.activo === false ? ' (inactiva)' : '' }}
            </option>
          </select></label
        >
        <label class="full-field">Descripción<textarea v-model="description" rows="3" /></label>
        <p v-if="category" class="category-policy full-field"><Clock :size="16" aria-hidden="true" />
          Duración predeterminada de la categoría: {{ durationLabel(category) }}.
        </p>
        <button v-if="canConfigure" class="primary full-field" :disabled="sending || !name.trim() || !categoryId || (!descriptiveOnly && category?.activo === false) || (!id && !inventoryActionAllowed(compatibility, 'create'))">
          Guardar datos básicos
        </button>
      </fieldset>
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <template v-if="id"
      ><section v-show="section === 'copies'" class="editor-section"><CopyManager
        :key="id"
        :resource-id="id"
        :disabled="sending"
        :compatibility="details.loading.value || details.error.value ? null : compatibility"
        @busy="copyBusy = $event"
        @changed="emit('changed')"
      /></section>
      <section v-show="section === 'parts'" class="editor-section">
      <h3>Partes y accesorios</h3>
      <RemoteState :loading="accessories.loading.value" :error="accessories.error.value" @retry="accessories.refresh">
        <ul v-if="existingParts.length" class="accessory-fields"><li v-for="(item, index) in existingParts" :key="item.id">
          <label>Nombre del accesorio<input v-model="item.nombre" maxlength="120" :disabled="sending || !canConfigure" /></label>
          <button v-if="canConfigure" type="button" :disabled="sending" :aria-label="'Retirar ' + item.nombre" @click="existingParts.splice(index, 1)">Retirar</button>
        </li></ul>
        <p v-if="accessories.data.value?.items.length === 0" class="muted">No hay accesorios registrados.</p>
      </RemoteState>
      <p v-if="!canConfigure">Solo un administrador puede modificar accesorios y duración individual.</p>
      <form v-if="canConfigure" class="stack" @submit.prevent="extra('parts')">
        <label>Nuevos accesorios separados por coma<textarea v-model="parts" :disabled="sending || accessories.loading.value || !!accessories.error.value" /></label>
        <p>
          Se guardará la lista completa. Los accesorios que retires dejarán de aparecer en el recurso, pero se conservarán en su historial.
        </p>
        <button class="primary" :disabled="sending || accessories.loading.value || !!accessories.error.value || !accessories.data.value">Guardar lista de accesorios</button>
      </form></section>
      <form v-show="section === 'policy'" class="stack editor-section" @submit.prevent="extra('policy')">
        <h3>Duración del préstamo</h3>
        <p class="category-policy">{{ category ? 'Regla de la categoría: ' + durationLabel(category) + '.' : 'Selecciona una categoría para conocer su regla.' }} La excepción se aplica únicamente a este recurso.</p>
        <RemoteState :loading="details.loading.value" :error="details.error.value" @retry="details.refresh">
          <p v-if="details.data.value">Duración efectiva guardada: {{ details.data.value.loanPolicy.effectiveDurationHours }} horas. {{ details.data.value.loanPolicy.source === 'RESOURCE' ? 'Excepción individual.' : 'Heredada de categoría.' }}</p>
        </RemoteState>
        <p>Deja las horas vacías para volver a heredar la categoría. Solo afecta a nuevas operaciones.</p>
        <label
          >Horas máximas<input
            v-model.number="hours"
            type="number"
            min="1"
            max="2147483647"
            step="1"
            :disabled="sending || !canConfigure || details.loading.value || !!details.error.value" /></label
        ><button v-if="canConfigure" class="primary" :disabled="sending || details.loading.value || !!details.error.value || !details.data.value">Guardar duración individual</button>
      </form>
    </template>
    <p v-else>Guarda el recurso antes de añadir ejemplares o accesorios.</p>
    <button type="button" :disabled="busy" @click="emit('close')">Cerrar editor</button>
    </div>
  </ModalDialog>
</template>
<style scoped>
.editor-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding-bottom: 8px; margin-bottom: 12px; border-bottom: 1px solid #e2e8f0; }
.editor-tabs button { display: flex; gap: 5px; align-items: center; font-size: 13px; font-weight: 700; border-color: transparent; padding: 8px; }
.editor-tabs [aria-pressed='true'] { color: #1e3a5f; background: #e8edf4; }
.basic-fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; border: 0; padding: 0; margin: 0; min-width: 0; }
.basic-fields legend { font-size: 14px; font-weight: 700; margin-bottom: 8px; }
.resource-editor label { font-size: 12px; color: #64748b; font-weight: 700; }
.resource-editor :is(input,select,textarea) { display: block; width: 100%; margin-top: 6px; font-weight: 400; }
.full-field { grid-column: 1 / -1; }
.category-policy { display: flex; align-items: start; gap: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; font-size: 12px; color: #64748b; line-height: 1.6; }
.editor-section { margin: 0 0 12px; }
.editor-section h3 { font-size: 15px; font-weight: 800; }
.editor-section p { font-size: 13px; line-height: 1.5; }
.accessory-fields { display: grid; gap: 8px; list-style: none; padding: 0; }
.accessory-fields li { display: flex; align-items: end; gap: 8px; }
.accessory-fields label { flex: 1; min-width: 0; }
.resource-editor > button:last-child { margin-top: 8px; background: #f1f5f9; font-weight: 700; }
@media (max-width: 480px) { .basic-fields { grid-template-columns: minmax(0, 1fr); } }
</style>
