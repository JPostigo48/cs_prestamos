import { createHash } from 'node:crypto';
import postgres from '@prisma/orm-postgres/runtime';
import contractJson from '../contract.json' with { type: 'json' };
import type { Contract } from '../contract.d.ts';
import { preflight, countBusiness, type SeedClient } from '../seeds/preflight.js';

export class MaintenanceError extends Error {}
export type Destination = { url: string; parsed: URL; kind: 'local' | 'neon'; fingerprint: string; label: string };
export function isLoopbackAddress(address: string | null) { return address === '127.0.0.1' || address === '::1'; }

export function parseDestination(raw: string | undefined): Destination {
  if (!raw) throw new MaintenanceError('DATABASE_URL no configurada.');
  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new MaintenanceError('Destino PostgreSQL inválido.'); }
  const keys = [...parsed.searchParams.keys()];
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.username || !parsed.pathname.slice(1) ||
    parsed.hash || new Set(keys).size !== keys.length ||
    keys.some((key) => !['sslmode','application_name','channel_binding'].includes(key)))
    throw new MaintenanceError('Destino PostgreSQL o parámetros de conexión no admitidos.');
  const host = parsed.hostname.toLowerCase();
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(host);
  // Neon AWS usa REGION o c-N.REGION, y el pooler se distingue en la etiqueta del endpoint.
  const neon = /^ep-[a-z0-9]+(?:-[a-z0-9]+)*\.(?:c-[0-9]+\.)?[a-z]{2}(?:-[a-z0-9]+)+-[0-9]+\.aws\.neon\.tech$/.test(host) &&
    !host.split('.')[0].endsWith('-pooler');
  if (!local && !neon) throw new MaintenanceError('Solo se admite loopback o Neon directo (no pooled).');
  let url = raw;
  if (neon) {
    const sslmode = parsed.searchParams.get('sslmode');
    if (sslmode !== null && sslmode !== 'require' && sslmode !== 'verify-full')
      throw new MaintenanceError('Neon solo admite sslmode=require o sslmode=verify-full.');
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
      throw new MaintenanceError('Neon exige verificación de certificado y hostname TLS.');
    const effective = new URL(parsed);
    effective.hostname = host;
    effective.port ||= '5432'; // No heredar PGPORT para un destino remoto ya aprobado.
    effective.searchParams.set('sslmode', 'verify-full');
    url = effective.href;
  }
  // Conservar percent-encoding del nombre de base: nunca imprimir delimitadores
  // introducidos por un path codificado como si fueran parámetros de la URL.
  const label = `${host}:${parsed.port || '5432'}/${parsed.pathname.slice(1)}/public`;
  // La confirmación de init sigue ligada a DATABASE_URL exacta, no a la URL interna.
  return { url, parsed, kind: local ? 'local' : 'neon', fingerprint: createHash('sha256').update(raw).digest('hex'), label };
}

export function assertArgs(args: string[], allowed: readonly string[]) {
  const keys = args.map((arg) => arg.split('=')[0]);
  if (keys.some((key) => !allowed.includes(key)) || new Set(keys).size !== keys.length)
    throw new MaintenanceError('Flags desconocidos o duplicados; sin conexión ni escritura.');
}
export function option(args: string[], name: string) { return args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1); }

export function authorizeWrite(args: string[], target: Destination, _initOnly: false) {
  if (!args.includes('--apply') || option(args, '--target') !== target.fingerprint ||
      option(args, '--writers-stopped') !== target.fingerprint ||
      (target.kind === 'neon' && option(args, '--confirm-remote') !== target.fingerprint))
    throw new MaintenanceError('Aprobación insuficiente: --apply, --target=<sha256>, --writers-stopped=<sha256> y confirmación remota cuando corresponda.');
}

/** Confirmación exacta de host, puerto, base y esquema; nunca incluye credenciales ni query. */
export function authorizeReset(args: string[], target: Destination) {
  const confirmation = option(args, '--confirm-target');
  if (args.length !== 1 || confirmation !== target.label)
    throw new MaintenanceError(`Reset sin confirmación exacta del destino ${target.label}. Detener backend y escritores; para autorizar en el futuro: --confirm-target=${target.label}`);
}

export async function openDatabase(target: Destination): Promise<SeedClient> {
  const client = postgres<Contract>({ contractJson, url: target.url });
  try {
    await client.connect();
    const [identity] = await client.runtime().query(client.raw.sql`
      SELECT current_database() AS database, current_user AS username,
        host(inet_server_addr()) AS address, inet_server_port() AS port
    `.returnsRow({ database: 'pg/text@1', username: 'pg/text@1', address: 'pg/text@1', port: 'pg/int4@1' }).build());
    if (!identity || identity.database !== decodeURIComponent(target.parsed.pathname.slice(1)) ||
        identity.username !== decodeURIComponent(target.parsed.username) ||
         (target.kind === 'local' && !isLoopbackAddress(identity.address)) ||
        (target.parsed.port && Number(target.parsed.port) !== identity.port))
      throw new MaintenanceError('El destino conectado no coincide con la identidad aprobada.');
    return client;
  } catch { await client.close(); throw new MaintenanceError('No se pudo verificar el destino; sin escrituras.'); }
}

export async function inspect(
  client: SeedClient,
  runtime: Pick<ReturnType<SeedClient['runtime']>, 'query'> = client.runtime(),
) {
  await preflight(client, runtime);
  return countBusiness(client, runtime);
}

export async function assertWritersStopped(client: SeedClient, runtime = client.runtime()) {
  const [row] = await runtime.query(client.raw.sql`
    SELECT count(*)::int AS sessions FROM pg_catalog.pg_stat_activity
    WHERE datname = current_database() AND pid <> pg_backend_pid()
  `.returnsRow({ sessions: 'pg/int4@1' }).build());
  if (!row || row.sessions !== 0) throw new MaintenanceError('Sesiones adicionales detectadas; detener writers y volver a inspeccionar.');
  // La ausencia de sesiones NO prueba que no puedan reconectarse: mantener la
  // ventana de mantenimiento y el bloqueo de tablas dentro de la transacción.
}

export function safeFailure(error: unknown) {
  if (error instanceof MaintenanceError) return error.message;
  // Mensajes SQL, URL y stack pueden contener PII o contraseñas.
  return 'Preflight o transacción fallida. No se publican detalles del controlador; revisar diagnóstico local seguro.';
}
