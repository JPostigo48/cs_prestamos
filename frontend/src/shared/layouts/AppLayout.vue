<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref } from 'vue'
import { House, Library, FileCheck, ArrowLeftRight, ClipboardList, Scale, Users, Package, Ellipsis, X, LogOut, History, Settings, UserRound } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import { clearSession, getSession } from '../../modules/auth/api/auth-api'
import { navigationGroups, navigationIsCurrent } from '../../modules/auth/access-policy'
import { accessRoleLabels, ownProfileKey, useOwnProfile } from '../../modules/users/own-profile'
import OwnProfileDialog from '../../modules/users/components/OwnProfileDialog.vue'

const session = getSession()
const { profile, active: sessionActive, invalidate, checkSession } = useOwnProfile(session)
provide(ownProfileKey, profile)
const displayName = computed(() => profile.data.value?.name?.trim() || (profile.loading.value ? 'Cargando perfil…' : 'Nombre no disponible'))
const profileOpen = ref(false)
function openProfile(event: MouseEvent) {
  if (!checkSession()) return
  // También en navegadores que no enfocan botones pulsados con el puntero.
  const trigger = event.currentTarget as HTMLButtonElement
  trigger.focus()
  profileOpen.value = true
}
const router = useRouter()
const route = useRoute()
const headerTitle = computed(() => route.meta.institutionalTitle ?? 'Panel Institucional')
const headerIsPageTitle = computed(() => !!route.meta.institutionalTitle && !route.meta.contentOwnsTitle)
const menuOpen = ref(false)
const content = ref<HTMLElement | null>(null)
const menuToggle = ref<HTMLButtonElement | null>(null)
const roleLabel = session ? accessRoleLabels[session.user.role] : ''
const isCurrent = (to: string) => navigationIsCurrent(route.path, to)
const icons: Record<string, typeof House> = { home: House, catalog: Library, terms: FileCheck, loans: ArrowLeftRight, requests: ClipboardList, appeals: Scale, users: Users, inventory: Package, history: History, settings: Settings }
const groups = navigationGroups(session?.user.role ?? 'USUARIO').map(group => ({ ...group, links: group.links.map(link => ({ ...link, icon: icons[link.icon] })) }))
const links = groups.flatMap(group => group.links)
const secondaryCurrent = computed(() => links.slice(3).find((link) => isCurrent(link.to)))
let desktopQuery: MediaQueryList | undefined
function resetMobileMenu() { menuOpen.value = false }
onMounted(() => {
  document.body.classList?.add('real-app-active')
  desktopQuery = window.matchMedia?.('(min-width: 1024px)')
  desktopQuery?.addEventListener('change', resetMobileMenu)
})
onBeforeUnmount(() => desktopQuery?.removeEventListener('change', resetMobileMenu))
onBeforeUnmount(() => document.body.classList?.remove('real-app-active'))
const removeNavigationHook = router.afterEach(async (_to, _from, failure) => {
  if (failure) return
  checkSession()
  if (_to.path !== _from.path && content.value) content.value.scrollTop = 0
  if (!menuOpen.value) return
  menuOpen.value = false
  await nextTick()
  content.value?.focus()
})
onBeforeUnmount(removeNavigationHook)
async function closeMenu(restoreToggle = false) {
  menuOpen.value = false
  await nextTick()
  if (restoreToggle) menuToggle.value?.focus()
  else content.value?.focus()
}
async function toggleMenu() {
  menuOpen.value = !menuOpen.value
  if (menuOpen.value) {
    await nextTick()
    document.getElementById('app-navigation')?.querySelector<HTMLElement>('a')?.focus()
  }
}
function logout() {
  invalidate()
  clearSession()
  void router.replace('/login')
}
</script>

