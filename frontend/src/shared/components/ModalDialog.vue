<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, onUnmounted, ref, watch } from 'vue'
import { X } from '@lucide/vue'
const props = defineProps<{ title: string; subtitle?: string; busy?: boolean; mobileSheet?: boolean; compact?: boolean; scrollBody?: boolean; contentTitleId?: string; returnFocus?: HTMLElement | null }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const closeButton = ref<HTMLButtonElement>()
let previousFocus: HTMLElement | null = null
let previousOverflow = ''
onMounted(() => {
  previousFocus = props.returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  dialog.value?.showModal()
})
onBeforeUnmount(() => {
  dialog.value?.close()
  document.body.style.overflow = previousOverflow
})
onUnmounted(() => {
  void nextTick(() => {
    if (previousFocus?.isConnected && (!(props.returnFocus || props.contentTitleId) || !previousFocus.matches(':disabled'))) previousFocus.focus()
    else document.getElementById('app-content')?.focus()
  })
})
function cancel(event: Event) {
  event.preventDefault()
  requestClose()
}
function requestClose() {
  if (!props.busy) emit('close')
}
watch(() => props.busy, busy => {
  if (props.scrollBody && !busy && dialog.value?.open && !dialog.value.contains(document.activeElement)) {
    closeButton.value?.focus({ preventScroll: true })
  } else if (props.returnFocus && busy && dialog.value?.open && !dialog.value.contains(document.activeElement)) {
    dialog.value.focus({ preventScroll: true })
  }
}, { flush: 'post' })
function trapFocus(event: KeyboardEvent) {
  if (event.key !== 'Tab' || !dialog.value) return
  const controls = [...dialog.value.querySelectorAll<HTMLElement>(
    'button, a[href], input, select, textarea, [tabindex]',
  )].filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[inert]') && element.getClientRects().length > 0)
  const first = controls[0]
  const last = controls.at(-1)
  if (!first) {
    event.preventDefault()
    dialog.value.focus()
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}
</script>
<template>
  <dialog ref="dialog" tabindex="-1" :class="{ 'mobile-sheet': mobileSheet, compact, 'scroll-body': scrollBody }" :aria-labelledby="contentTitleId || 'modal-title'" :aria-busy="busy" @cancel="cancel" @keydown="trapFocus">
    <header class="modal-heading" :class="{ 'modal-heading--content-title': contentTitleId }">
      <div v-if="!contentTitleId"><h2 id="modal-title">{{ title }}</h2><slot name="context"><p v-if="subtitle">{{ subtitle }}</p></slot></div>
      <button ref="closeButton" type="button" aria-label="Cerrar diálogo" :autofocus="scrollBody" :disabled="scrollBody || contentTitleId ? undefined : busy" :aria-disabled="(scrollBody || contentTitleId) && busy ? true : undefined" @click="requestClose"><X :size="20" aria-hidden="true" /></button>
    </header>
    <template v-if="scrollBody">
      <div class="modal-body"><slot /></div>
      <footer v-if="$slots.footer" class="modal-footer"><slot name="footer" /></footer>
    </template>
    <slot v-else />
  </dialog>
</template>
<style scoped>
dialog { width: 100%; max-width: min(560px, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); overflow: auto; border: 0; border-radius: .8rem; padding: 1.5rem; margin: auto; color: #172b44; background: white; box-shadow: 0 24px 48px #0f172a40; overflow-wrap: anywhere; }
dialog::backdrop { background: #0f172a66; backdrop-filter: blur(4px); }
dialog.compact { max-width: min(448px, calc(100vw - 2rem)); }
button:focus-visible { outline: 2px solid #2563eb; outline-offset: 3px; }
.modal-heading { display: flex; justify-content: space-between; align-items: start; gap: 16px; margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid #e2e8f0; }
.modal-heading h2 { font-size: 18px; font-weight: 800; margin: 0; }
.modal-heading p { font-size: 12px; color: #94a3b8; margin-top: 4px; }
.modal-heading button { display: flex; flex-shrink: 0; padding: 4px; border: 0; background: transparent; color: #64748b; }
.modal-heading--content-title { position: absolute; inset: 12px 12px auto auto; margin: 0; padding: 0; border: 0; }
.modal-heading--content-title button { display: grid; place-items: center; inline-size: 44px; block-size: 44px; }
.modal-heading--content-title button[aria-disabled='true'] { opacity: .55; cursor: not-allowed; }
dialog.scroll-body[open] {
  --modal-inset: 24px;
  display: flex;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
}
.scroll-body .modal-heading { flex: none; margin: 0; padding: 14px var(--modal-inset); align-items: center; gap: 12px; }
.scroll-body .modal-heading > div { min-width: 0; }
.scroll-body .modal-heading p { margin: 2px 0 0; font-size: 13px; color: #64748b; }
.scroll-body .modal-heading button { padding: 10px; }
.scroll-body .modal-heading button[aria-disabled='true'] { opacity: .55; cursor: not-allowed; }
.modal-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 16px var(--modal-inset); }
.modal-footer { flex: none; padding: 12px var(--modal-inset); border-top: 1px solid #e2e8f0; }
@media (max-width: 600px) {
  dialog.scroll-body.mobile-sheet[open] { --modal-inset: 16px; padding: 0; }
  .scroll-body .modal-heading { padding-block: 10px; }
  .scroll-body .modal-heading button { padding: 12px; }
  .scroll-body.mobile-sheet .modal-footer { padding-bottom: calc(12px + env(safe-area-inset-bottom)); }
}
</style>
