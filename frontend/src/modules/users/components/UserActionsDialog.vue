<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { findAccount, updateRole } from '../api/users-admin-api'
import { getSanctions, type UserProfile } from '../api/student-api'
import { setInstitutionalBlock, verifyInstitutionalBlock } from '../api/institutional-block-api'
import type { InstitutionalBlock } from '../api/loan-eligibility'
import { suspendUser, liftSanction, listSuspensionRules, type SanctionDetail } from '../../trust/api/trust-api'
import { getSession } from '../../auth/api/auth-api'
import { ApiError } from '../../../shared/api/client'
import { peopleError } from '../people-presentation'
import { pendingMutation } from '../../../shared/api/mutation-guard'
import SanctionDetails from '../../trust/components/SanctionDetails.vue'
import { sanctionStatus } from '../../trust/sanction-presentation'
import { errorMessage, useRemote } from '../../../shared/composables/useRemote'
import RemoteState from '../../../shared/components/RemoteState.vue'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import { dateTime } from '../../../shared/format'
import StatusBadge from '../../../shared/components/StatusBadge.vue'
import { ShieldCheck, UserRound, Ban, Scale } from '@lucide/vue'
const props = defineProps<{ user: UserProfile }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const isAdmin = getSession()?.user.role === 'ADMINISTRADOR'
const account = useRemote((signal) => findAccount(props.user.id, signal), () => props.user.id, isAdmin)
const sanctions = useRemote((signal) => getSanctions(props.user.id, signal), () => props.user.id, false)
const eligibility = useRemote((signal) => verifyInstitutionalBlock(props.user.id, signal), () => props.user.id, false)
const rules = useRemote(listSuspensionRules, () => isAdmin, false)
const ruleId = ref('')
const incidentId = ref('')
const incidentAt = ref('')
const selectedRule = computed(() => rules.data.value?.find(rule => rule.ruleId === ruleId.value))
const section = ref<'account' | 'suspend' | 'block' | 'sanctions'>('account')
watch(section, value => {
  if (!isAdmin) return
  const source = value === 'suspend' ? rules : value === 'sanctions' ? sanctions : value === 'block' ? eligibility : null
  if (source && !source.data.value && !source.error.value && !source.loading.value) void source.refresh()
})
const actionableSanctions = computed(() => sanctions.data.value?.filter(s => ['ACTIVA', 'PROGRAMADA'].includes(s.status)) ?? [])
const uncertainRole = ref<'USUARIO' | 'OPERADOR' | null>(null)
const detailRevision = ref(0)
async function checkAccount() {
  await account.refresh()
  if (uncertainRole.value && account.data.value?.role === uncertainRole.value) {
    uncertainRole.value = null
    error.value = ''
    notice.value = 'Cambio de rol verificado. Las sesiones ya abiertas no se cierran automáticamente.'
    emit('changed')
  }
}
const role = ref<'USUARIO' | 'OPERADOR'>('USUARIO'),
  reason = ref(''),
  sanctionId = ref(''),
  resolution = ref('')
const sending = ref(false),
  error = ref(''),
  notice = ref('')
const checkedSanction = ref<SanctionDetail | null>(null)
const blockReason = ref<Exclude<InstitutionalBlock['reason'], null> | ''>('')
const blockJustification = ref('')
watch([section, sanctionId], () => { checkedSanction.value = null }, { flush: 'sync' })
const canLift = computed(() => actionableSanctions.value.some(s => s.id === sanctionId.value)
  && checkedSanction.value?.id === sanctionId.value
  && checkedSanction.value?.userId === props.user.id
  && ['ACTIVA', 'PROGRAMADA'].includes(checkedSanction.value.status))
