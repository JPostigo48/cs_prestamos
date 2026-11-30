import { effectiveSanctionStatus } from '../../rules/domain/entities/sanction-schedule.js';
import { SuspensionType } from '../../rules/domain/entities/usage-rule.js';
import type { Sanction } from './entities/user.js';

export const EligibilitySuspensionType = {
  NONE: 'NINGUNA',
  TEMPORARY: 'TEMPORAL',
  INDEFINITE: 'INDEFINIDA',
  UNCONFIRMED: 'NO_CONFIRMADA',
} as const;
export type EligibilitySuspensionType =
  (typeof EligibilitySuspensionType)[keyof typeof EligibilitySuspensionType];

export type EligibilitySuspension = {
  type: EligibilitySuspensionType;
  endsAt: Date | null;
  sanctions: {
    id: string;
    status: 'ACTIVA' | 'PROGRAMADA';
    suspensionType: SuspensionType | null;
  }[];
};

/** Proyecta sólo la componente conexa que contiene el instante consultado; [inicio, fin). */
export function projectEligibilitySuspension(
  sanctions: readonly Sanction[],
  historicalTypes: ReadonlyMap<string, SuspensionType | null>,
  at: Date,
): EligibilitySuspension {
  const pending = sanctions
    .map((sanction) => ({
      sanction,
      status: effectiveSanctionStatus(sanction, at),
      type: historicalTypes.get(sanction.ruleVersionId ?? '') ?? null,
    }))
    .filter(
      ({ status, sanction }) =>
        (status === 'ACTIVA' || status === 'PROGRAMADA') &&
        (sanction.endsAt === null || sanction.endsAt > at),
    )
    .sort(
      (a, b) =>
        a.sanction.startsAt.getTime() - b.sanction.startsAt.getTime() ||
        a.sanction.id.localeCompare(b.sanction.id),
    );

  if (!pending.some(({ status }) => status === 'ACTIVA'))
    return {
      type: EligibilitySuspensionType.NONE,
      endsAt: null,
      sanctions: [],
    };

  let end = at.getTime();
  let indefinite = false;
  let unconfirmed = false;
  const contributing: EligibilitySuspension['sanctions'] = [];
  for (const { sanction, status, type } of pending) {
    if (sanction.startsAt.getTime() > end) break;
    // Una fila futura que comienza exactamente al fin anterior continúa la restricción.
    const confirmed =
      (type === SuspensionType.TEMPORARY &&
        sanction.endsAt !== null &&
        sanction.endsAt > sanction.startsAt) ||
      (type === SuspensionType.INDEFINITE && sanction.endsAt === null);
    if (!confirmed) unconfirmed = true;
    if (type === SuspensionType.INDEFINITE && sanction.endsAt === null)
      indefinite = true;
    if (sanction.endsAt !== null)
      end = Math.max(end, sanction.endsAt.getTime());
    contributing.push({
      id: sanction.id,
      status: status as 'ACTIVA' | 'PROGRAMADA',
      suspensionType: confirmed ? type : null,
    });
  }
  return {
    type: unconfirmed
      ? EligibilitySuspensionType.UNCONFIRMED
      : indefinite
        ? EligibilitySuspensionType.INDEFINITE
        : EligibilitySuspensionType.TEMPORARY,
    endsAt: !unconfirmed && !indefinite ? new Date(end) : null,
    sanctions: contributing,
  };
}
