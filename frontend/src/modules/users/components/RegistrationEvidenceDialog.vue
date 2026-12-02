<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import { getRegistrationRequest, getRegistrationEvidenceUrl, type RegistrationRequest } from '../api/users-admin-api'
import { registrationEvidenceMetadata, registrationImageSource } from '../../auth/registration-image'
import { useSessionContext } from '../../auth/useSessionContext'
import { errorMessage } from '../../../shared/composables/useRemote'

const props = defineProps<{ request: RegistrationRequest }>()
const emit = defineEmits<{ close: []; imageError: [] }>()
const context = useSessionContext()
const loading = ref(false)
const error = ref('')
const files = ref<{ kind: 'pdf' | 'image'; url: string; name: string; type: string }[]>([])
let controller: AbortController | null = null
let generation = 0
let expiration: ReturnType<typeof setTimeout> | null = null
function cleanup() {
  generation++
  if (expiration) clearTimeout(expiration)
  expiration = null
  controller?.abort()
  controller = null
  for (const file of files.value) if (file.kind === 'image') URL.revokeObjectURL(file.url)
  files.value = []
}
async function load() {
  cleanup()
  if (!context.isCurrent()) return
  const current = generation
  const signal = (controller = new AbortController()).signal
  // The existing storage signature lives 15 minutes; do not extend it after a slow response.
  const deadline = performance.now() + 14 * 60 * 1000
  loading.value = true
  error.value = ''
  try {
    const detail = await getRegistrationRequest(props.request.id, signal)
    if (signal.aborted || current !== generation || !context.isCurrent() || detail.id !== props.request.id) return
    for (let index = 0; index < detail.evidence.length; index++) {
      const information = detail.evidence[index]?.information
      const metadata = registrationEvidenceMetadata(information)
      if (metadata?.kind === 'pdf') {
        const url = await getRegistrationEvidenceUrl(detail.id, index, signal)
        if (signal.aborted || current !== generation || !context.isCurrent()) return
        if (performance.now() >= deadline) throw new Error('El enlace venció. Vuelve a preparar el PDF.')
        files.value.push({ kind: 'pdf', url, name: metadata.originalName, type: 'PDF' })
        expiration = setTimeout(() => { cleanup(); error.value = 'El enlace venció. Vuelve a preparar el PDF.' }, Math.max(0, deadline - performance.now()))
      } else {
        const image = registrationImageSource(information)
        if (!image) throw new Error('La imagen no está disponible.')
        const blob = await (await fetch(image, { signal })).blob()
        if (signal.aborted || current !== generation || !context.isCurrent()) return
        files.value.push({ kind: 'image', url: URL.createObjectURL(blob), name: 'Nombre original no disponible', type: blob.type === 'image/png' ? 'PNG' : 'JPEG' })
      }
    }
  } catch (cause) {
    if (!signal.aborted && current === generation && context.isCurrent()) error.value = errorMessage(cause)
  } finally {
    if (current === generation) loading.value = false
  }
}
watch(() => props.request.id, () => { void load() }, { immediate: true })
watch(context.active, active => { if (!active) { cleanup(); emit('close') } }, { flush: 'sync' })
onBeforeUnmount(cleanup)
function close() { cleanup(); emit('close') }
function checkAccess(event: MouseEvent) {
  if (context.isCurrent()) return
  event.preventDefault()
  close()
}
</script>
<template>
  <ModalDialog title="Evidencia de vinculación" :subtitle="request.name" @close="close">
    <p>{{ request.userType === 'DOCENTE' ? 'Profesor' : request.userType }} · {{ request.institutionalId || 'Sin identificador' }}</p>
    <p v-if="loading" role="status">Cargando evidencia…</p>
    <p v-if="error" role="alert">{{ error }} <button type="button" @click="load">Reintentar</button></p>
    <p v-if="!loading && !error && !files.length">No hay evidencia disponible.</p>
    <div v-for="(file, index) in files" :key="index" class="evidence-file">
      <p>Archivo: {{ file.name }} · Tipo: {{ file.type }}</p>
      <img v-if="file.kind === 'image'" :src="file.url" alt="Evidencia de vinculación presentada por el solicitante" @error="error = 'La imagen no pudo visualizarse.'; emit('imageError')" />
      <template v-else>
        <iframe :src="file.url" title="Vista de la constancia PDF" />
        <p><a :href="file.url" target="_blank" rel="noopener noreferrer" @click="checkAccess">Abrir PDF</a> · <a :href="file.url" target="_blank" rel="noopener noreferrer" download @click="checkAccess">Descargar PDF</a></p>
      </template>
    </div>
    <button type="button" @click="close">Cerrar</button>
  </ModalDialog>
</template>
<style scoped>
.evidence-file { margin: 1rem 0; }
.evidence-file img { max-width: 100%; max-height: 60vh; object-fit: contain; }
.evidence-file iframe { width: 100%; min-height: 55vh; border: 1px solid #cbd5e1; }
</style>
