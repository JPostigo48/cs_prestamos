<template>
  <div class="flex h-full min-h-0 flex-col bg-white text-slate-900">
    <header class="shrink-0 rounded-b-[28px] bg-[#1e3a5f] px-5 py-4 text-center text-white sm:py-5">
      <img src="/logo.png" alt="" class="mx-auto h-14 w-14 object-contain sm:h-16 sm:w-16" />
      <h1 class="mt-1 text-xl font-bold tracking-tight sm:text-2xl">CS Préstamos</h1>
      <p class="mt-1 text-xs text-blue-100 sm:text-sm">Escuela de Ciencias de la Computación</p>
    </header>

    <main class="flex flex-1 flex-col px-7 py-6 sm:px-10">
      <div class="text-center">
        <h2 class="text-2xl font-bold">Inicia sesión</h2>
        <p class="mt-1 text-sm text-slate-500">Usa tu cuenta institucional</p>
      </div>

      <div class="mt-5 space-y-4">
        <button
          type="button"
          :disabled="loading"
          class="flex min-h-11 w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium shadow-sm transition enabled:hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          @click="emit('google')"
        >
          <img src="/images.png" alt="" class="h-5 w-5 object-contain" />
          Continuar con Google
        </button>

        <div class="flex items-center gap-3 text-xs text-slate-400">
          <span class="h-px flex-1 bg-slate-200"></span>o<span
            class="h-px flex-1 bg-slate-200"
          ></span>
        </div>

        <form class="space-y-4" @submit.prevent="emit('submit')">
          <div>
            <label
              for="login-email"
              class="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600"
              >Correo institucional</label
            >
            <div class="relative">
              <Mail
                :size="18"
                class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                id="login-email"
                v-model.trim="email"
                type="email"
                autocomplete="username"
                required
                placeholder="usuario@unsa.edu.pe"
                class="min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
              />
            </div>
          </div>
          <div>
            <label
              for="login-password"
              class="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600"
              >Contraseña</label
            >
            <div class="relative">
              <LockKeyhole
                :size="18"
                class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                id="login-password"
                v-model="password"
                :type="passwordVisible ? 'text' : 'password'"
                autocomplete="current-password"
                required
                class="min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-12 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
              />
              <button
                type="button"
                class="absolute inset-y-0 right-0 grid min-w-11 place-items-center rounded-r-xl text-slate-500 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600"
                :aria-label="passwordVisible ? 'Ocultar contraseña' : 'Mostrar contraseña'"
                @click="passwordVisible = !passwordVisible"
              >
                <EyeOff v-if="passwordVisible" :size="19" />
                <Eye v-else :size="19" />
              </button>
            </div>
          </div>

          <p v-if="error" role="alert" class="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {{ error }}
          </p>

          <button
            type="submit"
            :disabled="loading"
            class="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#1e3a5f] px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-[#294f82] disabled:cursor-wait disabled:opacity-60"
          >
            {{ loading ? 'Ingresando…' : 'Ingresar' }}
            <ArrowRight v-if="!loading" :size="17" />
          </button>
        </form>

        <button
          type="button"
          class="min-h-11 w-full text-center text-sm font-medium text-blue-700 hover:underline"
          @click="emit('register')"
        >
          ¿No tienes cuenta? Solicita tu registro
        </button>
      </div>
    </main>

  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from '@lucide/vue'

withDefaults(
  defineProps<{
    prototype?: boolean
    loading?: boolean
    error?: string | null
  }>(),
  { loading: false, error: null },
)

const email = defineModel<string>('email', { required: true })
const password = defineModel<string>('password', { required: true })
const emit = defineEmits<{ submit: []; google: []; register: [] }>()
const passwordVisible = ref(false)
</script>
