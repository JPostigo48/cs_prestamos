import { createHash } from 'node:crypto';
import { createReservationMeter } from './reservation-meter.mjs';

const fail = () => { throw new Error('BENCHMARK_GUARD_REJECTED'); };
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value);
const profiles = new Set(['ESTUDIANTE', 'DOCENTE']);

/** Pure preflight. No import of product modules, socket creation or file reads. */
export function validateReservationRun(config, env = process.env) {
  if (!config || config.optIn !== 'dedicated-neon-reservation-v025' ||
      !['baseline', 'candidate'].includes(config.build) ||
      !/^[a-f0-9]{40}$/.test(config.buildId ?? '') ||
      (config.build === 'baseline' && config.buildId !== '575096030a19ff12411059bacf7c6dae7732a207') ||
      (config.build === 'candidate' && config.buildId === '575096030a19ff12411059bacf7c6dae7732a207') ||
      !id(config.branchId) || !id(config.databaseId) ||
      !/^[a-zA-Z0-9_-]{1,63}$/.test(config.databaseName ?? '') ||
      !config.allowedHost ||
      config.dedicated !== true || config.noThirdPartyRows !== true ||
      config.cleanupAuthorized !== true || !id(config.runId) ||
      !env.DATABASE_URL || !env.JWT_SECRET ||
      !env.BENCHMARK_JWT_ESTUDIANTE || !env.BENCHMARK_JWT_DOCENTE ||
      !config.destinationSha256 ||
      !/^[a-f0-9]{64}$/.test(config.destinationSha256) ||
      !config.fixtures || !Array.isArray(config.fixtures.cases) ||
      config.fixtures.cases.length === 0) fail();
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { fail(); }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') fail();
  let databaseName;
  try { databaseName = decodeURIComponent(url.pathname.slice(1)); } catch { fail(); }
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.neon\.tech$/.test(url.hostname) ||
      url.hostname !== config.allowedHost ||
      databaseName !== config.databaseName ||
      !url.username || !url.password ||
      !['require', 'verify-full'].includes(url.searchParams.get('sslmode'))) fail();
  // Digest the complete injected target, including credentials, to avoid logging it.
  // An operator must supply the digest out-of-band; this is an equality guard, not proof of isolation.
  if (createHash('sha256').update(env.DATABASE_URL).digest('hex') !== config.destinationSha256) fail();
  const seen = new Set();
  for (const entry of config.fixtures.cases) {
    if (!id(entry.caseId) || seen.has(entry.caseId) || !profiles.has(entry.profile) ||
        !id(entry.holderId) || !id(entry.accountId) || !id(entry.resourceId) ||
        !id(entry.copyId) || !id(entry.acceptedTermsId) ||
        !Number.isInteger(entry.expectedStatus) || entry.expectedStatus !== 201 ||
        !entry.requestedAt || Number.isNaN(Date.parse(entry.requestedAt))) fail();
    seen.add(entry.caseId);
  }
  if (!Number.isInteger(config.warmups) || config.warmups < 0 ||
      !Number.isInteger(config.samples) || config.samples < 1 || config.samples > 30) fail();
  return { url, cases: config.fixtures.cases };
}

const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1];
const counterKeys = ['driverCalls', 'begin', 'commit', 'rollback', 'rollbackTo', 'savepoint',
  'releaseSavepoint', 'setTransaction', 'lock', 'otherSql', 'unclassified'];

export function summarizeReservationSamples(samples) {
  if (!samples.length) fail();
  const histogram = Object.fromEntries(counterKeys.map(key => [key, {}]));
  for (const sample of samples) {
    if (sample.status !== samples[0].status ||
        sample.driverCalls !== counterKeys.slice(1).reduce((sum, key) => sum + sample[key], 0)) fail();
    for (const key of counterKeys) {
      const count = sample[key];
      if (!Number.isSafeInteger(count) || count < 0) fail();
      histogram[key][count] = (histogram[key][count] ?? 0) + 1;
    }
  }
  const timings = samples.map(s => s.httpMs);
  if (timings.some(t => !Number.isFinite(t) || t < 0)) fail();
  return { n: samples.length, status: samples[0].status, httpMedianMs: percentile(timings, 0.5),
    httpP95Ms: percentile(timings, 0.95), commandDistributions: histogram };
}

/** Hooks are deliberately not implemented here: a missing durable ledger or attestation MUST block I/O. */
export async function runReservationBenchmark(config, hooks, env = process.env) {
  const { cases } = validateReservationRun(config, env);
  const required = ['attestDestination', 'validateFixtures', 'verifyIdle', 'startLoopback',
    'verifyBefore', 'durableRunBoundary', 'verifyAfter', 'disposeByRunIds'];
  if (!hooks || required.some(key => typeof hooks[key] !== 'function')) fail();
  // No product import, server, pool or fetch before all external proofs complete.
  const meter = createReservationMeter();
  let server;
  try {
    if (await hooks.attestDestination(config) !== true ||
        await hooks.validateFixtures(cases) !== true ||
        await hooks.verifyIdle() !== true ||
        await hooks.durableRunBoundary(config.runId) !== true) fail();
    server = await hooks.startLoopback(meter);
    if (!server || server.hostname !== '127.0.0.1' ||
        !Number.isInteger(server.port) || server.port < 1 || server.port > 65535 ||
        typeof server.close !== 'function') fail();
    const result = [];
    for (const entry of cases) {
      const samples = [];
      for (let index = 0; index < config.warmups + config.samples; index++) {
        if (await hooks.verifyIdle() !== true || await hooks.verifyBefore(entry) !== true) fail();
        const target = `http://127.0.0.1:${server.port}/loans/reservations`;
        const sample = await meter.measureHttp(() => fetch(target, {
          method: 'POST', redirect: 'manual', headers: {
            authorization: `Bearer ${env[`BENCHMARK_JWT_${entry.profile}`]}`,
            'content-type': 'application/json',
          }, body: JSON.stringify({ copyId: entry.copyId, requestedAt: entry.requestedAt }),
          signal: AbortSignal.timeout(30_000),
        }));
        if (sample.status !== entry.expectedStatus ||
            await hooks.verifyAfter(entry, config.runId) !== true ||
            await hooks.disposeByRunIds(entry, config.runId) !== true) fail();
        if (index >= config.warmups) samples.push(sample);
      }
      result.push({ build: config.build, buildId: config.buildId, caseId: entry.caseId,
        profile: entry.profile, temperature: 'warm', ...summarizeReservationSamples(samples) });
    }
    return result;
  } catch {
    // No partial metrics after an uncertain write or failed disposal.
    throw new Error('BENCHMARK_STOPPED_REQUIRES_MANUAL_DISPOSAL');
  } finally {
    if (typeof server?.close === 'function') {
      try { await server.close(); } catch { /* El fallo ya exige revisión manual. */ }
    }
  }
}
