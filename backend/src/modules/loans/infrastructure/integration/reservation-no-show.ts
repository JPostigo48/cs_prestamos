import { ServiceUnavailableException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill/full';
import type { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service.js';
import type { CopyLoanSnapshot } from '../../../inventory/domain/entities/resource-configuration.js';
import { reservationNoShowPolicy } from '../../../rules/domain/reservation-no-show-policy.js';
import { PrismaTermsRepository } from '../../../rules/infrastructure/persistence/prisma/prisma-terms.repository.js';
import { PrismaViolationRepository } from '../../../rules/infrastructure/persistence/prisma/prisma-violation.repository.js';
import { SuspensionType } from '../../../rules/domain/entities/usage-rule.js';
import { instantToDate } from '../../../../shared/infrastructure/prisma/instant-to-date.js';
import { termsPolicyManifest } from '../../../rules/domain/public-terms-policy.js';

type Runtime = Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>;

/** Historia no acreditable. Resolver antes de cualquier escritura disciplinaria. */
export class ReservationNoShowHistoricalConflict extends ServiceUnavailableException {
  constructor(readonly diagnostic: string, message: string) { super(message); }
}

export async function hasAccreditedReservationNoShow(
  prisma: PrismaService,
  tx: Runtime,
  reservation: { id: string; usuarioId: string },
): Promise<boolean> {
  const [violation] = await tx.query(prisma.sql.public.incumplimientos
    .select('id', 'usuarioId').where((r, f) => f.eq(r.reservaId, reservation.id)).limit(1).build());
  if (!violation) return false;
  const [sanction] = await tx.query(prisma.sql.public.sanciones
    .select('id', 'usuarioId').where((r, f) => f.eq(r.incumplimientoId, violation.id)).limit(1).build());
  if (violation.usuarioId !== reservation.usuarioId || sanction?.usuarioId !== reservation.usuarioId)
    throw new ReservationNoShowHistoricalConflict('NO_SHOW_ANTECEDENT_INCOMPATIBLE',
      'El antecedente de la reserva requiere revisión.');
  // Incluye sanciones absueltas: nunca regenerarlas ni volver a descontar.
  return true;
}

/** Leer bajo el lock del titular; aplicar solo después de reclamar la transición. */
export async function prepareReservationNoShow(
  prisma: PrismaService,
  tx: Runtime,
  reservation: {
    id: string;
    usuarioId: string;
    createdAt: unknown;
    configurationSnapshot: unknown;
  },
  at: Date,
) {
  const snapshot = reservation.configurationSnapshot as CopyLoanSnapshot | null;
  const noShow = snapshot?.reservationNoShow;
  if (noShow && (typeof noShow.termsVersionId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(noShow.termsVersionId) ||
    typeof noShow.ruleVersionId !== 'string' || !noShow.ruleVersionId))
    throw new ReservationNoShowHistoricalConflict('NO_SHOW_REFERENCE_INVALID',
      'La referencia histórica de inasistencia es inválida.');
  let termsId = snapshot?.reservationNoShow?.termsVersionId;
  if (!termsId) {
    if (!reservation.createdAt)
      throw new ReservationNoShowHistoricalConflict('NO_SHOW_CREATION_MISSING',
        'No se pudo determinar la fecha de creación de la reserva.',
      );
    // Compatibilidad histórica cerrada: publicación a la fecha de creación,
    // nunca términos/reglas actuales ni recálculo del plazo persistido.
    const terms = await tx.query(
      prisma.sql.public.versiones_terminos
        .select('id', 'numero')
        .where((r, f) =>
          f.lte(r.createdAt, reservation.createdAt as Temporal.Instant),
        )
        .orderBy((r) => r.numero, { direction: 'desc' })
        .limit(1)
        .build(),
    );
    termsId = terms[0]?.id;
  }
  if (!termsId)
    throw new ReservationNoShowHistoricalConflict('NO_SHOW_PUBLICATION_MISSING',
      'No se pudo determinar la publicación de la reserva.',
    );
  const terms = await new PrismaTermsRepository(prisma)
    .forTransaction(tx)
    .readPublicVersion(termsId);
  if (!terms || terms.policiesStatus !== 'COMPLETE')
    throw new ReservationNoShowHistoricalConflict('NO_SHOW_POLICY_MISSING',
      'La política histórica de la reserva no está disponible.',
    );
  let policy;
  const legacy = termsPolicyManifest(terms)?.legacy === true ||
    terms.policies.filter((p) => p.kind === 'NO_SHOW').length === 1;
  try {
    const variants = terms.policies.filter((p) => p.kind === 'NO_SHOW');
    // Una publicación legacy solo acredita LEVE. No inferir escalones nuevos.
    let count = 1;
    if (!legacy) {
      const rollingDays = variants[0]?.criteria.noShow?.rollingDays;
      if (!rollingDays || !Number.isSafeInteger(rollingDays) || rollingDays <= 0 ||
        variants.some(p => p.criteria.noShow?.rollingDays !== rollingDays))
        throw new RangeError('Ventana de inasistencia incoherente.');
      const lower = new Date(at.getTime() - rollingDays * 86400000);
      const antecedents = await tx.query(prisma.sql.public.reservas
        .select('id', 'fechaLimiteRecogida')
        .where((r, f) => f.eq(r.usuarioId, reservation.usuarioId))
        .where((r, f) => f.eq(r.estado, 'VENCIDA'))
        .where((r, f) => f.gt(r.fechaLimiteRecogida, Temporal.Instant.from(lower.toISOString())))
        .where((r, f) => f.lte(r.fechaLimiteRecogida, Temporal.Instant.from(at.toISOString())))
        .build());
      for (const previous of antecedents) {
        if (previous.id === reservation.id ||
          (instantToDate(previous.fechaLimiteRecogida).getTime() === at.getTime() && previous.id >= reservation.id)) continue;
        const violations = await tx.query(prisma.sql.public.incumplimientos.select('id', 'usuarioId')
          .where((r, f) => f.eq(r.reservaId, previous.id)).limit(1).build());
        if (violations[0]?.usuarioId !== reservation.usuarioId)
          throw new ReservationNoShowHistoricalConflict('NO_SHOW_ANTECEDENT_UNDETERMINED',
            'La inasistencia anterior aún no tiene clasificación acreditada.');
        const sanction = await tx.query(prisma.sql.public.sanciones.select('estado', 'usuarioId')
          .where((r, f) => f.eq(r.incumplimientoId, violations[0]!.id)).limit(1).build());
        if (sanction[0]?.usuarioId !== reservation.usuarioId)
          throw new ReservationNoShowHistoricalConflict('NO_SHOW_ANTECEDENT_UNDETERMINED',
            'La inasistencia anterior aún no tiene sanción acreditada.');
        if (sanction[0].estado !== 'ABSUELTA') count++;
      }
    }
    policy = reservationNoShowPolicy(terms.policies, count);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new ReservationNoShowHistoricalConflict('NO_SHOW_RULE_INCOMPATIBLE',
      'La variante publicada de inasistencia no está disponible.',
    );
  }
  if (
    snapshot?.reservationNoShow &&
    (legacy ? policy.id : reservationNoShowPolicy(terms.policies).id) !== snapshot.reservationNoShow.ruleVersionId
  )
    throw new ReservationNoShowHistoricalConflict('NO_SHOW_RULE_MISMATCH',
      'La versión de inasistencia no coincide con la reserva.',
    );
  return async () => {
    await new PrismaViolationRepository(prisma).createReservationPenalty(
      tx,
      {
        userId: reservation.usuarioId,
        reservationId: reservation.id,
        ruleId: policy.ruleId,
        ruleVersionId: policy.id,
        occurredAt: at,
        configuredPenalty: policy.penaltyPoints!,
        trustEffect: 'DISCOUNT',
        suspensionType: SuspensionType.NONE,
        suspensionDays: policy.suspensionDays,
      },
      new Date(),
    );
  };
}
