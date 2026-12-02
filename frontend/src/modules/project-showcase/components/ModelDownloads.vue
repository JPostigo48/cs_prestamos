<script setup lang="ts">
import { useGeneratedData } from '../composables/useGeneratedData'
import { projectDocumentation } from '../services/projectDocumentation'

defineProps<{ model: 'modelo-dominio' | 'modelo-base-datos' }>()
const { data: contexts } = useGeneratedData(projectDocumentation.modelContexts)
const base = `${import.meta.env.BASE_URL}generated/project/diagrams`
</script>

<template>
  <div class="mt-3 text-sm">
    <a :href="`${base}/${model}.png`" download class="text-blue-800 underline">Descargar PNG de alta resolución</a>
    <details v-if="contexts?.[model]?.length" class="mt-3">
      <summary class="cursor-pointer font-medium">Láminas por contexto</summary>
      <ul class="mt-2 space-y-1">
        <li v-for="sheet in contexts[model]" :key="sheet.file">
          {{ sheet.title }} ·
          <a :href="`${base}/contextos/${sheet.file}.svg`" :aria-label="`Abrir SVG: ${sheet.title}`" target="_blank" rel="noopener noreferrer" class="text-blue-800 underline">SVG</a>
          · <a :href="`${base}/contextos/${sheet.file}.png`" :aria-label="`Descargar PNG: ${sheet.title}`" download class="text-blue-800 underline">PNG</a>
        </li>
      </ul>
    </details>
  </div>
</template>
