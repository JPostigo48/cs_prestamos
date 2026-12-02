import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OFFICIAL_POLICIES, LEGACY_OFFICIAL_POLICIES, describeOfficialPolicy, readOfficialPolicyEffect } from '../src/modules/rules/domain/official-policy.catalog.js';
import { termsPolicyManifest, projectPublicPolicy } from '../src/modules/rules/domain/public-terms-policy.js';
import { reservationNoShowPolicy } from '../src/modules/rules/domain/reservation-no-show-policy.js';

const projected = OFFICIAL_POLICIES.map((policy) => projectPublicPolicy({
  id: policy.versionId, reglaId: policy.ruleId, numero: policy.version,
  titulo: policy.title, descripcion: describeOfficialPolicy(policy, null),
  penalizacionPorcentual: policy.penalty, consecuencia: policy.consequence,
  tipoSuspension: policy.suspensionType, diasSuspension: policy.suspensionDays,
}, false)).filter((policy) => policy !== null);

test('35 identidades únicas; fallback histórico fijo de 29', () => {
  assert.equal(OFFICIAL_POLICIES.length, 35);
  assert.equal(LEGACY_OFFICIAL_POLICIES.length, 29);
  assert.equal(new Set(OFFICIAL_POLICIES.map((p) => p.versionId)).size, 35);
  assert.deepEqual(termsPolicyManifest({ id: 'legacy', number: 1, title: 'Términos y condiciones — línea base 2026-10-19', content: '' })?.ids,
    LEGACY_OFFICIAL_POLICIES.map((p) => p.versionId));
  assert.equal(projected.length, 35);
});

test('directas diferenciadas, cero indefinido y exclusión de configuraciones', () => {
  const direct = OFFICIAL_POLICIES.filter(p => p.kind === 'DIRECT');
  assert.deepEqual(direct.map(p => [p.key, p.penalty, p.suspensionDays]), [
    ['R-SUP', 50, 90], ['R-FAL', 0, null], ['R-CUE', 30, 30],
    ['R-CES', 20, 15], ['R-LUC', 30, 30], ['R-USO', 30, 30],
  ]);
  assert.equal(direct[1]?.trustEffect, 'SET_ZERO');
  for (const policy of direct) assert.equal(readOfficialPolicyEffect(describeOfficialPolicy(policy, null))?.kind, 'DIRECT');
  assert.equal(projected.filter(p => p.kind === 'DIRECT').length, 6);
});

test('gracia inclusiva y escalones de inasistencia publicados', () => {
  for (const [count, points] of [[1, 2], [2, 3], [3, 5], [9, 5]])
    assert.equal(reservationNoShowPolicy(projected, count).penaltyPoints, points);
  assert.equal(reservationNoShowPolicy(projected.filter(p => p.kind === 'NO_SHOW' && p.severity === 'LEVE')).penaltyPoints, 2);
});
