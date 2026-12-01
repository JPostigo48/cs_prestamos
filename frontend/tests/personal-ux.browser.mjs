// Smoke offline focalizado; Edge/Chromium local, sin backend ni archivos de entorno.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { session } from './helpers/modules.mjs'
import { sanction, rule, userId } from './helpers/trust-fixtures.mjs'
import { compatibility } from './helpers/inventory-compatibility-fixtures.mjs'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const profile = mkdtempSync(join(tmpdir(), 'cs-prestamos-ux-browser-'))
const origin = 'http://127.0.0.1:4189'
let server, child, socket, otherTab
let sequence = 0
const pending = new Map(), errors = []
const send = (method, params = {}, target = socket) => new Promise((resolve, reject) => {
  const id = ++sequence
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(method + ' timeout')) }, 10000)
  pending.set(id, message => { clearTimeout(timer); message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result) })
  target.send(JSON.stringify({ id, method, params }))
})
const evaluate = async (expression, target) => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, target)
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result.value
}
const wait = async expression => {
  for (let i = 0; i < 70; i++) {
    try { if (await evaluate(expression)) return }
    catch (error) { if (!/Execution context was destroyed|Cannot find context/.test(error.message)) throw error }
    await sleep(100)
  }
  throw new Error('No se cumplió: ' + expression)
}
const instant = days => new Date(Date.now() + days * 86400000).toISOString()
const loan = { id: 'loan-fixture', userId, copyId: 'copy-fixture', status: 'FINALIZADO', startsAt: instant(-4), endsAt: instant(-1), return: { returnedAt: instant(-2) }, configurationSnapshot: null, returnChecklist: null }
const reservation = { id: 'reservation-fixture', userId, copyId: loan.copyId, status: 'RECOGIDA', requestedAt: instant(-5), pickupDeadline: instant(-4), pickedUpAt: instant(-4), cancelledAt: null, cancellationReason: null, loanId: loan.id, loanDurationHours: 24, configurationSnapshot: null }
const detail = sanction({ status: 'FINALIZADA', startsAt: instant(-1), endsAt: instant(-1), reason: null, violationId: 'violation-fixture', previousTrust: 100, resultingTrust: 98, rule: rule({ title: 'R-RES:LEVE', description: JSON.stringify({ format: 'epcc.official-policy/v1', kind: 'NO_SHOW' }), suspensionType: 'NINGUNA', suspensionDays: null }) })
const category = { id: 'category-ux', nombre: 'Libros', activo: true, tiempoMaximoPrestamoDias: 1, tiempoMaximoPrestamoHoras: 24 }
const resource = { id: 'resource-fixture', categoriaId: category.id, categoria: category, nombre: 'Libro de prueba UX', descripcion: null,
  activo: true, available: true, durationHours: null, compatibility: compatibility(), availableCopies: 1, totalCopies: 1,
  registeredStock: { libres: 1, prestados: 0, retenidos: 0, reservados: 0 },
  loanPolicy: { resourceId: 'resource-fixture', categoryId: category.id, durationHours: null, effectiveDurationHours: 24, source: 'CATEGORY' } }
