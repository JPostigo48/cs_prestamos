import type { PublicPolicy } from './entities/public-terms.js';
import { SuspensionType } from './entities/usage-rule.js';

/** Variantes publicadas; el snapshot legacy con solo LEVE conserva su semántica. */
export function reservationNoShowPolicy(
  policies: readonly PublicPolicy[],
  count = 1,
): PublicPolicy {
  const matches = policies.filter(
    (p) =>
      p.kind === 'NO_SHOW' &&
      p.key === `R-RES:${p.severity}` &&
      p.severity === (p.criteria.noShow?.inclusiveMin === 1 ? 'LEVE' :
        p.criteria.noShow?.inclusiveMin === 2 ? 'MODERADA' : 'GRAVE') &&
      p.category === null &&
      p.categoryId === null &&
      p.criteria.noShow &&
      count >= p.criteria.noShow.inclusiveMin &&
      (p.criteria.noShow.inclusiveMax === null || count <= p.criteria.noShow.inclusiveMax),
  );
  const policy = matches[0];
  if (
    matches.length !== 1 ||
    !policy ||
    !policy.criteria.noShow ||
    policy.trustEffect !== 'DISCOUNT' ||
    !Number.isFinite(policy.penaltyPoints) ||
    policy.penaltyPoints! <= 0 ||
    policy.penaltyPoints! > 100 ||
    policy.suspensionType !== SuspensionType.NONE ||
    (policy.suspensionDays !== null && policy.suspensionDays !== 0)
  ) {
    throw new RangeError(
      'No existe una política publicada LEVE de inasistencia válida.',
    );
  }
  return policy;
}
