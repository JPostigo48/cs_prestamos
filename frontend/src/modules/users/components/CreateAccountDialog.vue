<script setup lang="ts">
import { ref } from 'vue'
import { createAccount } from '../api/users-admin-api'
import ModalDialog from '../../../shared/components/ModalDialog.vue'
import { errorMessage } from '../../../shared/composables/useRemote'
import { peopleError } from '../people-presentation'
import { ApiError } from '../../../shared/api/client'
const props = defineProps<{ userId: string; name: string }>()
defineEmits<{ close: [] }>()
const email = ref(''),
  password = ref(''),
  sending = ref(false),
  error = ref(''),
  confirmed = ref(false),
  uncertain = ref(false)
async function submit() {
  if (sending.value || confirmed.value || uncertain.value) return
  sending.value = true
  error.value = ''
  try {
    await createAccount({
      userId: props.userId,
      email: email.value.trim(),
      password: password.value,
    })
    confirmed.value = true
    password.value = ''
  } catch (cause) {
    error.value = peopleError(errorMessage(cause))
    uncertain.value = cause instanceof ApiError && (cause.status === 0 || cause.status >= 500)
  } finally {
    sending.value = false
  }
}
</script>
<template>
  <ModalDialog title="Crear cuenta de acceso" :subtitle="name" compact :busy="sending" @close="$emit('close')"
    ><form class="stack account-form" @submit.prevent="submit">
      <p class="account-explanation">
        Se creará una cuenta con rol Usuario para esta persona. Tu sesión no cambiará.
      </p>
      <label
        >Correo institucional<input
          v-model="email"
          type="email"
          required
          autocomplete="off"
          :disabled="sending || !!confirmed" /></label
      ><label
        >Contraseña inicial<input
          v-model="password"
          type="password"
          minlength="8"
          required
          autocomplete="new-password"
          :disabled="sending || !!confirmed"
      /></label>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <p v-if="uncertain" class="error">Resultado incierto. Verifica la cuenta antes de repetir.</p>
      <p v-if="confirmed" role="status" class="notice">Cuenta de acceso creada.</p>
      <div class="row">
        <button type="button" :disabled="sending" @click="$emit('close')">Cerrar</button
        ><button class="primary" :disabled="sending || !!confirmed || uncertain">
          Confirmar creación de cuenta
        </button>
      </div>
    </form></ModalDialog
  >
</template>
<style scoped>
.account-form label { color: #475569; font-size: 14px; font-weight: 600; }
.account-form input { display: block; width: 100%; margin-top: 6px; }
.account-explanation { border: 1px solid #dbeafe; background: #eff6ff; color: #1e3a5f; padding: 14px; border-radius: 10px; font-size: 14px; line-height: 1.6; }
.account-form .row { justify-content: end; padding-top: 12px; border-top: 1px solid #e2e8f0; }
</style>
