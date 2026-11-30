<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { getCategories, getResources, type Resource } from '../api/inventory-api'
import ResourceCard from '../components/ResourceCard.vue'
import ResourceEditorDialog from '../components/ResourceEditorDialog.vue'
import { catalogFilters, catalogPagination, resourceDestination } from '../catalog-query'
import { useRemote } from '../../../shared/composables/useRemote'
import RemoteState from '../../../shared/components/RemoteState.vue'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import type { PaginationModel } from '../../../shared/components/pagination'
import { Search, Plus, Pencil } from '@lucide/vue'
import { getSession } from '../../auth/api/auth-api'
import { inventoryActionAllowed } from '../api/compatibility-contracts'
import InventoryCompatibilityNotice from '../components/InventoryCompatibilityNotice.vue'
import { availabilityLabel, exampleCount, verifiedAvailabilityCount } from '../inventory-presentation'

const route = useRoute()
const props = defineProps<{ management?: boolean }>()
const management = computed(() => !!props.management && getSession()?.user.role === 'ADMINISTRADOR')
const editing = ref(false),
  selected = ref<Resource | null>(null)
const router = useRouter()
const filters = computed(() => catalogFilters(route.query))
const categories = useRemote(signal => getCategories(signal, management.value ? undefined : true), management)
const resources = useRemote(
  (signal) => getResources(filters.value, signal),
  () => JSON.stringify(filters.value),
)
const resourceGroups = computed(() => {
  const groups = new Map<string, { id: string; name: string; items: Resource[] }>()
  for (const item of resources.data.value?.data ?? []) {
    if (!groups.has(item.categoriaId)) groups.set(item.categoriaId, {
      id: item.categoriaId,
      name: categories.data.value?.find(c => c.id === item.categoriaId)?.nombre || 'Categoría no disponible',
      items: [],
    })
    groups.get(item.categoriaId)!.items.push(item)
  }
  return [...groups.values()]
})
const search = ref(filters.value.search)
let timer: ReturnType<typeof setTimeout> | undefined
const composing = ref(false)
const normalizedSearch = () => search.value.trim().slice(0, 120)
const heading = ref<HTMLElement | null>(null)
const pager = ref<HTMLElement | null>(null)
const navigating = ref(false)
let pageFocus: { source: Element; target: string } | undefined
watch(
  () => route.fullPath,
  () => {
    clearTimeout(timer)
    search.value = filters.value.search
    if (pageFocus?.target !== route.fullPath) pageFocus = undefined
  },
)
function update(values: Record<string, string | undefined>, fromPager = false) {
  clearTimeout(timer)
  const next: LocationQueryRaw = { ...route.query, page: undefined, ...values }
  // Ambos modos confirman cualquier texto pendiente en la misma navegación.
  // No publicar texto parcial de un teclado en composición.
  if (!composing.value) {
    next.search = 'search' in values ? values.search : normalizedSearch() || undefined
    if (next.search !== (filters.value.search.trim() || undefined)) next.page = undefined
  }
  if (JSON.stringify({ ...catalogFilters(next), search: String(next.search ?? '').trim() }) === JSON.stringify({ ...filters.value, search: filters.value.search.trim() })) return
  const destination = { path: route.path, query: next }
  if (fromPager) {
    const owner = pager.value?.ownerDocument
    const source = owner?.activeElement
    if (source && pager.value?.contains(source)) pageFocus = { source, target: router.resolve(destination).fullPath }
    navigating.value = true
  }
  void router.push(destination).finally(() => {
    if (fromPager) navigating.value = false
  })
}
function searchChanged() {
  if (composing.value) return
  clearTimeout(timer)
  if (normalizedSearch() === filters.value.search.trim()) return
  timer = setTimeout(() => update({ search: normalizedSearch() || undefined }), 300)
}
function startComposition() { composing.value = true; clearTimeout(timer) }
function submitSearch(event: Event) {
  if (composing.value || (event as InputEvent).isComposing) return
  update({ search: normalizedSearch() || undefined })
}
function searchKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && (composing.value || event.isComposing || event.keyCode === 229)) event.preventDefault()
}
function edit(resource: Resource | null) {
  if (!resource && (resources.loading.value || !!resources.error.value || !inventoryActionAllowed(resources.data.value?.compatibility, 'create'))) return
  selected.value = resource
  editing.value = true
}
function refreshInventory() {
  void resources.refresh()
  void categories.refresh()
}
onBeforeUnmount(() => clearTimeout(timer))
const filterKey = computed(() => JSON.stringify([filters.value.search, filters.value.categoryId, filters.value.available, filters.value.limit]))
const confirmed = shallowRef<{ key: string; model: PaginationModel } | null>(null)
watch(resources.data, result => {
  if (result) confirmed.value = { key: filterKey.value, model: catalogPagination(result, filters.value) }
})
const model = computed(() => !resources.error.value && confirmed.value?.key === filterKey.value ? confirmed.value.model : null)
const paginationBusy = computed(() => navigating.value || resources.loading.value)
function changePage(page: number) {
  if (!paginationBusy.value) update({ page: String(page) }, true)
}
watch([model, paginationBusy, () => resources.error.value], () => {
  if (!pageFocus || paginationBusy.value || route.fullPath !== pageFocus.target) return
  const owner = heading.value?.ownerDocument
  if (!pager.value?.querySelector('nav') && owner?.activeElement === owner?.body && !pageFocus.source.isConnected)
    heading.value?.focus({ preventScroll: true })
  pageFocus = undefined
}, { flush: 'post' })
const resultsTitle = computed(() => {
  const total = resources.data.value?.total
  if (total === undefined) return 'Resultados del catálogo'
  if (total === null) return model.value && (model.value.page > 1 || model.value.next !== 'no') ? 'Resultados del catálogo' : 'Cantidad de recursos desconocida'
  return `${total} ${total === 1 ? 'recurso encontrado' : 'recursos encontrados'}`
})
</script>
<template>
  <section :class="management ? 'inventory-management' : 'public-catalog'">
  <div v-if="management" class="row inventory-actions">
    <RouterLink class="manage-categories" to="/app/admin/inventory/categories">Gestionar categorías</RouterLink>
    <button
      class="primary"
      :disabled="resources.loading.value || !!resources.error.value || !inventoryActionAllowed(resources.data.value?.compatibility, 'create')"
      @click="edit(null)"
    >
      <Plus :size="18" aria-hidden="true" /> <span class="new-article-label">Nuevo recurso</span>
    </button>
  </div>
  <form class="panel catalog-filters" role="search" aria-label="Filtrar catálogo" @submit.prevent="submitSearch($event)">
    <label class="catalog-search"
      ><span class="sr-only">Buscar por nombre</span><Search :size="18" aria-hidden="true" />
      <input v-model="search" type="search" placeholder="Buscar recurso…" maxlength="120" @input="searchChanged" @keydown="searchKeydown" @compositionstart="startComposition" @compositionend="composing = false; searchChanged()"
     /></label>
    <label v-if="!management" class="catalog-select">Categoría
      <select :value="filters.categoryId" @change="update({ categoryId: ($event.target as HTMLSelectElement).value || undefined })">
        <option value="">Todas las categorías</option>
        <option v-if="filters.categoryId && !categories.data.value?.some(c => c.id === filters.categoryId)" :value="filters.categoryId">Categoría seleccionada (no disponible)</option>
        <option v-for="category in categories.data.value" :key="category.id" :value="category.id">{{ category.nombre }}</option>
      </select>
    </label>
    <label
      class="catalog-select"
      >Disponibilidad
      <select
        :value="filters.available"
        @change="update({ available: ($event.target as HTMLSelectElement).value || undefined })"
      >
        <option value="">Todas</option>
        <option value="true">Con ejemplares disponibles</option>
        <option value="false">Sin ejemplares disponibles</option>
      </select></label
    >
    <button v-if="management" type="submit" class="primary">Buscar</button>
  </form>
  <nav v-if="management" class="category-filters" aria-label="Categorías del catálogo">
    <button :aria-pressed="!filters.categoryId" @click="update({ categoryId: undefined })">Todas las categorías</button>
    <button v-for="category in categories.data.value" :key="category.id" :aria-pressed="filters.categoryId === category.id" @click="update({ categoryId: category.id })">{{ category.nombre }}</button>
    <button v-if="filters.categoryId && !categories.data.value?.some(c => c.id === filters.categoryId)" aria-pressed="true" @click="update({ categoryId: undefined })">Categoría seleccionada · quitar filtro</button>
  </nav>
  <p v-if="categories.loading.value" class="muted category-loading" role="status">Cargando categorías…</p>
  <p v-if="categories.error.value" class="error" role="alert">
    No se pudieron cargar las categorías. El catálogo sigue disponible.
    <button @click="categories.refresh">Reintentar categorías</button>
  </p>
  <InventoryCompatibilityNotice v-if="resources.data.value" :compatibility="resources.data.value.compatibility" :management="management" />
  <h2 ref="heading" tabindex="-1" class="muted results-heading">{{ resultsTitle }}</h2>
  <RemoteState
    :loading="resources.loading.value"
    :error="resources.error.value"
    @retry="resources.refresh"
  >
    <template v-if="resources.data.value">
      <div v-if="management && resources.data.value.data.length" class="panel table-wrap desktop-only inventory-table" tabindex="0" role="region" aria-label="Inventario de recursos">
        <table>
          <caption class="sr-only">Inventario de recursos</caption>
          <thead><tr><th>Recurso</th><th>Categoría</th><th>Disponibilidad</th><th>Acciones</th></tr></thead>
          <tbody><tr v-for="resource in resources.data.value.data" :key="resource.id">
            <td><RouterLink :to="resourceDestination(resource.id, route.query, true)">{{ resource.nombre }}</RouterLink><p v-if="resource.descripcion" class="muted inventory-description">{{ resource.descripcion }}</p></td>
            <td><span class="inventory-category">{{ categories.data.value?.find(c => c.id === resource.categoriaId)?.nombre || 'Categoría no disponible' }}</span></td>
            <td><strong class="inventory-stock" :class="{ empty: verifiedAvailabilityCount(resource) === 0 }">{{ availabilityLabel(verifiedAvailabilityCount(resource)) }}</strong><small v-if="resource.totalCopies !== null">{{ exampleCount(resource.totalCopies) }} en inventario</small><small v-else>Total en inventario sin verificar</small><InventoryCompatibilityNotice v-if="resource.compatibility?.status !== resources.data.value.compatibility?.status" :compatibility="resource.compatibility" management /></td>
            <td><button class="inventory-edit" @click="edit(resource)"><Pencil :size="15" aria-hidden="true" /> Editar recurso y ejemplares</button></td>
          </tr></tbody>
        </table>
      </div>
      <div v-if="resources.data.value.data.length" class="cards catalog-grid" :class="{ 'mobile-only': management }">
        <template v-for="group in resourceGroups" :key="group.id">
        <ResourceCard
          v-for="resource in group.items"
          :key="resource.id"
           :resource="resource"
           :list-compatibility="resources.data.value.compatibility"
          :management="management"
          :grouped="!management"
          :category="categories.data.value?.find((c) => c.id === resource.categoriaId)"
          ><button
            v-if="management"
            @click="edit(resource)"
          >
            Editar recurso y ejemplares
          </button></ResourceCard
        >
        </template>
      </div>
      <p v-if="!resources.data.value.data.length" class="panel">
        No hay recursos en esta página con estos filtros.
      </p>
    </template>
  </RemoteState>
  <div ref="pager">
    <PaginationControls v-if="model" :model="model" :busy="paginationBusy" :label="management ? 'Paginación del inventario' : 'Paginación del catálogo'" @page-change="changePage" />
  </div>
  <div class="page-size">
    <label>Por página <select :value="filters.limit" @change="update({ limit: ($event.target as HTMLSelectElement).value })"><option v-if="![10,20,50,100].includes(filters.limit)">{{ filters.limit }}</option><option v-for="limit in [10,20,50,100]" :key="limit">{{ limit }}</option></select></label>
  </div>
  <ResourceEditorDialog
    v-if="editing"
    :resource="selected"
    :categories="categories.data.value ?? []"
    :compatibility="resources.data.value?.compatibility"
    @close="editing = false"
    @changed="refreshInventory"
  />
  </section>
