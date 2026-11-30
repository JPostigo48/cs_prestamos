<script setup lang="ts">
import { computed, ref } from 'vue'
import { listUsers } from '../api/users-admin-api'
import type { UserProfile } from '../api/student-api'
import UserHistoryDialog from '../components/UserHistoryDialog.vue'
import UserActionsDialog from '../components/UserActionsDialog.vue'
import { useDebouncedText, usePeoplePage } from '../usePeoplePage'
import PaginationControls from '../../../shared/components/PaginationControls.vue'
import RemoteState from '../../../shared/components/RemoteState.vue'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { History, Search, Settings2, UserPlus } from '@lucide/vue'
const type = ref(''),
  affiliation = ref(''),
  institutionalId = ref(''),
  search = ref('')
const { text: appliedId, composition: idComposition } = useDebouncedText(() => institutionalId.value, () => `${type.value}:${affiliation.value}`)
const { text: appliedName, composition: nameComposition } = useDebouncedText(() => search.value.toLocaleLowerCase())
const users = usePeoplePage(
  () => ({ userType: type.value, vinculacionVigente: affiliation.value, institutionalId: appliedId.value }),
  (filters, page, limit, signal) => listUsers({ ...filters, page: String(page), limit: String(limit) }, signal),
)
const filtered = computed(
  () =>
    users.data.value?.items.filter((u) =>
      u.name.toLocaleLowerCase().includes(appliedName.value),
    ) ?? [],
)
const history = ref<UserProfile | null>(null),
  actions = ref<UserProfile | null>(null)
</script>
<template>
  <section class="users-page">
  <div class="users-toolbar">
    <RouterLink class="registration-link" to="/app/registrations"><UserPlus :size="18" aria-hidden="true" /> Solicitudes y alta de cuentas</RouterLink>
  </div>
  <div class="panel row users-filters" role="group" aria-label="Filtros de usuarios">
    <label
      >Tipo<select v-model="type">
        <option value="">Todos</option>
        <option>ESTUDIANTE</option>
        <option>DOCENTE</option>
        <option>ADMINISTRATIVO</option>
      </select></label
    ><label
      >Vinculación<select v-model="affiliation">
        <option value="">Todas</option>
        <option value="true">Vigente</option>
        <option value="false">No vigente</option>
      </select></label
    ><label>Identificador institucional exacto<input v-model="institutionalId" v-on="idComposition" maxlength="80" /></label
    ><label class="name-search">Nombre en esta página<span><Search :size="16" aria-hidden="true" /><input v-model="search" v-on="nameComposition" type="search" /></span></label>
  </div>
  <h2 :ref="users.resultsHeading" class="users-results" tabindex="-1">Usuarios<span v-if="users.model.value && users.model.value.total !== null"> ({{ users.model.value.total }})</span></h2>
  <p v-if="users.data.value?.model.total === null" class="muted">No se conoce el total de usuarios.</p>
  <RemoteState :loading="users.loading.value" :error="users.error.value" @retry="users.refresh"
    ><template v-if="users.data.value"
      ><p v-if="!filtered.length" class="muted" role="status">{{ appliedName ? 'No hay coincidencias de nombre en esta página.' : 'No hay usuarios en esta página con esos filtros.' }}</p>
      <div v-if="filtered.length" class="panel table-wrap desktop-only users-table" tabindex="0" role="region" aria-label="Listado de usuarios">
        <table>
          <thead>
            <tr>
               <th>Información del usuario</th>
              <th>Tipo</th>
              <th>Vinculación</th>
              <th>Confianza</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="user in filtered" :key="user.id">
              <td>
                <strong>{{ user.name }}</strong>
                <p class="muted">{{ user.institutionalId || 'Sin identificador institucional' }}</p>
              </td>
              <td>{{ user.userType }}</td>
              <td>
                <StatusBadge :tone="user.hasCurrentAffiliation ? 'success' : 'neutral'">{{
                  user.hasCurrentAffiliation ? 'Vigente' : 'No vigente'
                }}</StatusBadge>
              </td>
              <td><StatusBadge :tone="user.trustPercentage >= 80 ? 'info' : user.trustPercentage >= 50 ? 'warning' : 'danger'">{{ user.trustPercentage }} %</StatusBadge></td>
              <td>
                <div class="row">
                  <button class="history-link" @click="history = user"><History :size="16" aria-hidden="true" /> Historial</button
                  ><button class="manage-button" @click="actions = user"><Settings2 :size="16" aria-hidden="true" /> Cuenta, rol y sanciones</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="mobile-only">
        <article v-for="user in filtered" :key="user.id" class="panel user-card">
          <div class="user-card-heading"><div><h2>{{ user.name }}</h2><p class="muted">{{ user.institutionalId || 'Sin identificador institucional' }}</p></div><button class="history-link" @click="history = user"><History :size="15" aria-hidden="true" /> Historial</button></div>
          <p class="user-card-meta"><StatusBadge :tone="user.hasCurrentAffiliation ? 'success' : 'neutral'">{{ user.hasCurrentAffiliation ? 'Vinculación vigente' : 'No vigente' }}</StatusBadge><span>{{ user.userType }}</span></p>
          <div class="user-card-footer"><StatusBadge :tone="user.trustPercentage >= 80 ? 'info' : user.trustPercentage >= 50 ? 'warning' : 'danger'">{{ user.trustPercentage }} % confianza</StatusBadge><button class="manage-button" @click="actions = user"><Settings2 :size="16" aria-hidden="true" /> Cuenta, rol y sanciones</button></div>
        </article>
      </div>
      </template
    ></RemoteState
  >
  <div :ref="users.pager"><PaginationControls v-if="users.model.value" :model="users.model.value" :busy="users.loading.value" label="Paginación de usuarios" @page-change="users.changePage" /></div>
  <UserHistoryDialog
    v-if="history"
    :user-id="history.id"
    :name="history.name"
    @close="history = null"
  /><UserActionsDialog
    v-if="actions"
    :user="users.data.value?.items.find(user => user.id === actions?.id) ?? actions"
    @close="actions = null"
    @changed="users.refresh"
  />
  </section>