const fixtures = {
  loan, reservation, detail, category, resource, session: session(),
  copy: { id: loan.copyId, recursoId: resource.id, codigoInventario: 'UX-01', estado: 'DISPONIBLE', condicionFisica: 'APTO', habilitado: true,
    compatibility: compatibility(), recurso: { id: resource.id, nombre: resource.nombre, categoriaId: category.id } },
  settings: { pickupWaitMinutes: 30, weeklySchedule: null, version: 1, updatedAt: instant(-1), timeZone: 'America/Lima',
    scheduleStatus: 'UNCONFIGURED', pickupWindowPolicy: 'FULL_WINDOW_WITHIN_INTERVAL', warning: 'Horario sin configurar.' },
  profile: { id: userId, name: 'Usuario de prueba UX', userType: 'ESTUDIANTE', institutionalId: null, hasCurrentAffiliation: true, trustPercentage: 98 },
}
const secondSession = { ...fixtures.session, accessToken: 'offline-test-token-b', user: { ...fixtures.session.user, id: 'fixture-user-b' } }
try {
  server = await preview({ root: fileURLToPath(new URL('..', import.meta.url)), envFile: false, preview: { host: '127.0.0.1', port: 4189, strictPort: true } })
  assert.equal(server.config.envFile, false)
  child = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9349', `--user-data-dir=${profile}`, '--no-first-run', '--disable-background-networking', '--disable-sync', '--disable-extensions', '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost', 'about:blank'], { stdio: 'ignore' })
  let targets
  for (let i = 0; i < 80; i++) { try { targets = await (await fetch('http://127.0.0.1:9349/json/list')).json(); break } catch { await sleep(100) } }
  assert.ok(targets, 'Edge no abrió CDP')
  async function connect(url) {
    const connection = new WebSocket(url)
    await new Promise((resolve, reject) => { connection.onopen = resolve; connection.onerror = reject })
    connection.onmessage = event => {
      const message = JSON.parse(event.data)
      if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id) }
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text)
    }
    return connection
  }
  socket = await connect(targets.find(target => target.type === 'page').webSocketDebuggerUrl)
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const f = ${JSON.stringify(fixtures)};
    const identityB = ${JSON.stringify(secondSession)};
    const audit = sessionStorage.getItem('ux-session-race') === '1';
    const key = 'cs-prestamos-session';
    if (!audit) localStorage.setItem(key, JSON.stringify(f.session));
    const initialOwner = JSON.parse(localStorage.getItem(key) || 'null')?.user.id;
    const record = entry => {
      const log = JSON.parse(sessionStorage.getItem('ux-session-log') || '[]');
      sessionStorage.setItem('ux-session-log', JSON.stringify([...log, entry]));
    };
    if (audit) {
      window.addEventListener('storage', event => {
        if (event.key !== key || !event.isTrusted) return;
        record({ type: event.newValue ? 'storage-switch' : 'storage-logout' });
        window.releaseOldHistory?.();
      });
      if (initialOwner === f.session.user.id) new MutationObserver((_, observer) => {
        if (!document.querySelector('.operation-card')) return;
        record({ type: 'stale-card' }); observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    }
    const reservationFlow = location.pathname === '/app/catalog/' + f.resource.id;
    let created;
    window.uxRequests = [];
    window.fetch = async (input, options = {}) => {
      const url = new URL(String(input), location.origin), p = url.pathname;
      const method = options.method ?? 'GET';
      window.uxRequests.push({ p, method, query: Object.fromEntries(url.searchParams) });
      let body;
      const owner = url.searchParams.get('userId');
      if (audit && (p.endsWith('/history') || p.endsWith('/reservations') || p.startsWith('/api/inventory/copies/')))
        record({ type: 'read', p, owner, auth: options.headers?.Authorization ?? null });
      if (audit && p.endsWith('/auth/authenticate')) body = { ...identityB, expiresIn: 60 };
      else if (p.endsWith('/history')) body = audit || reservationFlow ? [] : [f.loan];
      else if (p.endsWith('/reservations') && method === 'POST') {
        await new Promise(resolve => { window.confirmFixture = resolve });
        const { requestedAt, copyId } = JSON.parse(options.body);
        body = created = { ...f.reservation, requestedAt, copyId, status: 'CONFIRMADA', loanId: null, pickedUpAt: null,
          pickupDeadline: new Date(Date.parse(requestedAt) + 30 * 60000).toISOString() };
      } else if (p.endsWith('/reservations')) {
        if (audit && owner === f.session.user.id) {
          options.signal.addEventListener('abort', () => record({ type: 'abort-old-read' }), { once: true });
          // Responde al evento nativo aunque el transporte ya haya sido abortado.
          await new Promise(resolve => { window.releaseOldHistory = resolve });
        }
        const items = audit ? [{ ...f.reservation, userId: owner, status: 'CONFIRMADA',
          copyId: owner === identityB.user.id ? 'copy-b' : f.copy.id, pickupDeadline: new Date(Date.now() + 60000).toISOString() }]
          : reservationFlow ? created ? [created] : [] : [f.reservation];
        body = { items, total: items.length, page: Number(url.searchParams.get('page')), limit: Number(url.searchParams.get('limit')) };
      } else if (p.endsWith('/reservation-settings')) body = f.settings;
      else if (p.endsWith('/resources/' + f.resource.id)) body = f.resource;
      else if (p.endsWith('/resources/' + f.resource.id + '/copies')) body = [f.copy];
      else if (p.endsWith('/resources/' + f.resource.id + '/accessories')) body = { items: [] };
      else if (p.endsWith('/inventory/resources')) body = {
        data: [{ ...f.resource, available: !created, availableCopies: created ? 0 : 1,
          registeredStock: { ...f.resource.registeredStock, libres: created ? 0 : 1, reservados: created ? 1 : 0 } }],
        total: 1, page: Number(url.searchParams.get('page')), limit: Number(url.searchParams.get('limit')), compatibility: f.resource.compatibility,
      };
      else if (p.startsWith('/api/inventory/copies/')) body = audit && p.endsWith('/copy-b')
        ? { ...f.copy, id: 'copy-b', recurso: { ...f.copy.recurso, nombre: 'Libro propio de B' } } : f.copy;
      else if (p.endsWith('/sanctions')) body = [f.detail];
      else if (p.startsWith('/api/sanctions/')) body = f.detail;
      else if (p.endsWith('/appeals')) body = { items: [], total: 0, page: 1, limit: 20 };
      else if (p.endsWith('/trust')) body = { userId: f.session.user.id, percentage: 98, level: 'EXCELENTE', currentlyPenalized: false };
      else if (p.endsWith('/loan-eligibility')) body = { userId: f.session.user.id, enabled: true, reasons: [] };
      else if (p.endsWith('/categories')) body = reservationFlow ? [f.category] : [];
      else if (p.includes('/availability')) body = [];
      else if (p.startsWith('/api/users/')) body = f.profile;
      else if (p.includes('/terms/')) body = { id: 'terms-ux', number: 1, title: 'Condiciones de prueba', content: '# Documento completo\\n\\nTérminos de prueba UX.' };
      else throw new Error('Petición no simulada: ' + p);
      return Response.json(body);
    };` })
  for (const width of [1440, 375]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
    for (const route of ['/register', '/app/history', '/app/personal']) {
      await send('Page.navigate', { url: origin + route })
      await wait(route === '/register' ? `!!document.querySelector('.registration-fields')` : route.endsWith('history') ? `document.querySelectorAll('.operation-card').length === 1` : `document.body.innerText.includes('Reserva no recogida')`)
      await sleep(100)
      const metrics = await evaluate(`({ overflow: document.documentElement.scrollWidth > innerWidth, width: document.querySelector('.registration-shell')?.getBoundingClientRect().width, columns: document.querySelector('.registration-fields') && getComputedStyle(document.querySelector('.registration-fields')).gridTemplateColumns, text: document.body.innerText })`)
      assert.equal(metrics.overflow, false, route + ' overflow a ' + width)
      if (route === '/register') {
        assert.ok(width === 1440 ? metrics.width >= 720 && metrics.width <= 900 : metrics.width <= width)
        const positions = await evaluate(`Array.from(document.querySelectorAll('.registration-fields > label')).slice(0,2).map(e => ({x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y}))`)
        assert.equal(positions[0].y === positions[1].y, width === 1440, JSON.stringify(positions))
        assert.equal(positions[0].x === positions[1].x, width === 375, JSON.stringify(positions))
        await evaluate(`document.querySelector('.terms-panel button').click()`)
        await wait(`!!document.querySelector('dialog[open] .terms-content')`)
        assert.equal(await evaluate(`document.querySelector('dialog[open]').contains(document.activeElement)`), true)
        await evaluate(`document.querySelector('dialog[open] > button:last-child').click()`)
        await wait(`!document.querySelector('dialog[open]')`)
      } else if (route.endsWith('history')) {
        assert.match(metrics.text, /Préstamo devuelto/)
        assert.match(metrics.text, /Originado en tu reserva/)
        assert.doesNotMatch(metrics.text, /Consultar \/ actualizar|\(Lima\)/)
      } else {
        assert.doesNotMatch(metrics.text, /R-RES|CONFIANZA_ACTUALIZADA|no aportó|Sin apelaciones vinculadas/)
        assert.ok(await evaluate(`Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Apelar sanción'))`))
      }
      console.log('PASS', width, route, route === '/register' ? { width: metrics.width, columns: metrics.columns } : 'sin overflow; datos y acciones correctos')
    }
  }
  const button = label => `[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(label)}))`
  for (const [width, destination] of [[1440, 'history'], [768, 'catalog'], [375, 'history']]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
    await send('Page.navigate', { url: origin + `/app/catalog/${resource.id}?search=Libro&categoryId=${category.id}&limit=12` })
    await wait(`${button('Reservar ejemplar')}?.disabled === false`)
    await evaluate(`${button('Reservar ejemplar')}.click()`)
    await wait(`!!document.querySelector('dialog[open] select')`)
    await evaluate(`{ const select = document.querySelector('dialog[open] select'); select.value = ${JSON.stringify(loan.copyId)}; select.dispatchEvent(new Event('change', { bubbles: true })); }`)
    await wait(`${button('Confirmar reserva')}?.disabled === false`)
    await evaluate(`${button('Confirmar reserva')}.click()`)
    await wait(`typeof window.confirmFixture === 'function'`)
    assert.equal(await evaluate(`document.body.innerText.includes('¡Reserva confirmada!')`), false)
    await evaluate('window.confirmFixture()')
    await wait(`document.body.innerText.includes('¡Reserva confirmada!')`)
    assert.equal(await evaluate(`document.querySelector('dialog[open]').contains(document.activeElement)`), true)
    const clicked = destination === 'history' ? 'Ver mis reservas' : 'Seguir explorando'
    const readsAfter = await evaluate('window.uxRequests.length')
    await evaluate(`${button(clicked)}.click()`)
    await wait(`location.pathname === '/app/${destination}' && !document.querySelector('dialog[open]')`)
    if (destination === 'history') {
      await wait(`document.querySelector('.operation-card h2 a')?.textContent === 'Libro de prueba UX'`)
      assert.equal(await evaluate('location.search'), '?filter=por-recoger')
      assert.equal(await evaluate(`${button('Por recoger')}?.getAttribute('aria-pressed')`), 'true')
    } else {
      await wait(`document.body.innerText.includes('1 recurso encontrado') && document.body.innerText.includes('0 ejemplares disponibles')`)
      assert.equal(await evaluate('location.search'), `?search=Libro&categoryId=${category.id}&limit=12`)
    }
    assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false)
    const requests = await evaluate('window.uxRequests')
    assert.deepEqual(requests.slice(0, readsAfter).filter(r => r.p.endsWith('/reservations')).map(r => r.method), ['GET', 'POST'])
    assert.equal(requests.slice(0, readsAfter).filter(r => r.p.endsWith('/history')).length, 1)
    if (destination === 'history') assert.equal(requests.slice(readsAfter).filter(r => r.p.endsWith('/reservations') && r.query.limit === '100').length, 1)
    else assert.equal(requests.slice(readsAfter).filter(r => r.p.endsWith('/inventory/resources') && r.query.search === 'Libro' && r.query.categoryId === category.id && r.query.limit === '12').length, 1)
    console.log('PASS reserva v0.2.5', width, destination, 'recibo tras respuesta, destino nuevo, filtros y sin overflow')
  }
  const { targetId } = await send('Target.createTarget', { url: origin + '/favicon.ico' })
  const allTargets = await (await fetch('http://127.0.0.1:9349/json/list')).json()
  otherTab = await connect(allTargets.find(target => target.id === targetId).webSocketDebuggerUrl)
  await evaluate(`sessionStorage.setItem('ux-session-race', '1'); sessionStorage.removeItem('ux-session-log')`)
  const historyPath = '/app/history?filter=por-recoger'
  await send('Page.navigate', { url: origin + historyPath })
  await wait(`typeof window.releaseOldHistory === 'function'`)
  await evaluate(`localStorage.setItem('cs-prestamos-session', ${JSON.stringify(JSON.stringify(secondSession))})`, otherTab)
  const ownCard = `document.querySelector('.operation-card h2 a')?.textContent === 'Libro propio de B'`
  await wait(ownCard)
  assert.equal(await evaluate(`document.querySelectorAll('.operation-card').length`), 1)
  await evaluate(`localStorage.removeItem('cs-prestamos-session')`, otherTab)
  await wait(`location.pathname === '/login' && !!document.querySelector('input[autocomplete=username]')`)
  assert.equal(await evaluate(`document.querySelectorAll('.operation-card, dialog[open]').length`), 0)
  await evaluate(`{
    const email = document.querySelector('input[autocomplete=username]'), pass = document.querySelector('input[autocomplete=current-password]');
    email.value = 'fixture-b@example.invalid'; pass.value = 'fixture-only';
    for (const input of [email, pass]) input.dispatchEvent(new Event('input', { bubbles: true }));
    email.form.requestSubmit();
  }`)
  await wait(ownCard)
  assert.equal(await evaluate('location.pathname + location.search'), historyPath)
  assert.equal(await evaluate(`${button('Por recoger')}?.getAttribute('aria-pressed')`), 'true')
  const auditTrace = await evaluate(`JSON.parse(sessionStorage.getItem('ux-session-log'))`)
  assert.deepEqual(auditTrace.filter(e => e.type !== 'read').map(e => e.type), ['storage-switch', 'abort-old-read', 'storage-logout'])
  assert.deepEqual(auditTrace.filter(e => e.type === 'read').map(e => [e.p, e.owner, e.auth]), [
    [`/api/loans/user/${fixtures.session.user.id}/history`, null, `Bearer ${fixtures.session.accessToken}`],
    ['/api/loans/reservations', fixtures.session.user.id, `Bearer ${fixtures.session.accessToken}`],
    ...Array.from({ length: 2 }, () => [
      [`/api/loans/user/${secondSession.user.id}/history`, null, `Bearer ${secondSession.accessToken}`],
      ['/api/loans/reservations', secondSession.user.id, `Bearer ${secondSession.accessToken}`],
      ['/api/inventory/copies/copy-b', null, null],
    ]).flat(),
  ])
  console.log('PASS sesión P1: dos pestañas, A abortada sin tarjeta ni ejemplar, logout e ingreso B con historial propio; 8 lecturas')
  assert.deepEqual(errors, [])
} finally {
  otherTab?.close()
  socket?.close()
  child?.kill()
  await server?.httpServer.close()
  await sleep(500)
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