</template>
<style scoped>
.inventory-actions > .primary { display: inline-flex; gap: 8px; align-items: center; min-height: 44px; padding: 10px 14px; font-size: 13px; font-weight: 700; }
.inventory-actions > .primary svg { flex-shrink: 0; }
.results-heading { font-size: 13px; font-weight: 500; margin: 14px 0 8px; }
.results-heading:focus { outline: 2px solid #2563eb; outline-offset: 2px; }
.category-loading { font-size: 13px; }
.inventory-table { padding: 0; border-radius: 16px; box-shadow: 0 1px 3px #0f172a08; }
.inventory-table table { min-width: 820px; }
.inventory-table caption { text-align: left; padding: 14px 24px; font-size: 12px; color: #64748b; caption-side: bottom; }
.inventory-table :is(td,th) { padding: 12px 16px; }
.inventory-table td:first-child { width: 40%; }
.inventory-table td:first-child a { color: #0f172a; font-size: 16px; font-weight: 800; text-decoration: none; }
.inventory-table tbody tr:hover { background: #f8fafc; }
.inventory-description { font-size: 12px; margin-top: 6px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.inventory-category { display: inline-block; padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 10px; text-transform: uppercase; font-weight: 700; color: #475569; white-space: nowrap; }
.inventory-stock { font-size: 14px; }
.inventory-stock.empty { color: #b91c1c; }
.inventory-table small { display: block; color: #64748b; font-size: 12px; margin-top: 4px; }
.inventory-table .inventory-edit { display: inline-flex; align-items: center; gap: 8px; background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; font-size: 12px; font-weight: 700; }
.inventory-actions { justify-content: flex-end; gap: 8px; margin-bottom: 16px; }
.manage-categories { display: inline-flex; align-items: center; min-height: 44px; padding: 10px 14px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 13px; color: #1e3a5f; text-decoration: none; }
.catalog-eyebrow { color: #64748b; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; }
.catalog-filters { display: flex; align-items: end; flex-wrap: wrap; gap: 12px; box-shadow: 0 1px 2px #0f172a05; }
.catalog-filters label { font-size: 12px; font-weight: 600; color: #64748b; }
.catalog-filters select { display: block; margin-top: 4px; }
.catalog-search { position: relative; flex: 1 1 240px; }
.catalog-search svg { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: #94a3b8; pointer-events: none; }
.catalog-filters .catalog-search input[type='search'] { width: 100%; padding-left: 38px; background: #f8fafc; }
.category-filters { display: flex; flex-wrap: wrap; gap: 8px; margin: 20px 0; }
.category-filters button { font-size: 14px; padding: 8px 16px; }
.category-filters [aria-pressed='true'] { background: #1e3a5f; border-color: #1e3a5f; color: white; }
.catalog-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 16px 0 24px; }
.public-catalog .catalog-filters { display: grid; grid-template-columns: minmax(0, 1fr) minmax(170px, 220px) minmax(170px, 220px); align-items: end; gap: 10px; padding: 12px 16px; }
.public-catalog .catalog-select { min-width: 0; }
.public-catalog .catalog-select select { width: 100%; margin: 0; height: 38px; text-overflow: ellipsis; }
.public-catalog .catalog-search { min-width: 0; }
.public-catalog .catalog-filters .catalog-search input { height: 38px; }
.public-catalog .results-heading { margin-bottom: 0; }
.public-catalog .catalog-grid { margin: 12px 0 18px; gap: 14px; align-items: stretch; }
.page-size { display: flex; justify-content: center; padding: 8px 0; }
.page-size label { display: flex; gap: 8px; align-items: center; font-size: 13px; }
.page-size select { min-height: 40px; }
.inventory-management .catalog-grid.mobile-only { display: grid; gap: 16px; }
@media (min-width: 1024px) { .inventory-management .catalog-grid.mobile-only { display: none; } }
.catalog-group-heading { display: none; }
@media (max-width: 1023px) {
  .catalog-grid .catalog-group-heading { display: flex; grid-column: 1 / -1; align-items: center; flex-wrap: wrap; gap: 8px; margin: 8px 0 0; padding: 12px 16px; border: 1px solid #dbeafe; border-radius: 8px; background: #eff6ff; font-size: 14px; }
  .catalog-group-heading > svg { color: #2563eb; }
  .catalog-group-heading small { font-size: 11px; font-weight: 500; color: #64748b; }
  .catalog-grid .catalog-group-heading.books { background: #faf5ff; border-color: #f3e8ff; }
  .catalog-grid .catalog-group-heading.books > svg { color: #9333ea; }
  .catalog-grid .catalog-group-heading.sports { background: #f0fdf4; border-color: #dcfce7; }
  .catalog-grid .catalog-group-heading.sports > svg { color: #059669; }
}
@media (max-width: 1279px) { .catalog-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 850px) { .public-catalog .catalog-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); } .public-catalog .catalog-search { grid-column: 1 / -1; } }
@media (max-width: 600px) { .catalog-grid { grid-template-columns: minmax(0, 1fr); } .catalog-filters { padding: 12px; } .catalog-search { flex-basis: 100%; } .catalog-filters label:not(.catalog-search) { flex: 1; min-width: 0; } .catalog-filters select { width: 100%; } .category-filters button { padding: 8px 12px; font-size: 12px; } }
@media (max-width: 600px) { .public-catalog .catalog-filters { padding: 10px; gap: 8px; } .public-catalog .catalog-grid { gap: 10px; } }
@media (max-width: 600px) {
  .inventory-actions > :is(a,button) { flex: 1; justify-content: center; font-size: 12px; }
}
</style>
