<script setup lang="ts">
import { projectDocumentation } from '../services/projectDocumentation'
import { useGeneratedData } from '../composables/useGeneratedData'

const { data: planning, loading } = useGeneratedData(projectDocumentation.planning)
const { data: api } = useGeneratedData(projectDocumentation.openApi)
const { data: db } = useGeneratedData(projectDocumentation.database)

const sections = [
  { path: '/project/architecture', title: 'Arquitectura', detail: 'Diagramas UML exportados desde sus fuentes.' },
  { path: '/project/api', title: 'API', detail: 'Operaciones HTTP agrupadas por módulo, con permisos y contratos.' },
  { path: '/project/db', title: 'DB', detail: 'Modelo de datos derivado del contrato de persistencia.' },
  { path: '/project/terms', title: 'T&C', detail: 'Publicación aplicable y línea base editorial de las políticas del sistema.' },
  { path: '/project/team', title: 'Equipo', detail: 'Tabla de avances por integrante, tarea académica y examen.' },
]
</script>

<template>
  <div>
    <div class="max-w-3xl">
      <p class="text-sm font-semibold uppercase tracking-widest text-blue-700">Desarrollo del proyecto</p>
      <h1 class="mt-3 text-4xl font-bold tracking-tight text-slate-950 sm:text-5xl">{{ planning?.project || 'Sistema de gestión de préstamos universitarios' }}</h1>
      <p class="mt-5 text-base leading-7 text-slate-600">CS Préstamos organiza la circulación de recursos de la Escuela Profesional de Ciencia de la Computación de la UNSA. Los usuarios reservan ejemplares concretos; el personal verifica la entrega, inspecciona la devolución y registra incidencias. El sistema conserva el historial y aplica la política de confianza y la versión de términos correspondiente a cada operación.</p>
      <p v-if="api?.info?.version || db" class="mt-3 text-sm text-slate-600">
        <span v-if="api?.info?.version">Versión del sistema: v{{ api.info.version }}.</span>
        <span v-if="db"> Persistencia: {{ db.models.length }} tablas descritas por el contrato Prisma.</span>
      </p>
    </div>

    <div v-if="loading" class="mt-8 text-sm text-slate-500">Cargando planificación…</div>

    <section v-if="planning?.technologies.length" class="mt-12">
      <h2 class="text-xl font-bold">Tecnologías documentadas</h2>
      <div class="mt-4 flex flex-wrap gap-2">
        <span v-for="item in planning.technologies" :key="item.area" class="rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-sm text-blue-900">
          <strong>{{ item.area }}:</strong> {{ item.technology }}
        </span>
      </div>
    </section>

    <section class="mt-12">
      <h2 class="text-xl font-bold">Explorar el proyecto</h2>
      <div class="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <RouterLink v-for="section in sections" :key="section.path" :to="section.path" class="group rounded-2xl border border-slate-200 bg-white p-5 transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md">
          <h3 class="font-semibold text-slate-900 group-hover:text-blue-800">{{ section.title }} <span aria-hidden="true">↗</span></h3>
          <p class="mt-2 text-sm leading-6 text-slate-600">{{ section.detail }}</p>
        </RouterLink>
      </div>
    </section>
  </div>
</template>
