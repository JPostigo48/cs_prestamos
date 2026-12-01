import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { overdueFixture, overdueNow, overdueDay, overdueInstant } from './helpers/overdue-fixture.js';
import { LoanOverdueSynchronizer, nextPendingLateness } from '../src/modules/loans/infrastructure/loan-overdue-synchronizer.js';
import type { HistoricalLoanPolicy } from '../src/modules/rules/domain/loan-policy.js';
import { OfficialPolicyContext } from '../src/modules/loans/infrastructure/integration/official-policy-context.js';
import { PrismaTermsRepository } from '../src/modules/rules/infrastructure/persistence/prisma/prisma-terms.repository.js';
import { PrismaInventoryRepository } from '../src/modules/inventory/infrastructure/persistence/prisma/prisma-inventory.repository.js';
import { PrismaRuleRepository } from '../src/modules/rules/infrastructure/persistence/prisma/prisma-rule.repository.js';
import { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { RuleStatus, SuspensionType } from '../src/modules/rules/domain/entities/usage-rule.js';

function wireTransport(db: ReturnType<typeof overdueFixture>['db']) {
  const prisma = Object.setPrototypeOf({ ...db, deadlineChanges: new WeakMap() }, PrismaService.prototype) as PrismaService;
  const sink = {
    refreshUser: vi.fn(), refreshLoan: vi.fn(), refreshReservation: vi.fn(),
    refreshScope: vi.fn(), recoverDeadline: vi.fn(), deadlineUnavailable: vi.fn(),
  };
  prisma.registerDeadlineSink(sink);
  return { prisma, sink };
}

describe('planificación focal de mora sin conexión', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(overdueNow); });
  afterEach(() => { vi.useRealTimers(); });

  it('lote histórico compartido: consultas constantes para varios préstamos y paginación', async () => {
    const { db, synchronizer } = overdueFixture();
    db.rows('prestamos').push(...Array.from({ length: 9 }, (_, i) => ({
      ...db.rows('prestamos')[0], id: `loan-${i}`, configurationSnapshot: structuredClone(db.rows('prestamos')[0]!.configurationSnapshot),
    })));
    const before = db.calls.length;
    const rows = await synchronizer.workSnapshot(overdueNow, 10);
    expect(rows).toHaveLength(10);
    expect(rows.every((r) => r.nextAt && r.nextAt <= overdueNow)).toBe(true);
    const queries = db.calls.slice(before);
    expect(queries.filter((c) => c.table === 'versiones_terminos')).toHaveLength(1);
    expect(queries.filter((c) => c.table === 'versiones_regla')).toHaveLength(1);
    expect(queries.filter((c) => c.table === 'incumplimientos')).toHaveLength(1);
    expect(queries.filter((c) => c.table === 'ajustes_incumplimiento')).toHaveLength(0);
    expect(await synchronizer.workSnapshot(overdueNow, 10, 'loan-8')).toEqual([]);
    await expect(synchronizer.workSnapshot(overdueNow, 101)).rejects.toThrow(RangeError);
  });

  it('conteo de doble por tx: misma publicación/aceptación/categoría sin cache global', async () => {
    const { db, prisma } = overdueFixture();
    const tx = prisma.client.runtime();
    const start = db.calls.length;
    const terms = new PrismaTermsRepository(prisma).forTransaction(tx);
    const inventory = new PrismaInventoryRepository(prisma).forTransaction(tx);
    expect(await terms.hasAcceptedCurrentVersion('user')).toBe(true);
    const before = await inventory.getCategoryPolicies('category');
    expect(await inventory.getCategoryPolicies('category')).toEqual(before);
    const baseline = db.calls.length - start;
    const context = new OfficialPolicyContext(prisma, tx);
    const scopedStart = db.calls.length;
    expect(await context.hasAccepted('user')).toBe(true);
    expect(await context.category('category')).toEqual(before);
    expect(await context.category('category')).toEqual(before);
    const scoped = db.calls.length - scopedStart;
    expect({ baseline, scoped }).toEqual({ baseline: 10, scoped: 5 });
    // Otro scope no hereda lecturas de este, aunque el doble reutilice el runtime.
    const next = new OfficialPolicyContext(prisma, tx);
    expect(await next.category('category')).toEqual(before);
    expect(db.calls.length - scopedStart).toBeGreaterThan(scoped);
  });

  it('ejecución por ID, idempotencia, escalas cruzadas y reserva cancelada por restricción efectiva', async () => {
    const { db, synchronizer } = overdueFixture();
    expect(await synchronizer.executeLoan('loan')).toBe('APPLIED');
    expect(db.rows('ajustes_incumplimiento').length).toBeGreaterThan(1);
    expect(db.rows('reservas')[0]!.estado).toBe('CANCELADA');
    expect(await synchronizer.executeLoan('loan')).toBe('SETTLED');
    expect((await synchronizer.workSnapshot(overdueNow, 10))[0]!.nextAt).toBeNull();
  });

  it('rechazo de auditoría revierte ajuste/cancelación y se propaga sin marcar saldado', async () => {
    const { db, synchronizer } = overdueFixture();
    db.failAudit();
    await expect(synchronizer.executeLoan('loan')).rejects.toThrow('audit unavailable');
    expect(db.rows('ajustes_incumplimiento')).toHaveLength(0);
    expect(db.rows('reservas')[0]!.estado).toBe('CONFIRMADA');
  });

  it('inicios programados revalidan fecha; una absolución no activa ni cancela', async () => {
    const { db, prisma, synchronizer } = overdueFixture();
    const future = new Date(overdueNow.getTime() + overdueDay);
    await prisma.client.runtime().query(prisma.sql.public.sanciones.insert([{ id: 'future', usuarioId: 'user', incumplimientoId: 'other',
      estado: 'PROGRAMADA', fechaInicio: overdueInstant(future), fechaFin: overdueInstant(new Date(future.getTime() + overdueDay)) }]).build());
    expect(await synchronizer.nextRestrictionStart('user', overdueNow)).toEqual(future);
    expect(await synchronizer.reconcileRestriction('user', future)).toBe(false);
    expect(db.rows('reservas')[0]!.estado).toBe('CONFIRMADA');
    vi.setSystemTime(future);
    expect(await synchronizer.reconcileRestriction('user', future)).toBe(true);
    expect(db.rows('reservas')[0]!.estado).toBe('CANCELADA');
  });

  it('predicado único +1ms: saldados mezclados, ABSUELTA, SET_ZERO y pérdida', () => {
    const { db } = overdueFixture();
    const due = new Date(overdueNow.getTime() - 4 * overdueDay);
    const policy = { termsVersionId: 'terms', categoryId: 'category', lateness: [
      { id: 'first', severity: 'LEVE', criteria: { delayHours: { exclusiveMin: 0 } } },
      { id: 'second', severity: 'MODERADA', criteria: { delayHours: { exclusiveMin: 24 } } },
    ] } as HistoricalLoanPolicy;
    const first = new Date(due.getTime() + 1);
    const second = new Date(due.getTime() + overdueDay + 1);
    expect(nextPendingLateness(policy, due, null, null, [], null)).toEqual(first);
    const applied = [{ versionReglaId: 'first', severidad: 'LEVE', efecto: 'DISCOUNT' }];
    const episode = { termsVersionId: 'terms', categoriaId: 'category' };
    expect(nextPendingLateness(policy, due, null, episode, applied, 'ACTIVA')).toEqual(second);
    expect(nextPendingLateness(policy, due, first, episode, applied, 'ACTIVA')).toBeNull();
    expect(nextPendingLateness(policy, due, null, episode, applied, 'ABSUELTA')).toBeNull();
    expect(nextPendingLateness(policy, due, null, episode, [...applied, { ...applied[0]!, efecto: 'SET_ZERO' }], 'ACTIVA')).toBeNull();
    expect(db.rows('prestamos')).toHaveLength(1);
  });

  it('una publicación puede resolver un histórico por confirmación y deja intacto el snapshot acreditado de otro préstamo', async () => {
    const { db } = overdueFixture();
    const { prisma, sink } = wireTransport(db);
    const synchronizer = new LoanOverdueSynchronizer(prisma);
    const original = db.rows('prestamos')[0]!;
    db.rows('prestamos').push({ ...original, id: 'intact' },
      { ...original, id: 'malformed', configurationSnapshot: { loanPolicy: {} } });
    original.configurationSnapshot = { policy: { categoryId: 'category' } };
    original.reservaId = '123e4567-e89b-42d3-a456-426614174096';
    db.rows('reservas').push({ id: original.reservaId, createdAt: overdueInstant(new Date('2025-02-01')), estado: 'RECOGIDA' });
    const initial = await synchronizer.workSnapshot(overdueNow, 100);
    expect(initial.find((row) => row.loanId === 'loan')?.problem?.diagnostic).toBe('HISTORICAL_PUBLICATION_MISSING');
    expect(initial.find((row) => row.loanId === 'malformed')?.problem?.diagnostic).toBe('HISTORICAL_REFERENCE_INVALID');
    const intact = initial.find((row) => row.loanId === 'intact');
    expect(intact?.nextAt).toBeInstanceOf(Date);
    await expect(synchronizer.executeLoan('malformed')).rejects.toMatchObject({ status: 409 });
    const publication = await new PrismaTermsRepository(prisma).createVersion({ number: 2, content: db.rows('versiones_terminos')[0]!.contenido });
    db.rows('versiones_terminos').find((row) => row.id === publication.id)!.createdAt = overdueInstant(new Date('2025-01-01'));
    expect(sink.refreshScope.mock.calls).toEqual([['history', publication.id], ['policy', 'current']]);
    await synchronizer.confirmationPage(publication.id, 100, null);
    const plan = db.calls.at(-1)!;
    expect(plan.values).toEqual([publication.id, null, null, 100]);
    expect(plan.text).toContain('r."createdAt" >= v."createdAt"');
    expect(plan.text).toContain('NOT COALESCE(p."configurationSnapshot" ?|');
    expect(plan.text).toContain('NOT COALESCE(r."configurationSnapshot" ?|');
    expect(await synchronizer.workForLoan('loan')).toEqual(expect.objectContaining({ nextAt: intact?.nextAt }));
    expect(await synchronizer.workForLoan('intact')).toEqual(intact);
  });

  it('estado y puntero notifican versiones concretas; el alcance se deriva de la publicación y no de la mora histórica', async () => {
    const { db } = overdueFixture();
    const { prisma, sink } = wireTransport(db);
    const rules = new PrismaRuleRepository(prisma);
    const synchronizer = new LoanOverdueSynchronizer(prisma);
    const version = db.rows('versiones_regla').find((r) => JSON.parse(r.descripcion).key.startsWith('R-ACC:') &&
      JSON.parse(r.descripcion).categoryId === 'category')!;
    const before = await synchronizer.workForLoan('loan');
    await rules.setStatus(version.reglaId, RuleStatus.ACTIVE);
    expect(sink.refreshScope).not.toHaveBeenCalled();
    await rules.setStatus(version.reglaId, RuleStatus.INACTIVE);
    expect(sink.refreshScope).toHaveBeenCalledExactlyOnceWith('rule', version.id);
    await synchronizer.restrictionPage('rule', version.id, 100, null);
    expect(db.calls.at(-1)?.values).toEqual([null, null, null, null, 'category', 'category', 100]);
    expect(db.calls.at(-1)?.text).toContain('p.estado = \'ACTIVO\' AND p."fechaFin" < now()');
    expect(await synchronizer.workForLoan('loan')).toEqual(before);
    const added = await rules.addVersion(version.reglaId, { title: 'Nueva', description: 'Sin publicación', penaltyPercentage: 0,
      consequence: 'CONFIDENCE_DISCOUNT', suspensionType: SuspensionType.NONE });
    expect(sink.refreshScope.mock.calls.slice(1)).toEqual([['rule', version.id], ['rule', added.id]]);
    const calls = db.calls.length;
    expect(await synchronizer.restrictionPage('rule', added.id, 100, null)).toEqual([]);
    expect(db.calls.slice(calls).some((call) => call.text?.includes('FROM public.reservas r'))).toBe(false);
  });

  it('reasignación se entrega tras auditoría; la reconciliación revalida actividad, fecha y solo la reserva señalada', async () => {
    const { db } = overdueFixture();
    const { prisma, sink } = wireTransport(db);
    const inventory = new PrismaInventoryRepository(prisma);
    const synchronizer = new LoanOverdueSynchronizer(prisma);
    const actor = { userId: 'user', accountId: 'account' };
    const source = '123e4567-e89b-42d3-a456-426614174098';
    const target = 'category';
    db.rows('categorias_recurso').push({ ...db.rows('categorias_recurso')[0]!, id: source });
    db.rows('recursos')[0]!.categoriaId = source;
    db.rows('usuarios')[0]!.confianza = '0.00';
    await expect(synchronizer.reconcileScopedRestriction('reservation'))
      .rejects.toMatchObject({ diagnostic: 'CURRENT_RESTRICTION_POLICY_INDETERMINATE' });
    expect(db.rows('reservas')[0]!.estado).toBe('CONFIRMADA');
    await inventory.audited(actor, 'test', async (repo) => {
      await repo.updateResource('resource', { categoriaId: target });
      expect(sink.refreshScope).not.toHaveBeenCalled();
    });
    expect(sink.refreshScope).toHaveBeenCalledExactlyOnceWith('resource', 'resource');
    await inventory.updateResource('resource', { categoriaId: target });
    expect(sink.refreshScope).toHaveBeenCalledTimes(1);
    await synchronizer.restrictionPage('resource', 'resource', 100, 'cursor');
    expect(db.calls.at(-1)?.values).toEqual(['cursor', 'cursor', 'resource', 'resource', null, null, 100]);
    const originalDue = db.rows('prestamos')[0]!.fechaFin;
    db.rows('reservas').push({ ...db.rows('reservas')[0]!, id: 'unrelated', ejemplarId: 'new-copy' });
    db.rows('prestamos')[0]!.fechaFin = overdueInstant(new Date(overdueNow.getTime() + overdueDay));
    await synchronizer.reconcileScopedRestriction('reservation');
    expect(db.rows('reservas')[0]!.estado).toBe('CONFIRMADA');
    db.rows('prestamos')[0]!.fechaFin = originalDue;
    await synchronizer.reconcileScopedRestriction('reservation');
    expect(db.rows('reservas').map((r) => [r.id, r.estado])).toEqual([['reservation', 'CANCELADA'], ['unrelated', 'CONFIRMADA']]);
    expect(db.rows('ajustes_incumplimiento')).toHaveLength(0);
    expect(sink.refreshReservation).toHaveBeenCalledExactlyOnceWith('reservation');
    db.failAudit();
    await expect(inventory.audited(actor, 'test', (repo) => repo.updateResource('resource', { categoriaId: source })))
      .rejects.toThrow('audit unavailable');
    expect(db.rows('recursos')[0]!.categoriaId).toBe(target);
    expect(sink.refreshScope).toHaveBeenCalledTimes(1);
  });
});
