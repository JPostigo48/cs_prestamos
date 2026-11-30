import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryHistory, createRouter } from 'vue-router'
import { load, loadComponent, testEnvironment, session } from './helpers/modules.mjs'
import { mount, flush, find, findAll, event, text } from './helpers/renderer.mjs'

const auth = await load('modules/auth/api/auth-api')
const layout = await loadComponent('shared/layouts/AppLayout')
const policy = await load('modules/auth/access-policy')
beforeEach(testEnvironment)
async function open(role, path = '/app', authSession = session(role)) {
  auth.saveSession(authSession)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }] })
  await router.push(path)
  await router.isReady()
  return { ...mount(layout, {}, [router]), router }
}

const profileTrigger = root => findAll(root, n => n.props['aria-label'] === 'Mi perfil')[0]
const openProfile = async root => {
  const trigger = profileTrigger(root)
  await event(trigger, 'click', { currentTarget: trigger })
  return find(root, 'dialog')
}
function switchSession(next) {
  auth.saveSession(next)
  window.dispatchEvent(Object.assign(new Event('storage'), { storageArea: localStorage, key: 'cs-prestamos-session' }))
}

test('perfil: un único control reusa una lectura en curso y válida al cerrar, reabrir y navegar', async () => {
  const holder = session('OPERADOR', 'ADMINISTRATIVO')
  const fullName = 'Alejandra María del Valle Fernández de la Cruz · titular sintética'
  holder.user.email = 'correo-institucional-largo-de-prueba@fixture.invalid'
  const calls = []
  let complete
  globalThis.fetch = (url, { method, signal }) => {
    calls.push([url, method, signal])
    return new Promise(resolve => { complete = resolve })
  }
  const app = await open('OPERADOR', '/app', holder)
  try {
    const first = await openProfile(app.root)
    assert.match(text(first), /Cargando los datos/)
    await event(first, 'cancel')
    const second = await openProfile(app.root)
    assert.equal(calls.length, 1)
    complete(Response.json({ id: holder.user.id, name: fullName, userType: 'ADMINISTRATIVO', institutionalId: null, phone: null, hasCurrentAffiliation: false }))
    await flush()
    assert.ok(text(second).includes(fullName))
    assert.ok(text(second).includes(holder.user.email))
    assert.match(text(second), /Rol de acceso\s+Operador\s+Tipo de usuario institucional\s+Administrativo/)
    assert.match(text(second), /No registrada.*No vigente/)
    assert.match(text(second), /No hay un teléfono registrado/)
    assert.doesNotMatch(text(second), /Cerrar sesión/)
    await event(second, 'cancel')
    await app.router.push('/app/catalog'); await flush()
    const third = await openProfile(app.root)
    assert.ok(text(third).includes(fullName))
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], `/api/users/${holder.user.id}`)
    assert.equal(calls[0][1], 'GET')
  } finally { app.unmount(); await flush() }
})

for (const resolved of [false, true]) test(`perfil: cambio de titular con lectura ${resolved ? 'cacheada' : 'en curso'}`, async () => {
  const old = session(), next = session('ADMINISTRADOR', 'ADMINISTRATIVO')
  next.accessToken = 'offline-second-token'
  next.user = { ...next.user, id: '22222222-2222-4222-8222-222222222222', email: 'segunda@fixture.invalid' }
  const record = { id: old.user.id, name: 'Titular anterior sintético', phone: '+1 202 555 0142', userType: 'DOCENTE', institutionalId: 'FICTICIO-01', hasCurrentAffiliation: true }
  const calls = []
  let finish
  globalThis.fetch = (url, { signal }) => {
    calls.push({ url, signal })
    return new Promise(resolve => { finish = resolve })
  }
  const app = await open('USUARIO', '/app', old)
  try {
    if (resolved) { finish(Response.json(record)); await flush() }
    const dialog = await openProfile(app.root)
    assert.match(text(dialog), /test@example\.invalid/)
    assert.equal(text(dialog).includes(record.name), resolved)
    assert.equal(text(dialog).includes(record.phone), resolved)
    switchSession(next)
    await flush()
    assert.equal(calls[0].signal.aborted, true)
    if (!resolved) { finish(Response.json(record)); await flush() }
    assert.equal(profileTrigger(app.root), undefined)
    assert.equal(find(app.root, 'dialog'), undefined)
    assert.doesNotMatch(text(app.root), /Titular anterior sintético|test@example\.invalid|segunda@fixture\.invalid|555 0142/)
    assert.equal(calls.length, 1)
  } finally { app.unmount(); await flush() }

  globalThis.fetch = async () => Response.json({ ...record, id: next.user.id, name: 'Titular siguiente sintético', phone: '+1 202 555 0173' })
  const remounted = await open('ADMINISTRADOR', '/app', next)
  try {
    const dialog = await openProfile(remounted.root)
    assert.match(text(dialog), /Titular siguiente sintético.*segunda@fixture\.invalid/)
    assert.match(text(dialog), /555 0173/)
    assert.doesNotMatch(text(remounted.root), /Titular anterior sintético|test@example\.invalid|555 0142/)
  } finally { remounted.unmount(); await flush() }
})

