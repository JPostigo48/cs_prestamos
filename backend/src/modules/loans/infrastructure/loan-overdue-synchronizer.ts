import { lockLoanAdministration, LoanScopeChangedError } from '../../../shared/infrastructure/prisma/lock-granular-loan-scope.js';
import { lockPublishedLoanPolicy } from '../../../shared/infrastructure/prisma/lock-loan-inventory.js';
import { lockCirculationScope } from './integration/loan-operation-scope.js';
import { assertLoanSchema, scopedLoanTransaction, SANCTION_OPERATION_SCHEMA } from './loan-schema.js';
import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Temporal } from 'temporal-polyfill/full';
import { param } from '@prisma/orm-postgres/relational-core/expression';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service.js';
import { LoanEpisodeEngine } from '../../rules/infrastructure/persistence/prisma/loan-episode.engine.js';
import type { RulesTransaction } from '../../rules/infrastructure/persistence/prisma/historical-loan-policy.reader.js';
import { hasEffectiveUserRestriction } from '../../rules/infrastructure/persistence/prisma/effective-user-restriction.js';
import { PrismaSanctionRepository } from '../../rules/infrastructure/persistence/prisma/prisma-sanction.repository.js';
import { HistoricalLoanConflict, HistoricalLoanPolicyReader } from '../../rules/infrastructure/persistence/prisma/historical-loan-policy.reader.js';
import { PrismaTermsRepository } from '../../rules/infrastructure/persistence/prisma/prisma-terms.repository.js';
import {
  crossedLateness,
  severityRank,
} from '../../rules/domain/loan-policy.js';
import { instantToDate } from '../../../shared/infrastructure/prisma/instant-to-date.js';
import type { HistoricalLoanPolicy } from '../../rules/domain/loan-policy.js';

const instant = (at: Date) => Temporal.Instant.from(at.toISOString());
// Presupuesto de unidades con trabajo pendiente, no cupo de préstamos activos.
// Lo aplicado se confirma antes de denegar; el siguiente intento omite saldados.
const USER_WORK_LIMIT = 100;
const USER_PAGE_SIZE = 25;

export interface OverdueWorkCandidate {
  loanId: string;
  userId: string;
  /** Primer umbral aún no saldado; null significa sin trabajo futuro conocido. */
  nextAt: Date | null;
  /** No significa saldado: el scheduler aísla y diagnostica exclusivamente este ID. */
  problem?: HistoricalLoanConflict;
}

type EpisodeState = { termsVersionId: string | null; categoriaId: string | null } | null | undefined;
type AppliedStep = { versionReglaId: string; severidad: string; efecto: string };
/** Único predicado de planificación y comprobación transaccional de mora. */
export function nextPendingLateness(
  policy: HistoricalLoanPolicy,
  dueAt: Date,
  lossAt: Date | null,
  episode: EpisodeState,
  adjustments: readonly AppliedStep[],
  sanctionState: string | null,
): Date | null {
  if (episode && (episode.termsVersionId !== policy.termsVersionId || episode.categoriaId !== policy.categoryId))
    return policy.lateness.map((step) => new Date(dueAt.getTime() + step.criteria.delayHours!.exclusiveMin * 3_600_000 + 1))
      .find((date) => !lossAt || date <= lossAt) ?? null;
  if (sanctionState === 'ABSUELTA' || adjustments.some((a) => a.efecto === 'SET_ZERO')) return null;
  return policy.lateness.map((step) => ({
    step,
    date: new Date(dueAt.getTime() + step.criteria.delayHours!.exclusiveMin * 3_600_000 + 1),
  })).find(({ step, date }) => (!lossAt || date <= lossAt) &&
    (!episode || episode.termsVersionId !== policy.termsVersionId || episode.categoriaId !== policy.categoryId ||
      !sanctionState || !adjustments.length || !adjustments.some((a) =>
        a.versionReglaId === step.id && a.severidad === (step.severity ?? 'UNICA') ||
        severityRank(a.severidad) >= 0 && severityRank(a.severidad) > severityRank(step.severity))))?.date ?? null;
}

@Injectable()
export class LoanOverdueSynchronizer {
  constructor(private readonly prisma: PrismaService) {}

