<script setup lang="ts">
import { computed, inject } from 'vue'
import { routeLocationKey } from 'vue-router'
import { getSession } from '../../auth/api/auth-api'
import { getEligibility, getTrust } from '../api/student-api'
import { useRemote } from '../../../shared/composables/useRemote'
import { ownProfileKey, useOwnProfile } from '../own-profile'
import { useOwnSanctionDetails } from '../useOwnSanctionDetails'
import { homeGreeting, readError } from '../student-presentation'
import LoanEligibilityIndicator from '../components/LoanEligibilityIndicator.vue'
import RemoteState from '../../../shared/components/RemoteState.vue'
import TrustMeter from '../../trust/components/TrustMeter.vue'
import StudentHomeContent from '../components/StudentHomeContent.vue'
import StudentPersonalHistory from '../components/StudentPersonalHistory.vue'

const props = defineProps<{ personalOnly?: boolean }>()
const session = getSession()!
const route = inject(routeLocationKey, undefined)
const eligibilityContext = computed(() => route?.fullPath ?? (props.personalOnly ? 'personal' : 'home'))
const profile = inject(ownProfileKey) ?? useOwnProfile(session).profile
const sanctionDetails = useOwnSanctionDetails(session)
const eligibility = useRemote(signal => getEligibility(session.user.id, signal))
const trust = useRemote(signal => getTrust(session.user.id, signal))
const showTrustPenalty = computed(() => {
  if (!trust.data.value?.currentlyPenalized) return false
  if (!props.personalOnly || eligibility.loading.value || eligibility.error.value) return true
  const type = eligibility.data.value?.suspension?.type
  return type !== 'TEMPORAL' && type !== 'INDEFINIDA'
})

function retryEligibility() {
  if (eligibility.loading.value || !sanctionDetails.active.value) return
  sanctionDetails.forget(eligibility.data.value?.suspension?.sanctions.map(item => item.id) ?? [])
  void eligibility.refresh()
}
function refreshSituation() {
  if (!sanctionDetails.active.value) return
  return Promise.all([trust.refresh(), eligibility.refresh()])
}
</script>

<template>
  <header :class="personalOnly ? 'student-situation' : 'student-welcome'">
    <template v-for="indicator in (personalOnly ? ['trust', 'eligibility'] : ['eligibility', 'trust'])" :key="indicator">
      <div v-if="indicator === 'trust'" class="student-trust" :role="personalOnly ? 'region' : 'group'" :aria-label="personalOnly ? undefined : 'Confianza'" :aria-labelledby="personalOnly ? 'personal-trust-title' : undefined">
        <h2 v-if="personalOnly" id="personal-trust-title">Confianza</h2>
        <RemoteState :loading="trust.loading.value" :error="readError(trust, 'tu nivel de confianza')" @retry="trust.refresh">
          <TrustMeter v-if="trust.data.value" :percentage="trust.data.value.percentage" :level="trust.data.value.level" :currently-penalized="showTrustPenalty" :hide-title="personalOnly" />
        </RemoteState>
      </div>
      <div v-else :class="personalOnly ? 'student-eligibility' : 'student-identity'">
        <h2 v-if="personalOnly">Habilitación para préstamos</h2>
        <p v-else class="student-name">{{ homeGreeting(profile.data.value?.name) }}</p>
        <div class="student-status">
          <LoanEligibilityIndicator
            v-if="sanctionDetails.active.value"
            :eligibility="eligibility.data.value"
            :loading="eligibility.loading.value"
            :error="readError(eligibility, 'tu habilitación para préstamos')"
            :context-key="eligibilityContext"
            :load-detail="sanctionDetails.load"
            @retry="retryEligibility"
          />
        </div>
      </div>
    </template>
  </header>
  <StudentPersonalHistory
    v-if="personalOnly && sanctionDetails.active.value"
    :user-id="session.user.id"
    :load-detail="sanctionDetails.load"
    :invalidate-details="sanctionDetails.reset"
    :refresh-situation="refreshSituation"
  />
  <StudentHomeContent v-else-if="!personalOnly && sanctionDetails.active.value" :user-id="session.user.id" />
</template>
<style scoped>
.student-welcome { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; gap: 12px; margin-bottom: 16px; }
.student-trust { min-width: 0; width: min(100%, 420px); }
@media (min-width: 700px) {
  .student-welcome { grid-template-columns: minmax(0, 1fr) minmax(0, clamp(280px, 37%, 420px)); column-gap: 24px; }
}
.student-name { margin: 0 0 6px; font-size: 1.8rem; font-weight: 800; line-height: 1.2; overflow-wrap: anywhere; }
@media (max-width: 1023px) { .student-name { font-size: 20px; } }
.student-status { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: start; font-size: 14px; }
.student-situation { display: grid; gap: 12px; align-items: start; margin-bottom: 20px; }
.student-situation .student-trust { width: 100%; }
.student-situation h2 { margin: 0 0 4px; font-size: 1rem; }
.student-eligibility { min-width: 0; border-top: 1px solid #dbe2ea; padding-top: 12px; }
@media (min-width: 700px) {
  .student-situation { grid-template-columns: minmax(0, min(54%, 560px)) minmax(0, 1fr); gap: 24px; }
  .student-eligibility { border-top: 0; border-inline-start: 1px solid #dbe2ea; padding: 0 0 0 24px; }
}
</style>