for (const role of ['USUARIO', 'OPERADOR', 'ADMINISTRADOR']) {
  test(`menú ${role}: grupos exactos, sin duplicados y todos los destinos autorizados`, () => {
    const groups = policy.navigationGroups(role)
    assert.deepEqual(groups.map(group => group.label), role === 'ADMINISTRADOR' ? ['Operaciones', 'Administración', 'Personal'] : ['Operaciones', 'Personal'])
    const links = groups.flatMap(group => group.links)
    assert.equal(new Set(links.map(link => link.to)).size, links.length)
    assert.equal(links.filter(link => link.label === 'Inventario').length, role === 'ADMINISTRADOR' ? 1 : 0)
    assert.equal(links.filter(link => link.label === 'Categorías').length, 0)
    assert.deepEqual(groups.at(-1).links.map(link => link.to), ['/app/history', '/app/personal', '/app/terms'])
    for (const link of links) assert.equal(policy.canAccess(link.to, role), true, link.to)
    for (const path of ['/app/admin/inventory', '/app/admin/inventory/categories', '/app/admin/catalog', '/app/admin/users', '/app/admin/appeals', '/app/admin/settings'])
      assert.equal(policy.canAccess(path, role), role === 'ADMINISTRADOR', path)
    assert.equal(policy.canAccess('/app/loans', role), role !== 'USUARIO')
    assert.equal(policy.canAccess('/app/registrations', role), role !== 'USUARIO')
    assert.equal(policy.canAccess('/app/reservations', role), true)
    assert.equal(policy.canAccess('/app/admin/inventory/unknown', role), false)
  })
}

test('administrador hereda todos los destinos de operador y subruta categorías selecciona Inventario', async () => {
  const operator = policy.navigationGroups('OPERADOR').flatMap(group => group.links).map(link => link.to)
  const admin = policy.navigationGroups('ADMINISTRADOR').flatMap(group => group.links).map(link => link.to)
  for (const destination of operator) assert.ok(admin.includes(destination))
  const app = await open('ADMINISTRADOR', '/app/admin/inventory/categories')
  try {
    const nav = findAll(app.root, n => n.props.id === 'app-navigation')[0]
    assert.equal(find(nav, 'a', 'Inventario').props['aria-current'], 'location')
    assert.equal(find(nav, 'a', 'Catálogo').props['aria-current'], undefined)
    assert.equal(find(app.root, 'button', 'Más').props['aria-label'], 'Más · Inventario, sección actual')
    await event(find(app.root, 'button', 'Más'), 'click')
    await app.router.push('/app/history'); await flush()
    assert.equal(find(app.root, 'button', 'Más').props['aria-expanded'], false)
  } finally { app.unmount() }
})

