<script setup lang="ts">
import { computed } from 'vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import type { AuthSession } from '../../auth/api/auth-api'
import type { UserProfile } from '../api/student-api'
import { accessRoleLabels } from '../own-profile'

const props = defineProps<{ user: AuthSession['user']; profile: UserProfile | null; loading: boolean; failed: boolean }>()
const emit = defineEmits<{ close: []; retry: [] }>()
const institutionalTypeLabels = { ESTUDIANTE: 'Estudiante', DOCENTE: 'Docente', ADMINISTRATIVO: 'Administrativo' } as const
const phone = computed(() => props.profile?.phone?.trim())

function retry(event: MouseEvent) {
  // El control desaparece mientras se consulta; deja el foco en el diálogo.
  const button = event.currentTarget as HTMLButtonElement
  button.closest('dialog')?.focus()
  emit('retry')
}
</script>

<template>
  <ModalDialog title="Mi perfil" class="own-profile-dialog" @close="emit('close')">
    <dl class="profile-fields">
      <div v-if="profile" class="profile-primary">
        <dt>Nombre completo</dt><dd>{{ profile.name?.trim() || 'Sin datos' }}</dd>
      </div>
      <div class="profile-primary">
        <dt>Correo institucional</dt><dd>{{ user.email.trim() || 'Sin datos' }}</dd>
      </div>
      <div><dt>Rol de acceso</dt><dd>{{ accessRoleLabels[user.role] }}</dd></div>
      <div><dt>Tipo de usuario institucional</dt><dd>{{ institutionalTypeLabels[profile?.userType ?? user.userType] ?? 'Sin datos' }}</dd></div>
      <template v-if="profile">
        <div><dt>Identificación institucional</dt><dd>{{ profile.institutionalId === null ? 'No registrada' : profile.institutionalId?.trim() || 'Sin datos' }}</dd></div>
        <div><dt>Vinculación institucional</dt><dd>{{ typeof profile.hasCurrentAffiliation === 'boolean' ? (profile.hasCurrentAffiliation ? 'Vigente' : 'No vigente') : 'Sin datos' }}</dd></div>
        <div v-if="phone"><dt>Teléfono</dt><dd>{{ phone }}</dd></div>
      </template>
    </dl>
    <p v-if="loading" class="profile-state" role="status">Cargando los datos de tu perfil…</p>
    <div v-else-if="failed" class="profile-state">
      <p role="alert">No pudimos consultar los datos de tu perfil.</p>
      <button type="button" @click="retry">Reintentar</button>
    </div>
    <p v-else-if="!profile" class="profile-state">No hay datos adicionales de tu perfil.</p>
    <p v-else-if="!phone" class="profile-note">{{ profile.phone === null ? 'No hay un teléfono registrado.' : 'No hay datos de teléfono en esta consulta.' }}</p>
  </ModalDialog>
</template>

<style scoped>
.own-profile-dialog :deep(.modal-heading button) { min-width: 44px; min-height: 44px; align-items: center; justify-content: center; }
.own-profile-dialog :deep(.modal-heading button:hover) { background: #f5f7fb; }
.own-profile-dialog :deep(.modal-heading) { align-items: center; padding-bottom: 10px; margin-bottom: 16px; }
.profile-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 24px; margin: 0; }
.profile-primary { grid-column: 1 / -1; }
.profile-fields dt { margin-bottom: 2px; color: #526174; font-size: 13px; font-weight: 600; }
.profile-fields dd { margin: 0; font-size: 15px; overflow-wrap: anywhere; }
.profile-primary:first-child dd { font-weight: 650; }
.profile-state { margin-top: 14px; font-size: 14px; }
.profile-state button { margin-top: 6px; min-height: 44px; }
.profile-note { margin-top: 16px; padding-top: 12px; border-top: 1px solid #e2e8f0; color: #526174; font-size: 13px; }
@media (max-width: 600px) {
  .profile-fields { grid-template-columns: minmax(0, 1fr); gap: 12px; }
}
</style>