function checkSanction() {
  checkedSanction.value = null
  detailRevision.value++
}
async function run(action: 'role' | 'suspend' | 'block' | 'lift') {
  if (sending.value || !isAdmin || (action === 'role' && uncertainRole.value)) return
  sending.value = true
  error.value = ''
  notice.value = ''
  try {
    if (action === 'role') {
      if (!account.data.value) throw new Error('Consulta primero la cuenta real.')
      await updateRole(account.data.value, role.value)
      await account.refresh()
      notice.value = 'Rol actualizado. Las sesiones ya abiertas no se cierran automáticamente.'
    } else if (action === 'suspend') {
      if (!reason.value.trim() || !selectedRule.value || rules.error.value || rules.loading.value) throw new Error('Selecciona una regla vigente real y fundamenta la suspensión.')
      const occurredAt = new Date(incidentAt.value)
      if (!incidentId.value.trim() || !incidentAt.value || !Number.isFinite(occurredAt.getTime()) || occurredAt.getTime() > Date.now())
        throw new Error('Indica la referencia interna y la fecha y hora acreditadas del incidente (no futuras).')
      const result = await suspendUser(props.user.id, {
        reason: reason.value.trim(),
        ruleId: selectedRule.value.ruleId,
        ruleVersionId: selectedRule.value.id,
        incidentId: incidentId.value.trim(),
        occurredAt: occurredAt.toISOString(),
      })
      if (result.userId !== props.user.id)
        throw new Error('Respuesta de suspensión para otro usuario.')
      reason.value = ''
      incidentId.value = ''
      incidentAt.value = ''
      notice.value = 'Suspensión confirmada por el servidor.'
      if (sanctions.data.value) await sanctions.refresh()
    } else if (action === 'block') {
      const previous = eligibility.data.value?.institutionalBlock
      if (!previous || pendingMutation('block:' + props.user.id)) throw new Error('Consulta la habilitación institucional antes de actuar.')
      const blocked = !previous.blocked
      if (blocked && !blockReason.value) throw new Error('Selecciona el motivo institucional.')
      if (!blockJustification.value.trim()) throw new Error('Fundamenta la decisión.')
      await setInstitutionalBlock(props.user.id, blocked, blocked ? blockReason.value as InstitutionalBlock['reason'] : null, blockJustification.value)
      await eligibility.refresh()
      blockJustification.value = ''
      blockReason.value = ''
      notice.value = blocked ? 'Bloqueo institucional confirmado.' : 'Bloqueo institucional levantado.'
    } else {
      if (
        !canLift.value || pendingMutation('lift:' + sanctionId.value) ||
        !resolution.value.trim()
      )
        throw new Error('Selecciona una sanción activa/programada real y fundamenta la decisión.')
      await liftSanction(sanctionId.value, resolution.value.trim())
      sanctionId.value = ''
      resolution.value = ''
      notice.value = 'Sanción finalizada. El levantamiento no restituye confianza.'
      await sanctions.refresh()
    }
    emit('changed')
  } catch (cause) {
    error.value = peopleError(errorMessage(cause))
    if (action === 'role' && cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)) uncertainRole.value = role.value
  } finally {
    sending.value = false
  }
}
</script>
<template>
  <ModalDialog title="Administrar usuario" :subtitle="user.name" :busy="sending" @close="emit('close')">
    <div v-if="isAdmin" class="user-administration">
    <div class="user-summary"><UserRound :size="22" aria-hidden="true" /><div><p>{{ user.userType }} · {{ user.institutionalId || 'Sin identificador institucional' }}</p></div><StatusBadge :tone="user.trustPercentage >= 80 ? 'info' : 'warning'">{{ user.trustPercentage }} %</StatusBadge></div>
    <nav class="management-tabs" aria-label="Gestión del usuario"><button :aria-pressed="section === 'account'" :disabled="sending" @click="section = 'account'"><ShieldCheck :size="16" aria-hidden="true" /> Cuenta y rol</button><button :aria-pressed="section === 'suspend'" :disabled="sending" @click="section = 'suspend'"><Ban :size="16" aria-hidden="true" /> Suspender</button><button :aria-pressed="section === 'block'" :disabled="sending" @click="section = 'block'"><Ban :size="16" aria-hidden="true" /> Bloquear</button><button :aria-pressed="section === 'sanctions'" :disabled="sending" @click="section = 'sanctions'"><Scale :size="16" aria-hidden="true" /> Sanciones</button></nav>
    <section v-show="section === 'account'" class="management-section stack">
      <h3>Cuenta, correo y rol de acceso</h3>
      <p class="muted">El rol de acceso es independiente del tipo institucional.</p>
      <RemoteState
        :loading="account.loading.value"
        :error="peopleError(account.error.value)"
        @retry="uncertainRole ? checkAccount() : account.refresh()"
        ><template v-if="account.data.value"
           ><div class="account-result"><strong>{{ account.data.value.email }}</strong><p>{{ account.data.value.role }} · <StatusBadge :tone="account.data.value.enabled ? 'success' : 'neutral'">{{ account.data.value.enabled ? 'Acceso habilitado' : 'Acceso deshabilitado' }}</StatusBadge></p></div>
          <form
            v-if="account.data.value.role !== 'ADMINISTRADOR' && !uncertainRole"
            class="stack"
            @submit.prevent="run('role')"
          >
            <label
              >Nuevo rol<select v-model="role">
                <option>USUARIO</option>
                <option>OPERADOR</option>
              </select></label
            ><p class="muted">Confirma el nuevo permiso de acceso. Las sesiones ya abiertas no se cierran automáticamente.</p><button class="primary" :disabled="sending">Confirmar cambio de rol</button>
          </form>
          <p v-else>Las cuentas administrativas están protegidas en este control.</p></template
        ></RemoteState
      >
      <div v-if="uncertainRole" class="stack">
        <p role="status">No se confirmó el cambio de rol. Consulta la cuenta antes de continuar.</p>
        <button type="button" :disabled="account.loading.value || sending" @click="checkAccount">Consultar estado de la cuenta</button>
      </div>
    </section>
    <form v-show="section === 'suspend'" class="management-section stack suspension-section" @submit.prevent="run('suspend')">
      <h3>Suspender usuario</h3>
      <p class="suspension-warning">La suspensión restringe los préstamos. No cambia la vinculación institucional ni deshabilita la cuenta de acceso.</p>
      <RemoteState :loading="rules.loading.value" :error="peopleError(rules.error.value)" @retry="rules.refresh">
        <label>Regla versionada<select v-model="ruleId" required :disabled="sending || rules.loading.value"><option value="">Seleccionar</option><option v-for="rule in rules.data.value" :key="rule.id" :value="rule.ruleId">{{ rule.title }} · v{{ rule.number }}</option></select></label>
        <p v-if="rules.data.value?.length === 0">No hay reglas manuales vigentes con suspensión.</p>
        <template v-if="selectedRule"><p>{{ selectedRule.consequence }}</p><p>Tipo: {{ selectedRule.suspensionType }}<span v-if="selectedRule.suspensionDays !== null"> · {{ selectedRule.suspensionDays }} días</span>. Versión {{ selectedRule.number }}.</p></template>
      </RemoteState>
      <p>La fecha del incidente es distinta del inicio de la suspensión, calculado por el servidor. Solo se admiten incidentes posteriores a la publicación vigente; los anteriores requieren revisión fuera de este formulario. Los daños, faltantes, pérdida y robo oficiales se gestionan desde el cierre contextual.</p>
      <label>Fecha y hora acreditadas del incidente<input v-model="incidentAt" type="datetime-local" required :disabled="sending" /></label>
      <label>Referencia interna de incidente/evidencia (UUID existente)<input v-model="incidentId" type="text" required :disabled="sending" autocomplete="off" /></label>
      <label>Motivo y fundamento de la evidencia<textarea v-model="reason" required maxlength="2000" :disabled="sending" /></label>
      <p v-if="pendingMutation('suspend:' + user.id)" role="status">Resultado incierto. Conserva el motivo y consulta las sanciones antes de actuar; no se reenviará.</p>
      <button class="danger-action" :disabled="sending || !selectedRule || !!rules.error.value || rules.loading.value || !reason.trim() || pendingMutation('suspend:' + user.id)">Confirmar solicitud de suspensión</button>
    </form>
    <form v-show="section === 'block'" class="management-section stack" @submit.prevent="run('block')">
      <h3>Bloqueo institucional</h3>
      <p>Independiente de sanciones, confianza, vinculación y cuenta. Conserva el historial y permite devoluciones. Las reservas confirmadas no se entregan durante el bloqueo; si sigue acreditado al plazo de recogida, se cancelan sin inasistencia.</p>
      <RemoteState :loading="eligibility.loading.value" :error="peopleError(eligibility.error.value)" @retry="eligibility.refresh">
        <template v-if="eligibility.data.value?.institutionalBlock">
          <p role="status">{{ eligibility.data.value.institutionalBlock.blocked ? 'Bloqueado' : 'Sin bloqueo institucional' }}</p>
          <template v-if="eligibility.data.value.institutionalBlock.blocked">
            <p>Motivo: {{ eligibility.data.value.institutionalBlock.reason }}. {{ eligibility.data.value.institutionalBlock.justification }}</p>
            <p>Aplicado: {{ dateTime(eligibility.data.value.institutionalBlock.startedAt!) }} · Actor: {{ eligibility.data.value.institutionalBlock.actor?.accountId }} · Actualizado: {{ dateTime(eligibility.data.value.institutionalBlock.changedAt!) }}</p>
          </template>
          <label v-else>Motivo institucional<select v-model="blockReason" required :disabled="sending"><option value="">Seleccionar</option><option value="MATRICULA">Matrícula</option><option value="VINCULACION">Vinculación</option><option value="NO_ACREDITACION">No acreditación</option><option value="OTRA">Otra justificada</option></select></label>
          <p v-if="!eligibility.data.value.institutionalBlock.blocked && eligibility.data.value.institutionalBlock.changedAt">Último levantamiento: {{ eligibility.data.value.institutionalBlock.justification }} · {{ dateTime(eligibility.data.value.institutionalBlock.changedAt) }} · Actor: {{ eligibility.data.value.institutionalBlock.actor?.accountId }}</p>
          <label>Justificación<textarea v-model="blockJustification" required maxlength="2000" :disabled="sending" /></label>
          <button class="primary" :disabled="sending || !blockJustification.trim() || (!eligibility.data.value.institutionalBlock.blocked && !blockReason) || pendingMutation('block:' + user.id)">Confirmar {{ eligibility.data.value.institutionalBlock.blocked ? 'levantamiento' : 'bloqueo' }}</button>
        </template>
      </RemoteState>
      <p v-if="pendingMutation('block:' + user.id)" role="status">Resultado incierto: consulta la habilitación antes de repetir. No se reenviará automáticamente.</p>
      <button v-if="pendingMutation('block:' + user.id)" type="button" @click="eligibility.refresh">Consultar habilitación</button>
    </form>
    <form v-show="section === 'sanctions'" class="management-section stack" @submit.prevent="run('lift')">
      <h3>Levantar sanción</h3>
      <p class="muted">Selecciona una sanción vigente y explica el motivo de la resolución. Finalizarla no restituye confianza.</p>
      <RemoteState
        :loading="sanctions.loading.value"
        :error="peopleError(sanctions.error.value)"
        @retry="sanctions.refresh"
        ><label
          >Sanción activa o programada<select v-model="sanctionId" required>
            <option value="">Seleccionar</option>
            <option
              v-for="s in actionableSanctions"
              :key="s.id"
              :value="s.id"
            >
              {{ sanctionStatus[s.status] }} · Desde {{ dateTime(s.startsAt) }}<template v-if="s.endsAt"> · Hasta {{ dateTime(s.endsAt) }}</template>
            </option>
          </select></label
        >
        <p v-if="sanctions.data.value && !actionableSanctions.length">No hay sanciones activas o programadas.</p></RemoteState
      ><SanctionDetails v-if="section === 'sanctions' && sanctionId" :key="sanctionId" :sanction-id="sanctionId" :revision="detailRevision" @detail-change="checkedSanction = $event" /><label>Fundamento<textarea v-model="resolution" required maxlength="2000" :disabled="sending" /></label>
      <p v-if="sanctionId && pendingMutation('lift:' + sanctionId)" role="status">Resultado incierto. Consulta el detalle de la sanción antes de repetir.</p>
      <button v-if="sanctionId && pendingMutation('lift:' + sanctionId)" type="button" :disabled="!checkedSanction || sending" @click="checkSanction">Consultar estado de la sanción</button>
      <button class="primary" :disabled="sending || !canLift || !resolution.trim() || pendingMutation('lift:' + sanctionId)">Confirmar levantamiento</button>
    </form>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <p v-if="notice" role="status" class="notice">{{ notice }}</p>
    <button :disabled="sending" @click="emit('close')">Cerrar</button>
    </div>
    <p v-else role="alert">Solo administración puede gestionar suspensiones y levantamientos.</p>
  </ModalDialog>