for (const [role, count] of [['USUARIO', 5], ['OPERADOR', 7], ['ADMINISTRADOR', 11]]) {
  test(`layout ${role}: Más conserva destinos y Salir elimina la sesión real`, async () => {
    const app = await open(role)
    try {
      const nav = findAll(app.root, n => n.props.id === 'app-navigation')[0]
      assert.equal(findAll(nav, n => n.tag === 'a').length, count)
      assert.equal(find(nav, 'a', 'Mis reservas y préstamos').props.href, '/app/history')
      assert.equal(findAll(nav, n => n.tag === 'a').at(-1).props.href, '/app/terms')
      await event(find(app.root, 'button', 'Más'), 'click')
      assert.equal(findAll(app.root, n => n.props.class === 'content-shell')[0].props.inert, true)
      await event(findAll(app.root, n => n.props['aria-label'] === 'Cerrar navegación')[0], 'click')
      assert.equal(find(app.root, 'button', 'Más').props['aria-expanded'], false)
      assert.equal(findAll(app.root, n => n.props.class === 'content-shell')[0].props.inert, undefined)
      await event(findAll(app.root, n => n.tag === 'button' && n.props['aria-label'] === 'Cerrar sesión')[0], 'click')
      await flush()
      assert.equal(auth.getSession(), null)
      assert.equal(app.router.currentRoute.value.path, '/login')
    } finally { app.unmount() }
  })
}

test('detalle mantiene Catálogo seleccionado sin marcar Inicio; la cabecera no duplica el buscador', async () => {
  const app = await open('USUARIO', '/app/catalog/resource-test')
  try {
    const nav = findAll(app.root, n => n.props.id === 'app-navigation')[0]
    const catalog = find(nav, 'a', 'Catálogo')
    assert.equal(catalog.props['aria-current'], 'location')
    assert.equal(find(nav, 'a', 'Inicio').props['aria-current'], undefined)
    assert.equal(findAll(app.root, n => n.tag === 'form').length, 0)
    assert.equal(findAll(app.root, n => n.props.id === 'app-header-search').length, 0)
  } finally { app.unmount() }
})

test('cabecera: actualiza el título, respeta el h1 propio y no conserva títulos al salir de una sección', async () => {
  auth.saveSession(session('ADMINISTRADOR'))
  const empty = { render: () => null }
  const detail = { template: '<h1>Recurso de prueba</h1>' }
  const denied = { template: '<h1>Acceso denegado</h1>' }
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/app/loans', component: empty, meta: { institutionalTitle: 'Préstamos y devoluciones' } },
    { path: '/app/catalog/:resourceId', component: detail, meta: { institutionalTitle: 'Catálogo', contentOwnsTitle: true } },
    { path: '/app/denied', component: denied },
    { path: '/:pathMatch(.*)*', component: empty },
  ] })
  await router.push('/app/loans')
  const app = mount(layout, {}, [router])
  try {
    const title = () => findAll(app.root, n => n.props.class === 'header-title')[0]
    const headings = () => findAll(app.root, n => n.tag === 'h1').map(text)
    const main = () => find(app.root, 'main')
    assert.deepEqual(headings(), ['Préstamos y devoluciones'])
    assert.equal(main().props['aria-labelledby'], title().props.id)
    await router.push('/app/catalog/fixture'); await flush()
    assert.equal(title().tag, 'span')
    assert.equal(text(title()), 'Catálogo')
    assert.deepEqual(headings(), ['Recurso de prueba'])
    assert.equal(main().props['aria-labelledby'], undefined)
    await router.push('/app/denied'); await flush()
    assert.equal(text(title()), 'Panel Institucional')
    assert.deepEqual(headings(), ['Acceso denegado'])
  } finally { app.unmount() }
})

for (const [role, destinations] of [
  ['USUARIO', ['/app', '/app/catalog', '/app/history']],
  ['OPERADOR', ['/app', '/app/catalog', '/app/loans']],
  ['ADMINISTRADOR', ['/app', '/app/catalog', '/app/loans']],
]) {
  test(`navegación ${role}: prioridades del rol y selección secundaria reactiva`, async () => {
    const app = await open(role, destinations[0])
    try {
      const nav = findAll(app.root, n => n.props['aria-label'] === 'Accesos principales')[0]
      assert.deepEqual(findAll(nav, n => n.tag === 'a').map(n => n.props.href), destinations)
      const more = () => find(app.root, 'button', 'Más')
      assert.equal(more().props['aria-label'], undefined)
      if (role !== 'USUARIO') {
        await app.router.push('/app/terms'); await flush()
        assert.equal(more().props['aria-label'], 'Más · Mis términos, sección actual')
        await app.router.push(destinations[0]); await flush()
        assert.equal(more().props['aria-label'], undefined)
      }
    } finally { app.unmount() }
  })
}