  async assertAvailable(): Promise<void> {
    await assertLoanSchema(this.prisma, SANCTION_OPERATION_SCHEMA, 'loans.synchronizeOverdue');
  }

  async candidates(
    at: Date,
    limit: number,
    after: string | null = null,
    userId?: string,
  ) {
    return this.prisma.client
      .runtime()
      .query(this.due(at, limit, after, userId).build());
  }

  /** Snapshot de una página de préstamos ACTIVOS, incluidos los aún no vencidos.
   * Cursor exclusivo por id; no reservar el resultado ni usarlo como autorización.
   * Revalidar siempre en executeLoan. Las lecturas son por lote, no por préstamo. */
  async workSnapshot(at: Date, limit: number, after: string | null = null): Promise<OverdueWorkCandidate[]> {
    return this.readWork(at, limit, after);
  }

  /** Relectura focal después de un commit: no recorrer páginas para buscar un ID. */
  async workForLoan(loanId: string): Promise<OverdueWorkCandidate | null> {
    return (await this.readWork(new Date(), 1, null, loanId))[0] ?? null;
  }

  /** Tras modificar calendario/absolución, recalcular solo préstamos de ese titular. */
  async workForUser(userId: string, limit: number, after: string | null = null): Promise<OverdueWorkCandidate[]> {
    return this.readWork(new Date(), limit, after, undefined, userId);
  }