</template>
<style scoped>
.user-summary { display: flex; gap: 12px; align-items: center; background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px 12px; border-radius: 8px; }
.user-summary > div { flex: 1; min-width: 0; }
.user-summary p { font-size: 13px; color: #64748b; }
.management-tabs { display: flex; gap: 6px; flex-wrap: wrap; margin: 12px 0; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; }
.management-tabs button { display: flex; gap: 6px; align-items: center; flex-shrink: 0; font-size: 12px; font-weight: 700; border-color: transparent; }
.management-tabs [aria-pressed='true'] { background: #e8edf4; color: #1e3a5f; }
.management-section { padding: 0 0 20px; }
.management-section h3 { font-size: 15px; font-weight: 800; color: #0f172a; }
.management-section p { font-size: 14px; line-height: 1.5; }
.management-section label { font-size: 13px; font-weight: 600; color: #475569; }
.management-section :is(input,select,textarea) { display: block; width: 100%; margin-top: 6px; font-weight: 400; }
.account-result { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; }
.account-result strong { font-size: 14px; }
.management-section details { font-size: 11px; }
.suspension-warning { padding: 12px; border: 1px solid #fecaca; background: #fef2f2; color: #991b1b; border-radius: 10px; }
.user-administration .danger-action { color: white; background: #dc2626; border-color: #dc2626; }
@media (max-width: 600px) { .user-summary { flex-wrap: wrap; padding: 12px; } .management-tabs { gap: 0; } .management-tabs button { padding: 8px; } }
</style>
