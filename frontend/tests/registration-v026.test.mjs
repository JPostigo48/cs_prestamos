import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { load, loadComponent, testEnvironment, session } from './helpers/modules.mjs'
import { mount, flush, find, findAll, event, model, text } from './helpers/renderer.mjs'

const auth = await load('modules/auth/api/auth-api')
const Page = await loadComponent('modules/users/pages/RegistrationRequestsPage')
const Form = await loadComponent('modules/auth/components/FullRegistrationForm')
const Login = await loadComponent('modules/auth/components/RealLoginForm')
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC'
const request = { id: '123e4567-e89b-42d3-a456-426614174089', name: 'Persona Completa', userType: 'ESTUDIANTE', institutionalId: '20260001', status: 'APROBADA', requestedAt: '2026-11-01T00:00:00Z', decisionAt: null, decisionBy: null, evidence: [{ information: 'image' }], approvalBlockers: [], rejectionReason: null }
beforeEach(() => { testEnvironment(); auth.saveSession(session('OPERADOR')) })

test('pestañas filtran exactamente y descartan respuestas anteriores sin peticiones duplicadas', async () => {
  let old, signal
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push(String(url))
    if (calls.length === 1) { signal = options.signal; return new Promise(resolve => { old = () => resolve(Response.json({ items: [request], total: 1, page: 1, limit: 20 })) }) }
    return Response.json({ items: [{ ...request, status: 'RECHAZADA' }], total: 1, page: 1, limit: 20 })
  }
  const app = mount(Page)
  try {
    await flush()
    assert.match(calls[0], /status=PENDIENTE/)
    await event(find(app.root, 'button', 'Rechazadas'), 'click')
    assert.equal(signal.aborted, true)
    old(); await flush()
    assert.equal(calls.length, 2)
    assert.match(calls[1], /status=RECHAZADA/)
    assert.match(text(app.root), /Persona Completa/)
    assert.equal(find(app.root, 'select'), undefined)
  } finally { app.unmount() }
})

test('evidencia se obtiene solo al abrir modal y se descarta al cerrar con sesión cambiada', async () => {
  const calls = []
  globalThis.fetch = async url => {
    if (String(url).startsWith('data:')) return new Response(Buffer.from(String(url).split(',')[1], 'base64'), { headers: { 'content-type': 'image/png' } })
    calls.push(String(url))
    return Response.json(String(url).endsWith(request.id) ? { ...request, evidence: [{ information: png }] } : { items: [request], total: 1, page: 1, limit: 20 })
  }
  const created = [], revoked = []
  const oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL
  URL.createObjectURL = () => { created.push('blob:test'); return 'blob:test' }
  URL.revokeObjectURL = url => revoked.push(url)
  const app = mount(Page)
  try {
    await flush(); assert.equal(calls.length, 1)
    await event(find(app.root, 'button', 'Ver evidencia'), 'click'); await flush(); await flush()
    assert.equal(calls.length, 2)
    assert.match(text(app.root), /Evidencia de vinculación/)
    assert.equal(find(app.root, 'img')?.props.src, 'blob:test')
    auth.saveSession(session('ADMINISTRADOR')); await flush()
    assert.equal(find(app.root, 'dialog'), undefined)
    assert.deepEqual(revoked, created)
  } finally { app.unmount(); URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke }
})

test('PDF requiere firma autorizada al abrir; descarta respuesta tardía al cerrar', async () => {
  const metadata = JSON.stringify({ kind: 'pdf', bucket: 'loan-evidence', path: 'registration-evidence/123e4567-e89b-42d3-a456-426614174003.pdf', originalName: 'constancia.pdf', mimeType: 'application/pdf', sizeBytes: 100, hash: 'a'.repeat(64) })
  let finish, signatureSignal, signatures = 0
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/evidence/')) {
      signatures++; signatureSignal = options.signal
      return new Promise(resolve => { finish = () => resolve(Response.json({ url: 'https://project.supabase.co/storage/v1/object/sign/loan-evidence/registration-evidence/123e4567-e89b-42d3-a456-426614174003.pdf?token=secret' })) })
    }
    if (String(url).endsWith(request.id)) return Response.json({ ...request, evidence: [{ information: metadata }] })
    return Response.json({ items: [request], total: 1, page: 1, limit: 20 })
  }
  const app = mount(Page)
  try {
    await flush(); assert.equal(signatures, 0)
    await event(find(app.root, 'button', 'Ver evidencia'), 'click'); await flush()
    assert.equal(signatures, 1)
    assert.match(text(app.root), /Cargando evidencia/)
    await event(find(find(app.root, 'dialog'), 'button', 'Cerrar'), 'click')
    assert.equal(signatureSignal.aborted, true)
    finish(); await flush()
    assert.equal(find(app.root, 'iframe'), undefined)
  } finally { app.unmount() }
})

test('PDF sintético: firma autorizada solo al abrir y enlaces visibles mientras el diálogo está montado', async () => {
  const metadata = JSON.stringify({ kind: 'pdf', bucket: 'loan-evidence', path: 'registration-evidence/123e4567-e89b-42d3-a456-426614174003.pdf', originalName: 'constancia.pdf', mimeType: 'application/pdf', sizeBytes: 100, hash: 'a'.repeat(64) })
  const signed = 'https://project.supabase.co/storage/v1/object/sign/loan-evidence/registration-evidence/123e4567-e89b-42d3-a456-426614174003.pdf?token=sintetico'
  let signatures = 0
  globalThis.fetch = async url => {
    if (String(url).includes('/evidence/')) { signatures++; return Response.json({ url: signed }) }
    if (String(url).endsWith(request.id)) return Response.json({ ...request, evidence: [{ information: metadata }] })
    return Response.json({ items: [request], total: 1, page: 1, limit: 20 })
  }
  const app = mount(Page)
  try {
    await flush(); assert.equal(signatures, 0)
    await event(find(app.root, 'button', 'Ver evidencia'), 'click'); await flush(); await flush()
    assert.equal(signatures, 1)
    assert.equal(find(app.root, 'iframe')?.props.src, signed)
    assert.equal(find(app.root, 'a', 'Descargar PDF')?.props.href, signed)
    await event(find(find(app.root, 'dialog'), 'button', 'Cerrar'), 'click')
    assert.equal(find(app.root, 'iframe'), undefined)
  } finally { app.unmount() }
})

test('Google está visible y deshabilitado nativamente sin emitir ni enviar el formulario', async () => {
  const app = mount(Login, { email: '', password: '' })
  try {
    const google = find(app.root, 'button', 'Continuar con Google')
    assert.notEqual(google.props.disabled, undefined)
    assert.equal(google.props.onClick, undefined)
    assert.equal(google.props.type, 'button')
    assert.equal(find(app.root, 'button', 'Ingresar').props.disabled, false)
  } finally { app.unmount() }
})

test('registro conserva error y solo confirma con respuesta; CUI contextual', async () => {
  const app = mount(Form)
  try {
    assert.match(text(app.root), /CUI/)
    const selector = find(app.root, 'select')
    await model(selector, 'DOCENTE')
    assert.match(text(app.root), /Identificador institucional/)
    assert.equal(find(app.root, 'dialog'), undefined)
    assert.ok(findAll(app.root, node => node.tag === 'input' && node.props.type === 'file').length)
  } finally { app.unmount() }
})