<template>
  <div class="application">
    <a class="skip-link" href="#app-content">Saltar al contenido</a>
    <div class="app-body">
      <nav id="app-navigation" :class="{ open: menuOpen }" aria-label="Navegación principal" @keydown.esc.prevent="closeMenu(true)">
        <strong class="brand sidebar-brand"><img src="/logo.png" alt="" />CS Préstamos</strong>
        <div class="mobile-menu-heading mobile-only"><strong>Navegación</strong><button type="button" aria-label="Cerrar navegación" @click="closeMenu(true)"><X :size="20" aria-hidden="true" /></button></div>
        <template v-for="group in groups" :key="group.label">
        <p class="navigation-group">{{ group.label }}</p>
        <RouterLink v-for="link in group.links" :key="link.to" :to="link.to" :class="{ 'is-active': isCurrent(link.to) }" :aria-current="isCurrent(link.to) ? (route.path === link.to ? 'page' : 'location') : undefined" @click="route.path === link.to && menuOpen && closeMenu()">
          <component :is="link.icon" :size="16" aria-hidden="true" /><span>{{ link.label }}</span>
        </RouterLink>
        </template>
        <div v-if="session && sessionActive" class="mobile-account mobile-only"><strong>{{ displayName }}</strong><p>{{ session.user.email }} · {{ roleLabel }}</p><button type="button" aria-label="Cerrar sesión" title="Cerrar sesión" @click="logout"><LogOut :size="24" aria-hidden="true" /></button></div>
      </nav>
      <div class="content-shell" :inert="menuOpen || undefined">
        <header class="app-header">
          <strong class="brand mobile-only"><img src="/logo.png" alt="" />CS Préstamos</strong>
          <h1 v-if="headerIsPageTitle" id="app-page-title" class="header-title" :title="headerTitle">{{ headerTitle }}</h1>
          <span v-else class="header-title" :title="headerTitle">{{ headerTitle }}</span>
          <button v-if="session && sessionActive" class="profile-trigger" type="button" aria-label="Mi perfil" aria-haspopup="dialog" @click="openProfile">
            <UserRound :size="20" aria-hidden="true" />
            <span class="profile-trigger-copy">
              <span class="profile-trigger-name" :title="displayName">{{ displayName }}</span>
              <small><span>{{ roleLabel }}</span><span class="profile-trigger-email" :title="session.user.email">{{ session.user.email || 'Correo no disponible' }}</span></small>
            </span>
          </button>
          <button class="logout" type="button" aria-label="Cerrar sesión" title="Cerrar sesión" @click="logout"><LogOut :size="24" aria-hidden="true" /></button>
        </header>
        <main id="app-content" ref="content" tabindex="-1" :aria-labelledby="headerIsPageTitle ? 'app-page-title' : undefined" :class="{ 'compact-content-top': route.meta.compactContentTop }"><RouterView /></main>
      </div>
    </div>
    <nav class="mobile-navigation" aria-label="Accesos principales">
      <RouterLink v-for="link in links.slice(0, 3)" :key="link.to" :to="link.to" :aria-current="isCurrent(link.to) ? 'page' : undefined" @click="menuOpen && closeMenu()"><component :is="link.icon" :size="20" aria-hidden="true" /><span>{{ link.short }}</span></RouterLink>
      <button ref="menuToggle" type="button" class="menu-toggle" :class="{ 'is-active': secondaryCurrent }" :aria-label="secondaryCurrent ? `Más · ${secondaryCurrent.label}, sección actual` : undefined" aria-controls="app-navigation" :aria-expanded="menuOpen" @click="toggleMenu"><Ellipsis :size="20" aria-hidden="true" /><span>Más</span></button>
    </nav>
    <OwnProfileDialog v-if="profileOpen && session && sessionActive" :user="session.user" :profile="profile.data.value" :loading="profile.loading.value" :failed="!!profile.error.value" @close="profileOpen = false" @retry="profile.refresh" />
  </div>
</template>

