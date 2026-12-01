import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { runReservationBenchmark, summarizeReservationSamples, validateReservationRun } from './reservation-runner.mjs';

const target = 'postgresql://synthetic:synthetic@private.synthetic.neon.tech/bench?sslmode=require';
const env = { DATABASE_URL: target, JWT_SECRET: 'synthetic',
  BENCHMARK_JWT_ESTUDIANTE: 'synthetic', BENCHMARK_JWT_DOCENTE: 'synthetic' };
const fixture = { caseId: 'case_student', profile: 'ESTUDIANTE', holderId: 'holder_01',
  accountId: 'account_01', resourceId: 'resource_01', copyId: 'copy_0001',
  acceptedTermsId: 'terms_001', requestedAt: '2030-01-01T12:00:00.000Z', expectedStatus: 201 };
const config = { optIn: 'dedicated-neon-reservation-v025', build: 'baseline',
  buildId: '575096030a19ff12411059bacf7c6dae7732a207', branchId: 'branch_01',
  databaseId: 'database_01', databaseName: 'bench', allowedHost: 'private.synthetic.neon.tech',
  dedicated: true, noThirdPartyRows: true,
  cleanupAuthorized: true, runId: 'run_00001',
  destinationSha256: createHash('sha256').update(target).digest('hex'),
  fixtures: { cases: [fixture] }, warmups: 1, samples: 2 };

test('preflight rechaza destinos y fixtures antes de tocar hooks', async () => {
  assert.equal(validateReservationRun(config, env).cases.length, 1);
  for (const change of [
    { destinationSha256: '0'.repeat(64) }, { cleanupAuthorized: false },
    { fixtures: { cases: [{ ...fixture, copyId: '' }] } },
    { build: 'unknown' }, { samples: 31 }, { allowedHost: 'other.neon.tech' },
  ]) {
    assert.throws(() => validateReservationRun({ ...config, ...change }, env), /BENCHMARK_GUARD_REJECTED/);
  }
  assert.throws(() => validateReservationRun(config, { ...env, DATABASE_URL: 'postgresql://u:p@localhost/db' }),
    /BENCHMARK_GUARD_REJECTED/);
  let called = false;
  await assert.rejects(runReservationBenchmark(config, { startLoopback: () => { called = true; } }, env),
    /BENCHMARK_GUARD_REJECTED/);
  assert.equal(called, false);
});

test('POST de loopback, cuerpo completo y conteos seriales; fallo corta y redacta', async () => {
  let requests = 0;
  let closed = false;
  let before = 0;
  const hooks = {
    attestDestination: async () => true, validateFixtures: async () => true,
    verifyIdle: async () => true, durableRunBoundary: async () => true,
    verifyBefore: async () => { before++; return true; },
    verifyAfter: async () => true, disposeByRunIds: async () => true,
    startLoopback: async meter => {
      const query = meter.wrapPgQuery(function () { return Promise.resolve(); });
      const server = createServer(async (req, res) => {
        requests++;
        assert.equal(req.method, 'POST');
        assert.equal(req.url, '/loans/reservations');
        assert.equal(req.headers.authorization, 'Bearer synthetic');
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()), {
          copyId: fixture.copyId, requestedAt: fixture.requestedAt,
        });
        await query('BEGIN');
        res.statusCode = 201;
        res.end('synthetic-only');
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      return { hostname: '127.0.0.1', port: server.address().port,
        close: async () => { await new Promise(resolve => server.close(resolve)); closed = true; } };
    },
  };
  const result = await runReservationBenchmark(config, hooks, env);
  assert.equal(requests, 3);
  assert.equal(before, 3);
  assert.equal(closed, true);
  assert.equal(result[0].n, 2);
  assert.equal(result[0].status, 201);
  assert.deepEqual(result[0].commandDistributions.begin, { 1: 2 });
  assert.ok(result[0].httpP95Ms >= result[0].httpMedianMs);
  await assert.rejects(runReservationBenchmark(config, {
    ...hooks, attestDestination: async () => { throw new Error('private connection details'); },
  }, env), { message: 'BENCHMARK_STOPPED_REQUIRES_MANUAL_DISPOSAL' });
  assert.equal(requests, 3);
});

test('distribuciones no confunden control transaccional con operaciones de negocio', () => {
  const base = { status: 201, httpMs: 10, driverCalls: 2, begin: 1, commit: 1,
    rollback: 0, rollbackTo: 0, savepoint: 0, releaseSavepoint: 0,
    setTransaction: 0, lock: 0, otherSql: 0, unclassified: 0 };
  assert.deepEqual(summarizeReservationSamples([base, { ...base, httpMs: 20, begin: 0, driverCalls: 1 }]).commandDistributions.begin,
    { 0: 1, 1: 1 });
});
