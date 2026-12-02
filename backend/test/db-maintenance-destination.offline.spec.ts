import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { parseDestination, safeFailure } from '../prisma/scripts/common.js';

const legacy = 'ep-synthetic.us-east-2.aws.neon.tech';
const clustered = 'ep-synthetic.c-9.us-east-2.aws.neon.tech';
const uri = (host: string, query = '') => `postgresql://synthetic:fake%40secret@${host}/test${query}`;

afterEach(() => vi.unstubAllEnvs());

describe('destino offline de mantenimiento', () => {
  it.each([legacy, clustered])('admite Neon directo %s sin exigir un sslmode en la configuración', (host) => {
    const raw = uri(host, '?application_name=offline');
    const target = parseDestination(raw);
    const effective = new URL(target.url);
    expect(target.kind).toBe('neon');
    expect(target.label).toBe(`${host}:5432/test/public`);
    expect(target.fingerprint).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(target.parsed.searchParams.has('sslmode')).toBe(false);
    expect(effective.searchParams.get('sslmode')).toBe('verify-full');
    expect(effective.searchParams.get('application_name')).toBe('offline');
    expect(effective.password).toBe('fake%40secret');
  });

  it.each(['', '?sslmode=require', '?sslmode=verify-full'])('impone TLS al driver instalado (%s)', (query) => {
    vi.stubEnv('PGSSLMODE', 'disable');
    vi.stubEnv('PGPORT', '15432');
    const resolve = createRequire(import.meta.url).resolve;
    const { Client } = createRequire(resolve('@prisma/orm-postgres/runtime'))('pg') as {
      Client: new (config: { connectionString: string }) => { ssl: unknown; host: string; port: number };
    };
    const client = new Client({ connectionString: parseDestination(uri(clustered, query)).url });
    // pg pasa este objeto a tls.connect: sin opciones para desactivar la validación de Node.
    expect(client.ssl).toEqual({});
    expect(client.host).toBe(clustered);
    expect(client.port).toBe(5432);
  });

  it.each([
    'ep-synthetic-pooler.us-east-2.aws.neon.tech', 'ep-synthetic-pooler.c-9.us-east-2.aws.neon.tech',
    'ep-synthetic.extra.us-east-2.aws.neon.tech', 'ep-synthetic.c-9.extra.us-east-2.aws.neon.tech',
    'ep-synthetic.us-east-2.other.neon.tech', `${clustered}.example.invalid`, 'example.invalid',
  ])('rechaza un host fuera del perímetro: %s', (host) => {
    expect(() => parseDestination(uri(host))).toThrow('Solo se admite loopback o Neon directo');
  });

  it.each([
    'sslmode=disable', 'sslmode=allow', 'sslmode=prefer', 'sslmode=no-verify', 'sslmode=verify-ca', 'sslmode=',
    'sslmode=require&sslmode=disable', 'sslmode=disable&sslmode=require', 'sslmode=require&%73slmode=disable',
    'ssl=0', 'uselibpqcompat=true', 'sslrootcert=fake', 'host=example.invalid', 'options=fake',
  ])('rechaza opciones débiles o incompatibles sin divulgar valores: %s', (query) => {
    const raw = uri(clustered, `?${query}`);
    expect(() => parseDestination(raw)).toThrow();
    try { parseDestination(raw); } catch (error) {
      expect(safeFailure(error)).not.toMatch(/postgresql:|synthetic|fake|secret/);
    }
  });

  it('rechaza Neon si Node desactiva la comprobación TLS y no cambia el loopback', () => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    expect(() => parseDestination(uri(clustered))).toThrow('Neon exige verificación');
    const local = uri('127.0.0.1', '?sslmode=disable');
    expect(parseDestination(local)).toMatchObject({ kind: 'local', url: local });
  });
});