<style>
.application .navigation-group { color: #94a3b8; text-transform: uppercase; font-size: 10px; font-weight: 700; letter-spacing: .08em; margin: 20px 12px 6px; }
/* Compartido por las páginas reales, sin afectar al showcase ni al prototipo. */
@font-face {
  font-family: 'CS Inter';
  src: url('/fonts/inter/InterVariable.woff2') format('woff2');
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
}
body.real-app-active { min-width: 0; }
.application *, .application *::before, .application *::after { box-sizing: border-box; }
.application .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; clip-path: inset(50%); overflow: hidden; white-space: nowrap; }
.application .mobile-navigation { display: none; }
.application {
  --app-sidebar-width: 232px;
  --app-header-height: 72px;
  --app-mobile-nav-height: calc(66px + env(safe-area-inset-bottom));
  height: 100dvh;
  overflow: hidden;
  background: #f5f7fb;
  color: #0f172a;
  font-family: 'CS Inter', Inter, 'Segoe UI', system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  font-size: 1rem;
}
.application .app-header {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 1rem;
  height: var(--app-header-height);
  flex-shrink: 0;
  padding: 0 24px;
  background: white;
  color: #172b44;
  border-bottom: 1px solid #e2e8f0;
}
.application .brand {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: -.025em;
  width: 200px;
}
.application .brand img {
  width: 36px;
  height: 36px;
  object-fit: contain;
  padding: 4px;
  background: white;
  border-radius: 4px;
}
.application .app-header .profile-trigger {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-left: auto;
  min-height: 44px;
  max-width: min(46%, 400px);
  padding: 5px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f5f7fb;
  color: #172b44;
  text-align: left;
  cursor: pointer;
}
.application .app-header .profile-trigger:hover { background: #edf4ff; border-color: #b6c7de; }
.application .app-header .profile-trigger:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
.profile-trigger svg { flex: none; color: #526174; }
.profile-trigger-copy { display: grid; min-width: 0; gap: 2px; line-height: 1.25; }
.profile-trigger-name, .application .app-header .header-title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.profile-trigger-name { font-size: 16px; font-weight: 650; }
.profile-trigger small { display: flex; align-items: baseline; gap: 6px; min-width: 0; color: #526174; font-size: 13px; font-weight: 400; white-space: nowrap; }
.profile-trigger-email { min-width: 0; overflow: hidden; text-overflow: ellipsis; border-left: 1px solid #b6c7de; padding-left: 6px; }
.application .app-header .header-title { flex: 1 1 auto; min-width: 0; margin: 0; color: #1e293b; font-size: 24px; font-weight: 700; line-height: 1.2; }
.application .app-header .logout { display: flex; align-items: center; justify-content: center; border: 0; border-left: 1px solid #e2e8f0; border-radius: 0; padding: 8px 0 8px 16px; min-width: 48px; min-height: 44px; color: #64748b; flex-shrink: 0; }
.application .app-header .logout:hover { color: #dc2626; }
.application .app-body {
  display: flex;
  height: 100%;
  min-height: 0;
}
.application .content-shell { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
.application .sidebar-brand { width: auto; height: var(--app-header-height); flex-shrink: 0; margin: 0 -12px 16px; padding: 0 16px; border-bottom: 1px solid #ffffff1a; }
.application .mobile-only { display: none; }
.application .app-body > nav {
  width: var(--app-sidebar-width);
  flex-shrink: 0;
  padding: 0 12px 16px;
  background: #1e3a5f;
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
  color: white;
}
.application .app-body > nav a {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 14px;
  padding: 10px 12px;
  min-height: 48px;
  margin-bottom: 4px;
  border-radius: 6px;
  line-height: 20px;
  color: #dbeafe;
}
.application .app-body > nav a:hover { background: #ffffff1a; color: white; }
.application .app-body > nav a.is-active {
  background: #294f82;
  color: white;
  font-weight: 600;
}
.application .content-shell > main {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
  min-height: 0;
  padding: 32px 24px;
  width: 100%;
  max-width: 1480px;
  min-width: 0;
  margin: 0 auto;
}
@media (min-width: 1024px) {
  .application .content-shell > .compact-content-top { padding-top: 24px; }
}
.application :is(button, input, select, textarea) { min-width: 0; max-width: 100%; }
.application button { overflow-wrap: anywhere; }
.application svg { flex-shrink: 0; }
.application h1 {
  font-size: 1.8rem;
  font-weight: 800;
  margin-bottom: 1rem;
}
.application h2 {
  font-size: 1.125rem;
  font-weight: 700;
  margin-bottom: 0.7rem;
}
.application button,
.application input,
.application select,
.application textarea {
  font: inherit;
}
.application button {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 0.45rem 0.8rem;
  background: white;
  color: #172b44;
  cursor: pointer;
}
.application button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.application :focus-visible {
  outline: 3px solid #2563eb;
  outline-offset: 3px;
}
.application input:not([type='checkbox']):not([type='radio']),
.application select,
.application textarea {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 0.5rem;
  max-width: 100%;
  background: white;
  color: #172b44;
}
.application a:not(nav a) {
  text-decoration: underline;
}
.application .panel {
  background: white;
  border: 1px solid #dbe2ea;
  border-radius: 0.8rem;
  padding: 1.2rem;
  margin-bottom: 1rem;
  overflow-wrap: anywhere;
}
.application .cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: 1rem;
}
.application .primary {
  background: #1e3a5f;
  color: white;
  border-color: #1e3a5f;
}
.application button { transition: background-color .15s, border-color .15s, box-shadow .15s; }
.application .primary:hover:not(:disabled) { background: #163050; border-color: #163050; }
.application button:disabled { cursor: not-allowed; opacity: .55; }
.application .badge {
  display: inline-block;
  background: #eff6ff;
  color: #1e40af;
  border-radius: 99px;
  padding: 0.25rem 0.65rem;
  font-size: 0.8rem;
  font-weight: 600;
}
.application .table-wrap {
  overflow-x: auto;
  max-width: 100%;
}
.application table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
.application th {
  font-size: 0.75rem;
  text-transform: uppercase;
  color: #64748b;
  background: #f8fafc;
}
.application td,
.application th {
  padding: 1rem;
  border-bottom: 1px solid #e2e8f0;
  overflow-wrap: anywhere;
}
.application .category-card {
  padding: 1.4rem;
  border-radius: 1rem;
  background: #eff6ff;
  border: 1px solid #dbeafe;
}
.application .category-card:nth-child(3n + 2) {
  background: #f0fdf4;
  border-color: #dcfce7;
}
.application .category-card:nth-child(3n) {
  background: #fff7ed;
  border-color: #ffedd5;
}
.application .error {
  color: #991b1b;
  background: #fff1f2;
  padding: 0.8rem;
  border-radius: 0.4rem;
  margin: 0.7rem 0;
}
.application .notice {
  background: #ecfdf5;
  color: #065f46;
  padding: 0.8rem;
  margin: 0.7rem 0;
  border: 1px solid #a7f3d0;
  border-radius: 8px;
}
.application .muted {
  color: #526174;
}
.application .stack > * + * {
  margin-top: 0.8rem;
}
.application .row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.8rem;
  align-items: center;
}
.application .row > label {
  min-width: 0;
  max-width: 100%;
}
.application .menu-toggle {
  display: none;
}
.application .skip-link {
  position: fixed;
  top: -100px;
  left: 1rem;
  z-index: 100;
  background: white;
  padding: 1rem;
  color: #172b44;
}
.application .skip-link:focus {
  top: 0;
}
.application dialog {
  width: 100%;
  box-shadow: 0 24px 48px #0f172a40;
  max-width: min(560px, calc(100vw - 2rem));
  max-height: calc(100dvh - 2rem);
  overflow: auto;
  border: 0;
  border-radius: 0.8rem;
  padding: 1.5rem;
  margin: auto;
  color: #172b44;
  background: white;
  overflow-wrap: anywhere;
}
.application dialog::backdrop {
  background: #0f172a66;
  backdrop-filter: blur(4px);
}
.application dialog.compact { max-width: min(448px, calc(100vw - 2rem)); }
.application dialog label {
  display: block;
}
.application dialog textarea {
  width: 100%;
}
.application dialog :is(select, input:not([type='checkbox']):not([type='radio'])) { width: 100%; margin-top: 6px; }
.application dialog form > p { font-size: 14px; line-height: 1.6; color: #64748b; }
@media (max-width: 600px) {
  .application dialog.mobile-sheet { max-width: 100%; max-height: calc(100dvh - 16px); margin: auto 0 0; border-radius: 16px 16px 0 0; padding: 20px 16px calc(20px + env(safe-area-inset-bottom)); }
}
@media (max-width: 1023px) {
  .application { --app-header-height: 72px; }
  .application h1 { font-size: 20px; }
  .application .desktop-only { display: none; }
  .application .mobile-only { display: block; }
  .application .brand.mobile-only { display: flex; }
  .application .sidebar-brand { display: none; }
  .application .menu-toggle {
    display: flex;
  }
  .application .app-header { gap: 8px; }
  .application .app-header .header-title { font-size: 20px; }
  .application .app-header .profile-trigger { max-width: min(40%, 340px); }
  .profile-trigger-name { font-size: 15px; }
  .application .app-header .brand.mobile-only { width: 36px; flex-shrink: 0; font-size: 0; gap: 0; }
  .application .mobile-menu-heading { display: flex; align-items: center; justify-content: space-between; padding: 4px 12px 16px; }
  .application .mobile-menu-heading button { display: flex; padding: 10px; border: 0; color: white; background: transparent; }
  .application .mobile-account { overflow-wrap: anywhere; margin-top: 12px; }
  .application .app-body {
    padding-bottom: var(--app-mobile-nav-height);
  }
  .application .app-body > nav {
    display: none;
    width: 100%;
    height: auto;
    padding: 16px 12px 24px;
  }
  .application .app-body > nav.open {
    display: block;
  }
  .application .content-shell > main {
    padding: 16px 16px 24px;
    overflow-wrap: anywhere;
  }
  .application .app-header {
    height: var(--app-header-height);
    padding: 8px 16px;
  }
  .application .brand { width: auto; min-width: 0; font-size: 14px; }
  .application .mobile-navigation {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    position: fixed;
    inset: auto 0 0;
    z-index: 20;
    height: var(--app-mobile-nav-height);
    padding: 6px 4px calc(6px + env(safe-area-inset-bottom));
    background: white;
    border-top: 1px solid #dbe2ea;
  }
  .application .mobile-navigation :is(a, button) {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 6px 2px;
    min-width: 0;
    font-size: 10px;
    font-weight: 700;
    color: #64748b;
    line-height: 1.3;
    overflow-wrap: anywhere;
    text-decoration: none;
    border: 0;
    border-radius: 6px;
  }
  .application .mobile-navigation :is(a, button) { position: relative; }
  .application .mobile-navigation :is([aria-current='page'], [aria-expanded='true'], .is-active) { color: #1e3a5f; }
  .application .mobile-navigation :is([aria-current='page'], [aria-expanded='true'], .is-active)::after { content: ''; position: absolute; bottom: -6px; width: 48px; height: 4px; background: #1e3a5f; border-radius: 4px 4px 0 0; }
  .application :focus-visible { scroll-margin-block: 24px; }
  .application .mobile-navigation span { max-width: 100%; }
  .application .app-body > nav.open {
    position: fixed;
    inset: 0 0 var(--app-mobile-nav-height);
    z-index: 30;
  }
  .application .app-header > button:last-child {
    margin-left: 0;
  }
}
@media (max-width: 600px) {
  .application .app-header { padding-inline: 12px; }
  .application .app-header .header-title { font-size: 16px; }
  .application .app-header .profile-trigger { flex: 0 0 44px; justify-content: center; padding: 0; }
  .profile-trigger-copy { display: none; }
  .application .app-header .logout { min-width: 44px; padding-left: 8px; }
}
@media (min-width: 1280px) {
  .application .content-shell > main { padding-inline: 36px; }
}
</style>