  private async readWork(at: Date, limit: number, after: string | null, loanId?: string, userId?: string): Promise<OverdueWorkCandidate[]> {
    if (!Number.isFinite(at.getTime()) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new RangeError('Fecha o tamaño de página inválido (1..100).');
    await this.assertAvailable();
    const sql = this.prisma.sql.public;
    let query = sql.prestamos.select('id', 'usuarioId', 'estado', 'fechaFin', 'configurationSnapshot', 'reservaId')
      .where((r, f) => f.eq(r.estado, 'ACTIVO'));
    if (loanId) query = query.where((r, f) => f.eq(r.id, loanId));
    if (userId) query = query.where((r, f) => f.eq(r.usuarioId, userId));
    if (after) query = query.where((r, f) => f.gt(r.id, after));
    const loans = await this.prisma.client.runtime().query(query.orderBy((r) => r.id, { direction: 'asc' }).limit(limit).build());
    if (!loans.length) return [];
    const ids = loans.map((loan) => loan.id);
    const violations = await this.prisma.client.runtime().query(sql.incumplimientos
      .select('id', 'prestamoId', 'origen', 'fecha', 'termsVersionId', 'categoriaId')
      .where((r, f) => f.in(r.prestamoId, ids)).build());
    const episodes = violations.filter((v) => v.origen === 'MORA');
    const episodeIds = episodes.map((e) => e.id);
    const adjustments = episodeIds.length ? await this.prisma.client.runtime().query(sql.ajustes_incumplimiento
      .select('incumplimientoId', 'versionReglaId', 'severidad', 'efecto')
      .where((r, f) => f.in(r.incumplimientoId, episodeIds)).build()) : [];
    const sanctions = episodeIds.length ? await this.prisma.client.runtime().query(sql.sanciones
      .select('incumplimientoId', 'estado', 'fechaInicio', 'fechaFin')
      .where((r, f) => f.in(r.incumplimientoId, episodeIds)).build()) : [];
    // Este snapshot de planificación no retiene políticas entre páginas o transacciones.
    const policies = await new HistoricalLoanPolicyReader(this.prisma).readMany(this.prisma.client.runtime(),
      loans.map((loan) => ({ snapshot: loan.configurationSnapshot, reservationId: loan.reservaId })));
    return loans.map((loan, index) => {
      const policy = policies[index]!;
      const incompatible = (problem: HistoricalLoanConflict): OverdueWorkCandidate =>
        ({ loanId: loan.id, userId: loan.usuarioId, nextAt: null, problem });
      if (policy instanceof HistoricalLoanConflict) return incompatible(policy);
      const loss = violations.find((v) => v.prestamoId === loan.id && v.origen === 'PERDIDA');
      const episode = episodes.find((e) => e.prestamoId === loan.id);
      const sanction = episode && sanctions.find((s) => s.incumplimientoId === episode.id);
      const applied = episode ? adjustments.filter((a) => a.incumplimientoId === episode.id) : [];
      if (episode && (episode.termsVersionId !== policy.termsVersionId || episode.categoriaId !== policy.categoryId))
        return incompatible(new HistoricalLoanConflict('HISTORICAL_EPISODE_MISMATCH', 'El episodio ya pertenece a otro contexto histórico.'));
      if (episode && (!sanction || (sanction.estado !== 'ABSUELTA' && !applied.length)))
        return incompatible(new HistoricalLoanConflict('HISTORICAL_EPISODE_INCOMPLETE', 'El episodio no tiene sanción o ajustes acreditados.'));
      const nextAt = nextPendingLateness(policy, instantToDate(loan.fechaFin),
        loss ? instantToDate(loss.fecha) : null, episode, applied, sanction?.estado ?? null);
      return { loanId: loan.id, userId: loan.usuarioId, nextAt };
    });
  }

  /** Solo reservas aún confirmadas de titulares con préstamo activo pasado. No lee snapshots. */
  async restrictionPage(kind: 'policy' | 'rule' | 'resource', id: string, limit: number, after: string | null) {
    await this.assertAvailable();
    const runtime = this.prisma.client.runtime();
    let categoryId: string | null = null;
    if (kind === 'rule') {
      const terms = await new PrismaTermsRepository(this.prisma).forTransaction(runtime).readPublicVersion();
      const policy = terms?.policies.find((item) => item.id === id);
      if (!policy) return [];
      categoryId = policy.categoryId;
    }
    const text = (value: string | null) => param(value, { codecId: 'pg/text@1' });
    return runtime.query(this.prisma.client.raw.sql`
      SELECT r.id::text AS id
      FROM public.reservas r
      JOIN public.ejemplares e ON e.id = r."ejemplarId"
      JOIN public.recursos c ON c.id = e."recursoId"
      WHERE r.estado = 'CONFIRMADA' AND r."fechaRecogida" IS NULL
        AND (${text(after)}::uuid IS NULL OR r.id > ${text(after)}::uuid)
        AND (${text(kind === 'resource' ? id : null)}::uuid IS NULL OR c.id = ${text(kind === 'resource' ? id : null)}::uuid)
        AND (${text(categoryId)}::uuid IS NULL OR c."categoriaId" = ${text(categoryId)}::uuid)
        AND EXISTS (SELECT 1 FROM public.prestamos p WHERE p."usuarioId" = r."usuarioId"
          AND p.estado = 'ACTIVO' AND p."fechaFin" < now())
      ORDER BY r.id LIMIT ${limit}
    `.returnsRow({ id: 'pg/text@1' }).build());
  }

  /** Una publicación solo puede cambiar el histórico sin referencia acreditada que la elija. */
  async confirmationPage(publicationId: string, limit: number, after: string | null) {
    await this.assertAvailable();
    const text = (value: string | null) => param(value, { codecId: 'pg/text@1' });
    return this.prisma.client.runtime().query(this.prisma.client.raw.sql`
      SELECT p.id::text AS id
      FROM public.versiones_terminos v
      JOIN public.reservas r ON r."createdAt" >= v."createdAt"
      JOIN public.prestamos p ON p."reservaId" = r.id
      WHERE v.id = ${text(publicationId)}::uuid AND p.estado = 'ACTIVO'
        AND (${text(after)}::uuid IS NULL OR p.id > ${text(after)}::uuid)
        AND NOT COALESCE(p."configurationSnapshot" ?| ARRAY['loanPolicy', 'reservationNoShow'], false)
        AND NOT COALESCE(r."configurationSnapshot" ?| ARRAY['loanPolicy', 'reservationNoShow'], false)
        AND NOT EXISTS (SELECT 1 FROM public.versiones_terminos other
          WHERE other."createdAt" <= r."createdAt"
            AND (other.numero > v.numero OR (other.numero = v.numero AND other.id < v.id)))
      ORDER BY p.id LIMIT ${limit}
    `.returnsRow({ id: 'pg/text@1' }).build());
  }

  async reconcileScopedRestriction(reservationId: string): Promise<void> {
    await this.assertAvailable();
    await scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'loans.synchronizeOverdue', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      await lockPublishedLoanPolicy(this.prisma, tx);
      const reservation = (await tx.query(this.prisma.sql.public.reservas.select('usuarioId')
        .where((r, f) => f.eq(r.id, reservationId)).where((r, f) => f.eq(r.estado, 'CONFIRMADA'))
        .limit(1).build()))[0];
      if (!reservation) return;
      await this.lockUser(tx, reservation.usuarioId);
      await lockCirculationScope(this.prisma, tx, reservation.usuarioId);
      const now = new Date();
      if (!(await tx.query(this.due(now, 1, null, reservation.usuarioId).build())).length) return;
      await new PrismaSanctionRepository(this.prisma).cancelReservations(tx, reservation.usuarioId,
        'Restricción efectiva al reevaluar política vigente', now, reservationId);
    });
  }

  /** Ejecuta por ID con locks y reloj propios; misma ruta del barrido y solicitudes.
   * Sin trabajo devuelve SETTLED; el resultado de planificación NO es autorización. */
  async executeLoan(loanId: string): Promise<'APPLIED' | 'SETTLED'> {
    await this.assertAvailable();
    return scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'loans.synchronizeOverdue', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      await lockPublishedLoanPolicy(this.prisma, tx);
      const rows = await tx.query(this.prisma.sql.public.prestamos.select('usuarioId')
        .where((r, f) => f.eq(r.id, loanId)).limit(1).build());
      if (!rows[0]) throw new ConflictException('Préstamo no encontrado.');
      const userId = rows[0].usuarioId;
      await this.lockUser(tx, userId);
      await lockCirculationScope(this.prisma, tx, userId);
      const current = (await tx.query(this.prisma.sql.public.prestamos.select('usuarioId')
        .where((r, f) => f.eq(r.id, loanId)).limit(1).build()))[0];
      if (!current || current.usuarioId !== userId) throw new LoanScopeChangedError();
      const result = await this.synchronizePending(tx, userId, loanId, 0);
      await this.cancelRestricted(tx, userId, new Date());
      return result === 'APPLIED' ? 'APPLIED' : 'SETTLED';
    });
  }

  /** Inicio futuro más cercano para reconciliar reservas aun sin nuevos ajustes. */
  async nextRestrictionStart(userId: string, after: Date): Promise<Date | null> {
    if (!Number.isFinite(after.getTime())) throw new RangeError('Fecha inválida.');
    await this.assertAvailable();
    const rows = await this.prisma.client.runtime().query(this.prisma.sql.public.sanciones
      .select('estado', 'fechaInicio', 'fechaFin')
      .where((r, f) => f.eq(r.usuarioId, userId)).build());
    return rows.filter((r) => r.estado !== 'ABSUELTA' && r.estado !== 'FINALIZADA' &&
      instantToDate(r.fechaInicio) > after && (!r.fechaFin || instantToDate(r.fechaFin) > instantToDate(r.fechaInicio)))
      .map((r) => instantToDate(r.fechaInicio)).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  }

  /** Revalida bajo locks en una transacción nueva; no persiste activaciones. */
  async reconcileRestriction(userId: string, expectedAt: Date): Promise<boolean> {
    if (!Number.isFinite(expectedAt.getTime())) throw new RangeError('Fecha inválida.');
    await this.assertAvailable();
    return scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'loans.synchronizeOverdue', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      await lockPublishedLoanPolicy(this.prisma, tx);
      await this.lockUser(tx, userId);
      await lockCirculationScope(this.prisma, tx, userId);
      const now = new Date();
      if (now < expectedAt) return false;
      return Boolean(await this.cancelRestricted(tx, userId, now));
    });
  }

  private due(at: Date, limit: number, after: string | null, userId?: string) {
    let query = this.prisma.sql.public.prestamos
      .select('id', 'usuarioId')
      .where((r, f) => f.eq(r.estado, 'ACTIVO'))
      .where((r, f) => f.lt(r.fechaFin, instant(at)));
    if (after) query = query.where((r, f) => f.gt(r.id, after));
    if (userId) query = query.where((r, f) => f.eq(r.usuarioId, userId));
    return query.orderBy((r) => r.id, { direction: 'asc' }).limit(limit);
  }

  async lockUser(tx: RulesTransaction, userId: string): Promise<void> {
    await assertLoanSchema(this.prisma, SANCTION_OPERATION_SCHEMA, 'loans.synchronizeOverdue', tx);
    await lockLoanAdministration(this.prisma, tx, 'shared');
    const rows = await tx.query(
      this.prisma.sql.public.usuarios
        .update({ id: userId })
        .where((r, f) => f.eq(r.id, userId))
        .returning('id')
        .build(),
    );
    if (!rows[0]) throw new ConflictException('Usuario no encontrado.');
  }

  private async synchronizeLockedLoan(
    tx: RulesTransaction,
    userId: string,
    loanId: string,
    skipReservationCancellation = false,
  ) {
    // Capturar el reloj DESPUÉS de ambos bloqueos. El motor repite el mismo orden.
    await tx.query(
      this.prisma.sql.public.prestamos
        .update({ id: loanId })
        .where((r, f) => f.eq(r.id, loanId))
        .where((r, f) => f.eq(r.usuarioId, userId))
        .returning('id')
        .build(),
    );
    await new LoanEpisodeEngine(this.prisma).synchronize(
      tx,
      {
        userId,
        loanId,
        source: 'AUTOMATION',
        actor: { process: 'loan-overdue-synchronizer' },
        skipReservationCancellation,
      },
      new Date(),
    );
  }

  async synchronizeLoan(userId: string, loanId: string): Promise<void> {
    await scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'loans.synchronizeOverdue', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      await lockPublishedLoanPolicy(this.prisma, tx);
      await this.lockUser(tx, userId);
      await lockCirculationScope(this.prisma, tx, userId);
      await this.synchronizeLockedLoan(tx, userId, loanId);
    });
  }

  /** Fase confirmada independiente: una transacción por préstamo. */
  async synchronizeUser(userId: string): Promise<void> {
    await this.assertAvailable();
    const at = new Date();
    let after: string | null = null;
    let work = 0;
    let pending = false;
    let hasMore: boolean;
    do {
      const rows = await this.candidates(at, USER_PAGE_SIZE, after, userId);
      for (const row of rows) {
        const result = await scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'loans.synchronizeOverdue', async (tx) => {
          await lockLoanAdministration(this.prisma, tx, 'shared');
          await lockPublishedLoanPolicy(this.prisma, tx);
          await this.lockUser(tx, userId);
          await lockCirculationScope(this.prisma, tx, userId);
          return this.synchronizePending(tx, userId, row.id, work);
        });
        if (result === 'PENDING') {
          pending = true;
          break;
        }
        if (result === 'APPLIED') work++;
        after = row.id;
      }
      hasMore = !pending && rows.length === USER_PAGE_SIZE;
    } while (hasMore);
    await scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'loans.synchronizeOverdue', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      await lockPublishedLoanPolicy(this.prisma, tx);
      await this.lockUser(tx, userId);
      await lockCirculationScope(this.prisma, tx, userId);
      await this.cancelRestricted(tx, userId, new Date());
    });
    if (pending) throw this.pendingError();
  }

  /** Usuario ya bloqueado. Cierra la carrera entre la fase previa y la operación.
   * El llamador confirma este resultado y SOLO DESPUÉS relanza la denegación. */
  async recheckLocked(
    tx: RulesTransaction,
    userId: string,
    cancelReservations = true,
  ): Promise<ConflictException | ServiceUnavailableException | null> {
    await assertLoanSchema(this.prisma, SANCTION_OPERATION_SCHEMA, 'loans.synchronizeOverdue', tx);
    const at = new Date();
    let after: string | null = null;
    let work = 0;
    let hasMore: boolean;
    do {
      const rows: { id: string; usuarioId: string }[] = await tx.query(
        this.due(at, USER_PAGE_SIZE, after, userId).build(),
      );
      for (const row of rows) {
        const result = await this.synchronizePending(tx, userId, row.id, work, !cancelReservations);
        if (result === 'PENDING') {
          if (cancelReservations) await this.cancelRestricted(tx, userId, new Date());
          // Devolver, no lanzar: el coordinador confirma los ajustes anteriores.
          return this.pendingError();
        }
        if (result === 'APPLIED') work++;
        after = row.id;
      }
      hasMore = rows.length === USER_PAGE_SIZE;
    } while (hasMore);
    return cancelReservations ? this.cancelRestricted(tx, userId, new Date()) : null;
  }

  private pendingError() {
    return new ServiceUnavailableException(
      'Quedan préstamos pendientes de reevaluación. Reintente la operación.',
    );
  }

  private async synchronizePending(
    tx: RulesTransaction,
    userId: string,
    loanId: string,
    work: number,
    skipReservationCancellation = false,
  ): Promise<'SETTLED' | 'APPLIED' | 'PENDING'> {
    if (!(await this.hasPending(tx, userId, loanId, new Date())))
      return 'SETTLED';
    if (work >= USER_WORK_LIMIT) return 'PENDING';
    await this.synchronizeLockedLoan(tx, userId, loanId, skipReservationCancellation);
    return 'APPLIED';
  }

  /** Comprobación persistida, sin cursor/cache de elegibilidad. Debe conservar
   * las reglas de idempotencia de LoanEpisodeEngine.apply; los datos dudosos
   * se remiten al motor para que valide o falle cerrado, nunca habilitan. */
  private async hasPending(
    tx: RulesTransaction,
    userId: string,
    loanId: string,
    at: Date,
  ): Promise<boolean> {
    const sql = this.prisma.sql.public;
    const loan = (
      await tx.query(
        sql.prestamos
          .select('estado', 'fechaFin', 'configurationSnapshot', 'reservaId')
          .where((r, f) => f.eq(r.id, loanId))
          .where((r, f) => f.eq(r.usuarioId, userId))
          .limit(1)
          .build(),
      )
    )[0];
    if (!loan || loan.estado !== 'ACTIVO') return false;
    const loss = (
      await tx.query(
        sql.incumplimientos
          .select('fecha')
          .where((r, f) => f.eq(r.prestamoId, loanId))
          .where((r, f) => f.eq(r.origen, 'PERDIDA'))
          .limit(1)
          .build(),
      )
    )[0];
    const effectiveAt = loss
      ? new Date(Math.min(at.getTime(), instantToDate(loss.fecha).getTime()))
      : at;
    const policy = await new HistoricalLoanPolicyReader(this.prisma).read(tx, {
      snapshot: loan.configurationSnapshot,
      reservationId: loan.reservaId,
    });
    const steps = crossedLateness(
      policy,
      instantToDate(loan.fechaFin),
      effectiveAt,
    );
    if (!steps.length) return false;
    const episode = (
      await tx.query(
        sql.incumplimientos
          .select('id', 'termsVersionId', 'categoriaId')
          .where((r, f) => f.eq(r.prestamoId, loanId))
          .where((r, f) => f.eq(r.origen, 'MORA'))
          .limit(1)
          .build(),
      )
    )[0];
    if (
      !episode ||
      episode.termsVersionId !== policy.termsVersionId ||
      episode.categoriaId !== policy.categoryId
    )
      return true;
    const adjustments = await tx.query(
      sql.ajustes_incumplimiento
        .select('versionReglaId', 'severidad', 'efecto')
        .where((r, f) => f.eq(r.incumplimientoId, episode.id))
        .build(),
    );
    const sanction = (
      await tx.query(
        sql.sanciones
          .select('estado')
          .where((r, f) => f.eq(r.usuarioId, userId))
          .where((r, f) => f.eq(r.incumplimientoId, episode.id))
          .limit(1)
          .build(),
      )
    )[0];
    if (!sanction || !adjustments.length) return true;
    const nextAt = nextPendingLateness(policy, instantToDate(loan.fechaFin),
      loss ? instantToDate(loss.fecha) : null, episode, adjustments, sanction.estado);
    return nextAt !== null && nextAt <= effectiveAt;
  }

  private async cancelRestricted(
    tx: RulesTransaction,
    userId: string,
    at: Date,
  ) {
    const suspended = await hasEffectiveUserRestriction(
      this.prisma,
      tx,
      userId,
      at,
    );
    await new PrismaSanctionRepository(this.prisma).cancelReservations(
      tx,
      userId,
      'Restricción efectiva al reevaluar préstamos',
      at,
    );
    return suspended
      ? new ConflictException('El usuario tiene una sanción activa.')
      : null;
  }
}
