import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import { instantToDate } from '../../../../../shared/infrastructure/prisma/instant-to-date.js';
import {
  historicalLoanPolicy,
  type HistoricalLoanPolicy,
  type LoanPolicyReference,
} from '../../../domain/loan-policy.js';
import { PrismaTermsRepository } from './prisma-terms.repository.js';
import type { PublicTerms } from '../../../domain/entities/public-terms.js';

export type RulesTransaction = Pick<
  ReturnType<PrismaService['client']['runtime']>,
  'query'
>;
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const text = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 ? v : null;
const uuid = (v: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export interface HistoricalLoanPolicyContext {
  snapshot: unknown;
  reservationId: string | null;
}

export class HistoricalLoanConflict extends ConflictException {
  constructor(readonly diagnostic: string, message: string) { super(message); }
}

export class HistoricalLoanPolicyReader {
  constructor(private readonly prisma: PrismaService) {}

  /** Página de snapshots: las referencias inválidas siguen fallando cerrado. */
  async readMany(tx: RulesTransaction, contexts: readonly HistoricalLoanPolicyContext[]): Promise<(HistoricalLoanPolicy | HistoricalLoanConflict)[]> {
    if (!contexts.length) return [];
    const sql = this.prisma.sql.public;
    const reference = (snapshot: unknown) => {
      try { return this.reference(object(snapshot)); }
      catch (error) { if (error instanceof HistoricalLoanConflict) return error; throw error; }
    };
    const loanReferences = contexts.map((c) => reference(c.snapshot));
    const reservationIds = [...new Set(contexts.flatMap((c, i) =>
      !loanReferences[i] && c.reservationId && uuid(c.reservationId) ? [c.reservationId] : []))];
    const reservations = reservationIds.length ? await tx.query(sql.reservas
      .select('id', 'configurationSnapshot', 'createdAt')
      .where((r, f) => f.in(r.id, reservationIds)).build()) : [];
    const byReservation = new Map(reservations.map((r) => [r.id, r]));
    const references = contexts.map((c, i) => loanReferences[i] ??
      (c.reservationId && uuid(c.reservationId) ? reference(byReservation.get(c.reservationId)?.configurationSnapshot) : null));
    const needsConfirmation = contexts.some((c, i) => !references[i] && c.reservationId && byReservation.has(c.reservationId));
    const publications = needsConfirmation ? await tx.query(sql.versiones_terminos
      .select('id', 'numero', 'createdAt').build()) : [];
    const ids = contexts.flatMap((c, i) => {
      const found = references[i];
      if (found instanceof HistoricalLoanConflict) return [];
      if (found) return [found.termsVersionId];
      const reservation = c.reservationId && byReservation.get(c.reservationId);
      if (!reservation) return [];
      const confirmedAt = instantToDate(reservation.createdAt).getTime();
      const published = publications.filter((p) => instantToDate(p.createdAt).getTime() <= confirmedAt)
        .sort((a, b) => b.numero - a.numero || a.id.localeCompare(b.id))[0];
      return published && uuid(published.id) ? [published.id] : [];
    });
    const terms = await new PrismaTermsRepository(this.prisma).forTransaction(tx)
      .readPublicVersions([...new Set(ids)]);
    return Promise.all(contexts.map(async (context, index) => {
      if (loanReferences[index] instanceof HistoricalLoanConflict) return loanReferences[index] as HistoricalLoanConflict;
      if (references[index] instanceof HistoricalLoanConflict) return references[index] as HistoricalLoanConflict;
      try { return await this.read(tx, context, { reservations: byReservation, publications, terms }); }
      catch (error) { if (error instanceof HistoricalLoanConflict) return error; throw error; }
    }));
  }

  /** Nunca consulta punteros de reglas vigentes ni infiere categoría del catálogo actual. */
  async read(
    tx: RulesTransaction,
    context: HistoricalLoanPolicyContext,
    batch?: {
      reservations: Map<string, { configurationSnapshot: unknown; createdAt: unknown }>;
      publications: { id: string; numero: number; createdAt: unknown }[];
      terms: Map<string, PublicTerms | null>;
    },
  ): Promise<HistoricalLoanPolicy> {
    const snapshot = object(context.snapshot);
    let reference = this.reference(snapshot);
    let policySource: HistoricalLoanPolicy['policySource'] = snapshot.loanPolicy !== undefined
      ? 'LOAN_SNAPSHOT' : 'LOAN_NO_SHOW_SNAPSHOT';
    if (!reference && context.reservationId) {
      if (!uuid(context.reservationId))
        throw new HistoricalLoanConflict('HISTORICAL_RESERVATION_INVALID', 'Referencia histórica de reserva inválida.');
      const reservation = batch ? batch.reservations.get(context.reservationId) : (
        await tx.query(
          this.prisma.sql.public.reservas
            .select('configurationSnapshot', 'createdAt')
            .where((r, f) => f.eq(r.id, context.reservationId!))
            .limit(1)
            .build(),
        )
      )[0];
      if (!reservation)
        throw new HistoricalLoanConflict('HISTORICAL_RESERVATION_MISSING', 'Reserva histórica no encontrada.');
      // La reserva vinculada también acredita la publicación cuando la copia
      // antigua del snapshot del préstamo no trasladó sus referencias.
      const reservedSnapshot = object(reservation.configurationSnapshot);
      reference = this.reference(reservedSnapshot);
      policySource = 'RESERVATION_SNAPSHOT';
      const loanCategory = text(object(snapshot.policy).categoryId);
      const reservedCategory = text(object(reservedSnapshot.policy).categoryId);
      if (loanCategory && reservedCategory && loanCategory !== reservedCategory)
        throw new HistoricalLoanConflict('HISTORICAL_CATEGORY_MISMATCH',
          'Las categorías históricas de reserva y préstamo no coinciden.',
        );
      if (reference && loanCategory && loanCategory !== reference.categoryId)
        throw new HistoricalLoanConflict('HISTORICAL_CATEGORY_MISMATCH',
          'La referencia de reserva no coincide con la categoría del préstamo.',
        );
      if (!reference) {
        const categoryId = loanCategory ?? reservedCategory;
        if (!categoryId)
          throw new HistoricalLoanConflict('HISTORICAL_CATEGORY_MISSING',
            'No hay categoría histórica acreditable.',
          );
        const publications = batch?.publications ?? await tx.query(
          this.prisma.sql.public.versiones_terminos
            .select('id', 'numero', 'createdAt')
            .build(),
        );
        const confirmedAt = instantToDate(reservation.createdAt).getTime();
        const published = publications
          .filter((p) => instantToDate(p.createdAt).getTime() <= confirmedAt)
          .sort((a, b) => b.numero - a.numero || a.id.localeCompare(b.id))[0];
        if (!published)
          throw new HistoricalLoanConflict('HISTORICAL_PUBLICATION_MISSING',
            'No existe publicación acreditada al confirmar la reserva.',
          );
        if (!uuid(published.id))
          throw new HistoricalLoanConflict('HISTORICAL_REFERENCE_INVALID', 'Publicación histórica inválida.');
        reference = { termsVersionId: published.id, categoryId };
        policySource = 'RESERVATION_CONFIRMATION';
      }
    }
    if (!reference)
      throw new HistoricalLoanConflict('HISTORICAL_REFERENCE_MISSING',
        'No existe referencia histórica de políticas del préstamo.',
      );
    const terms = batch ? batch.terms.get(reference.termsVersionId) ?? null : await new PrismaTermsRepository(this.prisma)
      .forTransaction(tx)
      .readPublicVersion(reference.termsVersionId);
    try {
      return { ...historicalLoanPolicy(terms, reference), policySource };
    } catch (error) {
      if (error instanceof RangeError)
        throw new HistoricalLoanConflict('HISTORICAL_POLICY_INCOMPATIBLE', error.message);
      throw error;
    }
  }

  private reference(
    snapshot: Record<string, unknown>,
  ): LoanPolicyReference | null {
    const explicit = object(snapshot.loanPolicy);
    if (snapshot.loanPolicy !== undefined) {
      const termsVersionId = text(explicit.termsVersionId),
        categoryId = text(explicit.categoryId);
      if (!termsVersionId || !uuid(termsVersionId) || !categoryId)
        throw new HistoricalLoanConflict('HISTORICAL_REFERENCE_INVALID', 'Referencia común histórica inválida.');
      const previous = text(object(snapshot.reservationNoShow).termsVersionId);
      if (previous && previous !== termsVersionId)
        throw new HistoricalLoanConflict('HISTORICAL_PUBLICATION_MISMATCH',
          'Las referencias de publicación no coinciden.',
        );
      const snapshotCategory = text(object(snapshot.policy).categoryId);
      if (snapshotCategory && snapshotCategory !== categoryId)
        throw new HistoricalLoanConflict('HISTORICAL_CATEGORY_MISMATCH',
          'Las categorías del snapshot no coinciden.',
        );
      return { termsVersionId, categoryId };
    }
    const termsVersionId = text(
      object(snapshot.reservationNoShow).termsVersionId,
    );
    if (snapshot.reservationNoShow !== undefined && !termsVersionId)
      throw new HistoricalLoanConflict('HISTORICAL_REFERENCE_INVALID',
        'Referencia histórica de inasistencia inválida.',
      );
    if (termsVersionId) {
      const categoryId = text(object(snapshot.policy).categoryId);
       if (!categoryId || !uuid(termsVersionId))
        throw new HistoricalLoanConflict('HISTORICAL_CATEGORY_MISSING',
          'La publicación conservada no tiene categoría histórica acreditable.',
        );
      return { termsVersionId, categoryId };
    }
    return null;
  }
}
