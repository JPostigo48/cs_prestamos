import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { h, ref } from 'vue'
import { load, loadComponent, session, testEnvironment } from './helpers/modules.mjs'
import { activeLoan } from './helpers/loan-closure-fixtures.mjs'
import { event, find, findAll, flush, model, mount, text } from './helpers/renderer.mjs'

const auth = await load('modules/auth/api/auth-api')
const History = await loadComponent('modules/loans/components/ResourceHistory')
const first = 'a1000000-0000-4000-8000-000000000101'
const second = 'a1000000-0000-4000-8000-000000000102'
const loan = { ...activeLoan(), id: 'a1000000-0000-4000-8000-000000000501' }
const page = (number = 1, items = [loan], total = items.length) => Response.json({ page: number, limit: 20, items, total })
const urlOf = url => new URL(String(url), 'https://test.invalid')
const button = (root, name) => findAll(root, node => node.tag === 'button' && node.props['aria-label'] === name)[0]

beforeEach(() => { testEnvironment(); auth.saveSession(session('OPERADOR')) })

for (const role of ['OPERADOR', 'ADMINISTRADOR', 'USUARIO']) test(`historial al entrar: ${role}`, async () => {
  auth.saveSession(session(role))
  const paths = []
  globalThis.fetch = async url => { paths.push(urlOf(url).pathname + urlOf(url).search); return page() }
  const { root, unmount } = mount(History, { resourceId: first })
  try {
    await flush()
    const staff = role !== 'USUARIO'
    assert.deepEqual(paths, staff ? [`/api/loans/resource/${first}/history?page=1&limit=20`] : [])
    assert.doesNotMatch(text(root), /Consultar \/ actualizar|a1000000|No se puede confirmar que no existen/)
    if (staff) {
      assert.match(text(root), /1 préstamo.*Activo.*Devolución límite/s)
      assert.match(text(root), /No se puede confirmar la ausencia de consecuencias/)
      assert.equal(find(root, 'nav'), undefined)
    } else assert.match(text(root), /Acceso denegado/)
  } finally { unmount() }
})

test('filtro y cambio de recurso reinician la página una vez; una respuesta vieja no se publica', async () => {
  const calls = []
  let finishSecondPage, finishFilter
  globalThis.fetch = async (url, { signal }) => {
    const { pathname, searchParams } = urlOf(url)
    const number = Number(searchParams.get('page')), status = searchParams.get('status')
    calls.push({ pathname, number, status, signal })
    assert.equal(searchParams.get('limit'), '20')
    if (number === 2 && !status) return new Promise(resolve => { finishSecondPage = resolve })
    if (calls.length === 3) return new Promise(resolve => { finishFilter = resolve })
    if (status === 'FINALIZADO') return page(number, [{ ...loan, status, return: { returnedAt: '2027-01-02T00:00:00Z' } }], 41)
    return page(number, [loan], 21)
  }
  const resourceId = ref(first)
  const { root, unmount } = mount({ setup: () => () => h(History, { resourceId: resourceId.value }) })
  try {
    await flush()
    assert.match(text(root), /Página 1\s+de 2/)
    await event(button(root, 'Página siguiente'), 'click')
    assert.match(text(root), /Cargando/)
    assert.equal(button(root, 'Página siguiente').props['aria-disabled'], true)
    await model(find(root, 'select'), 'FINALIZADO')
    assert.equal(calls[1].signal.aborted, true)
    assert.match(text(root), /Cargando/)
    assert.equal(find(root, 'nav'), undefined)
    assert.doesNotMatch(text(root), /Página|21 préstamos|Activo ·|Devolución límite/)
    finishSecondPage(page(2, [loan], 21))
    await flush()
    assert.equal(find(root, 'nav'), undefined)
    finishFilter(page(1, [{ ...loan, status: 'FINALIZADO', return: { returnedAt: '2027-01-02T00:00:00Z' } }], 41))
    await flush()
    assert.match(text(root), /Devuelto.*Devolución:/s)
    assert.match(text(root), /Página 1\s+de 3/)
    await event(button(root, 'Página siguiente'), 'click')
    assert.match(text(root), /Página 2\s+de 3/)
    resourceId.value = second
    await flush()
    assert.deepEqual(calls.map(({ pathname, number, status }) => [pathname.split('/').at(-2), number, status]), [
      [first, 1, null], [first, 2, null], [first, 1, 'FINALIZADO'], [first, 2, 'FINALIZADO'], [second, 1, 'FINALIZADO'],
    ])
  } finally { unmount() }
})

test('el 503 de capacidad no es un vacío; reintentar conserva consulta y corrige página fuera de rango', async () => {
  const calls = []
  globalThis.fetch = async url => {
    const number = Number(urlOf(url).searchParams.get('page'))
    calls.push(number)
    if (calls.length === 1) return Response.json({ code: 'SCHEMA_CAPABILITY_UNAVAILABLE', operation: 'loans.history', message: `SQL ${first}` }, { status: 503 })
    if (number === 2) return page(2, [], 1)
    return page(number, [loan], calls.length === 2 ? 21 : 1)
  }
  const { root, unmount } = mount(History, { resourceId: first })
  try {
    await flush()
    assert.match(text(root), /El historial de este recurso no está disponible temporalmente/)
    assert.doesNotMatch(text(root), /aún no tiene préstamos|SCHEMA|loans\.history|a1000000|SQL/)
    await event(find(root, 'button', 'Volver a intentar'), 'click')
    await event(button(root, 'Página siguiente'), 'click')
    assert.deepEqual(calls, [1, 1, 2, 1])
    assert.match(text(root), /1 préstamo/)
    assert.equal(find(root, 'nav'), undefined)
  } finally { unmount() }
})

test('sesión vencida: indica iniciar sesión y nunca muestra el detalle técnico ni un vacío', async () => {
  globalThis.fetch = async () => Response.json({ message: `No existe sesión para ${first} en session_store` }, { status: 401 })
  const { root, unmount } = mount(History, { resourceId: first })
  try {
    await flush()
    assert.match(text(root), /La sesión terminó. Vuelve a iniciar sesión/)
    assert.doesNotMatch(text(root), /session_store|a1000000|aún no tiene préstamos/)
  } finally { unmount() }
})

test('personal consulta cambios auditados solo al desplegar; filtros por ejemplar no afectan otras sesiones', async () => {
  const paths = []
  globalThis.fetch = async url => {
    const path = urlOf(url)
    paths.push(path.pathname + path.search)
    if (path.pathname.endsWith('/copy-history')) return Response.json({ page: 1, limit: 20, total: 1, items: [{
      id: first, copyId: second, copyCode: 'INV-2', at: '2026-01-01T00:00:00Z', action: 'INVENTARIO_ESTADO_EDITADO',
      before: { status: 'NO_DISPONIBLE', condition: 'DANADO' }, after: { status: 'DISPONIBLE', condition: 'APTO' },
      actorName: 'Operador', observation: 'Aptitud verificada',
    }] })
    return page()
  }
  const { root, unmount } = mount(History, { resourceId: first, copies: [{ id: second, codigoInventario: 'INV-2' }] })
  try {
    await flush()
    assert.equal(paths.length, 1)
    await model(findAll(root, node => node.tag === 'select')[1], second)
    assert.match(paths.at(-1), /copyId=/)
    await event(find(root, 'button', 'Ver cambios auditados de ejemplares'), 'click')
    assert.match(paths.at(-1), /copy-history.*copyId=/)
    assert.match(text(root), /DANADO.*APTO.*Aptitud verificada/s)
  } finally { unmount() }
})