</template>
<style scoped>
.users-toolbar { display: flex; justify-content: flex-end; margin-bottom: 16px; }
.registration-link { display: inline-flex; align-items: center; gap: 8px; color: #1e3a5f; font-size: 13px; font-weight: 700; }
.users-filters { align-items: end; padding: 12px 16px; gap: 12px; }
.users-filters label { display: grid; gap: 4px; font-size: 13px; color: #475569; font-weight: 600; flex: 1 1 160px; min-width: 0; }
.users-filters .name-search { flex-basis: 220px; }
.name-search span { position: relative; }
.name-search svg { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); }
.users-filters .name-search input { padding-left: 36px; width: 100%; }
.application .users-results { margin: 0 0 8px; }
.users-table { padding: 0; border-radius: 12px; }
.users-table table { min-width: 620px; }
.users-table :is(td,th) { padding: 10px 12px; }
.users-table td { font-size: 14px; }
.users-table strong { font-size: 15px; color: #1e293b; }
.users-table td p { margin-top: 2px; font-size: 13px; }
.users-table tbody tr:hover { background: #f8fafc; }
.history-link, .manage-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: 12px; font-weight: 700; }
.users-page .history-link { color: #2563eb; border-color: transparent; background: transparent; padding: 6px 0; }
.users-page .manage-button { color: #1e3a5f; background: #f8fafc; border-color: #cbd5e1; }
.user-card { padding: 16px; box-shadow: 0 1px 2px #0f172a08; }
.user-card-heading { display: flex; align-items: start; justify-content: space-between; gap: 12px; }
.user-card-heading > div { min-width: 0; }
.user-card h2 { margin: 0 0 4px; font-size: 14px; }
.user-card p { font-size: 13px; }
.user-card-heading .history-link { flex-shrink: 0; }
.user-card-meta, .user-card-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-top: 14px; }
.user-card-meta > span:last-child { font-size: 12px; color: #475569; }
.user-card-footer { padding-top: 12px; border-top: 1px solid #f1f5f9; }
@media (max-width: 600px) {
  .application .users-filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 12px; gap: 10px; }
  .users-filters label { gap: 4px; }
  .users-filters > label:nth-child(3) { min-width: 0; }
  .users-filters .name-search { grid-column: 1 / -1; }
  .user-card-footer .manage-button { width: 100%; }
}
</style>
