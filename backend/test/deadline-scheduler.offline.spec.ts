import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeadlineHeap } from '../src/modules/loans/infrastructure/deadline-heap.js';
import { DeadlineScheduler } from '../src/modules/loans/infrastructure/deadline-scheduler.service.js';
import { committedDeadlineTransaction, PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { ReservationRepository } from '../src/modules/loans/domain/repositories/reservation.repository.js';
import { LoanOverdueSynchronizer } from '../src/modules/loans/infrastructure/loan-overdue-synchronizer.js';
import { loanSchemaTransaction } from '../src/modules/loans/infrastructure/loan-schema.js';
import { Temporal } from 'temporal-polyfill/full';
import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { HistoricalLoanConflict } from '../src/modules/rules/infrastructure/persistence/prisma/historical-loan-policy.reader.js';
import { ReservationNoShowHistoricalConflict } from '../src/modules/loans/infrastructure/integration/reservation-no-show.js';
import { AppController } from '../src/app.controller.js';
import { ServiceUnavailableException } from '@nestjs/common';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function setup(withTransport = false) {
  const query = vi.fn().mockResolvedValue([]);
  const select = (...columns: string[]) => {
    const filters: unknown[][] = [];
    const columnsByName = { id: 'id', estado: 'estado' };
    const record = (...args: unknown[]) => filters.push(args);
    return {
      where(predicate: (row: typeof columnsByName, f: { eq: typeof record; gt: typeof record }) => void) {
        predicate(columnsByName, { eq: record, gt: record }); return this;
      }, orderBy() { return this; }, limit() { return this; }, build() { return { columns, filters }; },
    };
  };
  const client = { sql: { public: { reservas: { select }, sanciones: { select } } }, runtime: () => ({ query }), close: vi.fn(),
    transaction: async (work: (tx: object) => Promise<unknown>) => work({ query }) };
  const prisma = Object.assign(withTransport ? Object.create(PrismaService.prototype) : { sql: client.sql }, {
    client,
    ...(withTransport ? {
      deadlineChanges: new WeakMap(),
      deadlineLogger: new Logger('test'),
      shutdownWaiters: [],
    } : { beforeDisconnect: vi.fn(), registerDeadlineSink: vi.fn() }),
  }) as PrismaService;
  const reservations = { expireById: vi.fn().mockResolvedValue(null), create: vi.fn(), cancel: vi.fn() } as unknown as ReservationRepository;
  const overdue = {
    workSnapshot: vi.fn().mockResolvedValue([]), workForLoan: vi.fn().mockResolvedValue(null),
    workForUser: vi.fn().mockResolvedValue([]),
    executeLoan: vi.fn().mockResolvedValue('SETTLED'),
    reconcileRestriction: vi.fn().mockResolvedValue(false), nextRestrictionStart: vi.fn().mockResolvedValue(null),
    restrictionPage: vi.fn().mockResolvedValue([]), confirmationPage: vi.fn().mockResolvedValue([]),
    reconcileScopedRestriction: vi.fn().mockResolvedValue(undefined),
  } as unknown as LoanOverdueSynchronizer;
  return { scheduler: new DeadlineScheduler(prisma, reservations, overdue), query, reservations, overdue, prisma };
}

describe('heap indexado de vencimientos', () => {
  it('heapify, empate determinista, upsert y eliminación sin entradas obsoletas', () => {
    const heap = new DeadlineHeap();
    heap.replace([{ key: 'z', at: 3, attempts: 0 }, { key: 'b', at: 1, attempts: 0 },
      { key: 'a', at: 1, attempts: 0 }, { key: 'z', at: 4, attempts: 0 }]);
    expect(heap.size).toBe(3);
    expect(heap.pop()?.key).toBe('a');
    heap.set({ key: 'z', at: 0, attempts: 0 });
    expect(heap.pop()?.key).toBe('z');
    heap.delete('b');
    expect(heap.peek()).toBeUndefined();
  });
});

describe('scheduler sin conexión', () => {
  it('liveness falla sin SQL ante fallo irreversible del scheduler y durante el cierre', async () => {
    const { scheduler, prisma, query } = setup();
    const controller = new AppController(prisma, scheduler);
    expect(controller.getStatus()).toBe('Backend funcionando');
    scheduler.deadlineUnavailable();
    expect(() => controller.getStatus()).toThrow(ServiceUnavailableException);
    expect(query).not.toHaveBeenCalled();
    await scheduler.onModuleDestroy();
    expect(() => controller.getStatus()).toThrow(ServiceUnavailableException);
  });
  it('cierre durante reconstrucción inicial espera la página y nunca arma un timer', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, overdue } = setup();
    let finish!: (rows: []) => void;
    vi.mocked(overdue.workSnapshot).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const loading = scheduler.start();
    for (let i = 0; i < 10 && !finish; i++) await Promise.resolve();
    expect(finish).toBeTypeOf('function');
    const stopping = scheduler.onModuleDestroy();
    finish([]);
    await Promise.all([loading, stopping]);
    expect(vi.getTimerCount()).toBe(0);
    scheduler.reservation('late', new Date(Date.now() - 1));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('carga páginas de reservas, préstamos y sanciones antes de armar un solo timeout', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, query, overdue } = setup();
    const future = new Date(Date.now() + 10_000);
    query.mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => ({
      id: String(i).padStart(3, '0'), fechaLimiteRecogida: Temporal.Instant.from(future.toISOString()),
    }))).mockResolvedValueOnce([{ id: '100', fechaLimiteRecogida: Temporal.Instant.from(future.toISOString()) }])
      .mockResolvedValueOnce([{ id: 's', usuarioId: 'u', estado: 'PROGRAMADA',
        fechaInicio: Temporal.Instant.from(future.toISOString()), fechaFin: null }]);
    vi.mocked(overdue.workSnapshot).mockImplementation(async (_at, limit, cursor) =>
      cursor === null ? Array.from({ length: limit }, (_, i) => ({
        loanId: String(i).padStart(3, '0'), userId: 'u', nextAt: future,
      })) : [{ loanId: '100', userId: 'u', nextAt: future }]);
    await scheduler.start();
    expect(query).toHaveBeenCalledTimes(3);
    expect(overdue.workSnapshot).toHaveBeenCalledTimes(2);
    expect(vi.mocked(overdue.workSnapshot).mock.calls[1]?.[2]).toBe('099');
    expect(vi.getTimerCount()).toBe(1);
    await scheduler.onModuleDestroy();
  });
  it('no consulta ni temporiza en reposo; rearma el único timeout ante fecha anterior y espera larga', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, query, reservations } = setup();
    await scheduler.start();
    expect(vi.getTimerCount()).toBe(0);
    const calls = query.mock.calls.length;
    scheduler.reservation('far', new Date(Date.now() + 3_000_000_000));
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(2_147_483_647);
    expect(query).toHaveBeenCalledTimes(calls);
    expect(reservations.expireById).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    scheduler.reservation('soon', new Date(Date.now() + 10));
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(11);
    expect(reservations.expireById).toHaveBeenCalledTimes(1);
    expect(reservations.expireById).toHaveBeenCalledWith('soon', expect.any(Date));
    await scheduler.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aísla un fallo transitorio sin bloquear otros IDs y reanuda tras backoff', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, reservations } = setup();
    const expire = vi.mocked(reservations.expireById);
    expire.mockImplementationOnce(async () => { throw new Error('temporary'); });
    await scheduler.start();
    scheduler.reservation('a', new Date(Date.now() - 10));
    scheduler.reservation('b', new Date(Date.now() - 10));
    await vi.advanceTimersByTimeAsync(0);
    expect(expire).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(999);
    expect(expire).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(expire).toHaveBeenCalledTimes(3);
    await scheduler.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([409, 503])('un HTTP %s no tipado sigue reintento con backoff', async (status) => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, reservations } = setup();
    const expire = vi.mocked(reservations.expireById);
    expire.mockRejectedValueOnce(Object.assign(new Error('temporary'), { status }));
    await scheduler.start();
    scheduler.reservation('contended', new Date(Date.now() - 1));
    await vi.advanceTimersByTimeAsync(0);
    expect(expire).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(expire).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    await scheduler.onModuleDestroy();
  });

  it('error permanente diagnosticado no crea polling y una señal nueva lo recupera', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, reservations } = setup();
    const expire = vi.mocked(reservations.expireById);
    expire.mockRejectedValueOnce(Object.assign(new Error('private'), { status: 404 }));
    await scheduler.start();
    scheduler.reservation('a', new Date(Date.now() - 10));
    await vi.runAllTimersAsync();
    expect(expire).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    scheduler.reservation('a', new Date(Date.now() - 10));
    await vi.runAllTimersAsync();
    expect(expire).toHaveBeenCalledTimes(2);
    await scheduler.onModuleDestroy();
  });

  it('aísla solo la reserva incompatible: otra expira una vez y la reparación exige señal explícita', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, reservations } = setup();
    const expire = vi.mocked(reservations.expireById);
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    expire.mockImplementation(async (id) => {
      if (id === 'damaged' && expire.mock.calls.filter(([key]) => key === id).length === 1)
        throw new ReservationNoShowHistoricalConflict('NO_SHOW_POLICY_MISSING', 'private');
      return null;
    });
    await scheduler.start();
    scheduler.reservation('damaged', new Date(Date.now() - 1));
    scheduler.reservation('healthy', new Date(Date.now() - 1));
    await vi.runAllTimersAsync();
    expect(expire.mock.calls.map(([id]) => id)).toEqual(['damaged', 'healthy']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('DEADLINE_EVENT_ISOLATED:r:damaged:NO_SHOW_POLICY_MISSING'));
    expect(vi.getTimerCount()).toBe(0);
    scheduler.refreshReservation('damaged');
    await vi.runAllTimersAsync();
    expect(expire.mock.calls.map(([id]) => id)).toEqual(['damaged', 'healthy']);
    scheduler.reservation('damaged', new Date(Date.now() - 1));
    await vi.runAllTimersAsync();
    expect(expire.mock.calls.map(([id]) => id)).toEqual(['damaged', 'healthy', 'damaged']);
    await scheduler.onModuleDestroy();
  });

  it('una relectura genérica no rearma NO_SHOW aparcado aunque la fila siga CONFIRMADA; reparación explícita sí', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, reservations, query } = setup();
    const expire = vi.mocked(reservations.expireById);
    expire.mockImplementationOnce(async () => {
      scheduler.refreshReservation('parked'); // Relectura ya encolada antes de aislar.
      throw new ReservationNoShowHistoricalConflict('NO_SHOW_POLICY_MISSING', 'private');
    });
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await scheduler.start();
    query.mockResolvedValueOnce([{ fechaLimiteRecogida: Temporal.Instant.from('2025-01-01T00:00:00Z') }]);
    scheduler.reservation('parked', new Date(Date.now() - 1));
    await vi.runAllTimersAsync();
    expect(query).toHaveBeenCalledTimes(3); // Dos páginas iniciales y la fila CONFIRMADA rezagada.
    scheduler.refreshReservation('parked');
    expect(query).toHaveBeenCalledTimes(3);
    expect(expire).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    scheduler.reservation('parked', new Date(Date.now() - 1)); // commit de reparación.
    await vi.runAllTimersAsync();
    expect(expire).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    await scheduler.onModuleDestroy();
  });

  it('cierre espera el trabajo activo y no programa otro timeout', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, reservations } = setup();
    let finish!: () => void;
    vi.mocked(reservations.expireById).mockImplementation(() => new Promise((resolve) => {
      finish = () => resolve(null);
    }));
    await scheduler.start();
    scheduler.reservation('a', new Date(Date.now() - 1));
    await vi.advanceTimersByTimeAsync(0);
    let closed = false;
    const closing = scheduler.onModuleDestroy().then(() => { closed = true; });
    await Promise.resolve();
    expect(closed).toBe(false);
    finish();
    await closing;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('drena backlog en lotes acotados y queda sin timers al vaciar la cola', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, reservations, query } = setup();
    await scheduler.start();
    const queries = query.mock.calls.length;
    for (let i = 0; i < 53; i++) scheduler.reservation(String(i), new Date(Date.now() - 1));
    expect(vi.getTimerCount()).toBe(1);
    await vi.runAllTimersAsync();
    expect(reservations.expireById).toHaveBeenCalledTimes(53);
    expect(query).toHaveBeenCalledTimes(queries);
    expect(vi.getTimerCount()).toBe(0);
    await scheduler.onModuleDestroy();
  });

  it('relectura focal tras commit incierto evita reaplicar un préstamo saldado', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, overdue } = setup();
    const work = vi.mocked(overdue.workForLoan);
    work.mockResolvedValueOnce({ loanId: 'one', userId: 'u', nextAt: new Date(Date.now() - 1) })
      .mockRejectedValueOnce(new Error('postcommit read failed'))
      .mockResolvedValueOnce({ loanId: 'one', userId: 'u', nextAt: null });
    await scheduler.start();
    scheduler.refreshLoan('one');
    await vi.advanceTimersByTimeAsync(0);
    expect(overdue.executeLoan).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(overdue.executeLoan).toHaveBeenCalledTimes(1);
    await scheduler.onModuleDestroy();
  });

  it('reconcilia una sanción tras señal, sin repetirla después de la fecha', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, overdue } = setup();
    await scheduler.start();
    scheduler.refreshUser('u');
    await vi.advanceTimersByTimeAsync(0);
    expect(overdue.reconcileRestriction).toHaveBeenCalledTimes(1);
    expect(overdue.nextRestrictionStart).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(86_400_000);
    expect(overdue.reconcileRestriction).toHaveBeenCalledTimes(1);
    await scheduler.onModuleDestroy();
  });

  it('una resolución de sanción recalcula solo préstamos del usuario y cancela un umbral obsoleto', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, overdue } = setup();
    await scheduler.start();
    scheduler.loan('one', new Date(Date.now() + 1_000));
    vi.mocked(overdue.workForUser).mockResolvedValueOnce([
      { loanId: 'one', userId: 'u', nextAt: null },
    ]);
    scheduler.refreshUser('u');
    await vi.runAllTimersAsync();
    expect(overdue.workForUser).toHaveBeenCalledWith('u', 100, null);
    expect(overdue.executeLoan).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await scheduler.onModuleDestroy();
  });

  it('una publicación pagina reservas pertinentes y reevalúa solo el histórico afectado, sin reprogramar snapshots intactos', async () => {
    vi.useFakeTimers();
    const { scheduler, overdue, prisma } = setup(true);
    await scheduler.start();
    const page = Array.from({ length: 100 }, (_, i) => ({ id: `confirmed-${i.toString().padStart(2, '0')}` }));
    const restrictions = vi.mocked(overdue.restrictionPage);
    restrictions.mockClear().mockResolvedValueOnce(page).mockResolvedValueOnce([{ id: 'last' }]);
    vi.mocked(overdue.confirmationPage).mockResolvedValueOnce([{ id: 'historical' }]);
    await committedDeadlineTransaction(prisma, async (tx) => {
      prisma.recordDeadline(tx, 'policy', 'current');
      prisma.recordDeadline(tx, 'history', 'publication');
      prisma.recordDeadline(tx, 'history', 'publication');
    });
    expect(vi.getTimerCount()).toBe(1);
    await vi.runAllTimersAsync();
    expect(restrictions.mock.calls).toEqual([['policy', 'current', 100, null], ['policy', 'current', 100, 'confirmed-99']]);
    expect(overdue.reconcileScopedRestriction).toHaveBeenCalledTimes(101);
    expect(overdue.reconcileScopedRestriction).toHaveBeenLastCalledWith('last');
    expect(overdue.confirmationPage).toHaveBeenCalledExactlyOnceWith('publication', 100, null);
    expect(overdue.workForLoan).toHaveBeenCalledExactlyOnceWith('historical');
    expect(overdue.workSnapshot).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await scheduler.onModuleDestroy();
  });

  it('aísla históricos incompatibles por ID, conserva eventos sanos y permite una reparación explícita', async () => {
    vi.useFakeTimers();
    const { scheduler, overdue } = setup();
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.mocked(overdue.workSnapshot).mockResolvedValueOnce([
      { loanId: 'broken', userId: 'u', nextAt: null, problem: new HistoricalLoanConflict('HISTORICAL_REFERENCE_INVALID', 'private') },
      { loanId: 'healthy', userId: 'u', nextAt: new Date() },
    ]);
    await scheduler.start();
    await vi.runAllTimersAsync();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('DEADLINE_EVENT_ISOLATED:l:broken:HISTORICAL_REFERENCE_INVALID'));
    expect(overdue.workForLoan).toHaveBeenCalledExactlyOnceWith('healthy');
    scheduler.refreshScope('history', 'published');
    vi.mocked(overdue.confirmationPage).mockResolvedValueOnce([{ id: 'broken' }]);
    await vi.runAllTimersAsync();
    expect(overdue.workForLoan).toHaveBeenLastCalledWith('broken');
    expect(vi.getTimerCount()).toBe(0);
    await scheduler.onModuleDestroy();
  });
});

describe('señales después de transacción', () => {
  it('repara una entrega postcommit sin tráfico ni otro timeout', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { scheduler, prisma, overdue, query } = setup(true);
    await scheduler.start();
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(scheduler, 'refreshLoan').mockImplementationOnce(() => { throw new Error('delivery'); });
    await expect(committedDeadlineTransaction(prisma, async (tx) => {
      prisma.recordDeadline(tx, 'loan', 'pending');
      return 'confirmed';
    })).resolves.toBe('confirmed');
    expect(overdue.workForLoan).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(overdue.workForLoan).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(overdue.workForLoan).toHaveBeenCalledExactlyOnceWith('pending');
    expect(query).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    await scheduler.onModuleDestroy();
  });

  it('una cancelación posterior no borra reparación; commits publicados en orden inverso releen el mismo ID', async () => {
    vi.useFakeTimers();
    const { scheduler, prisma, query, reservations, overdue } = setup(true);
    await scheduler.start();
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const first = committedDeadlineTransaction(prisma, async (tx) => {
      prisma.recordDeadline(tx, 'reservation', 'r');
      await gate;
    });
    vi.spyOn(scheduler, 'refreshReservation').mockImplementationOnce(() => { throw new Error('delivery'); });
    await committedDeadlineTransaction(prisma, async (tx) => {
      prisma.recordDeadline(tx, 'reservation', 'r'); // Estado confirmado más nuevo: cancelada.
      prisma.recordDeadline(tx, 'loan', 'healthy');
    });
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(overdue.workForLoan).toHaveBeenCalledExactlyOnceWith('healthy');
    release();
    await first;
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1); // Señal tardía de la creación no resucita la fecha.
    scheduler.reservation('r', null); // Una cancelación del plazo no toca la reparación ya armada.
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    const revalidation = { columns: ['fechaLimiteRecogida'], filters: [['id', 'r'], ['estado', 'CONFIRMADA']] };
    expect(query.mock.calls.slice(2)).toEqual([[revalidation], [revalidation]]);
    expect(reservations.expireById).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await scheduler.onModuleDestroy();
  });

  it('si fallan timer y rearme reporta indisponibilidad sin deshacer el HTTP y reconstruye al reiniciar', async () => {
    vi.useFakeTimers();
    const first = setup(true);
    await first.scheduler.start();
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const timer = vi.spyOn(globalThis, 'setTimeout').mockImplementation(() => { throw new Error('timer offline'); });
    await expect(committedDeadlineTransaction(first.prisma, async (tx) => {
      first.prisma.recordDeadline(tx, 'resource', 'resource');
      return 'confirmed';
    })).resolves.toBe('confirmed');
    expect(timer).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('DEADLINE_SCHEDULER_UNAVAILABLE'));
    expect(vi.getTimerCount()).toBe(0);
    await first.scheduler.onModuleDestroy();
    timer.mockRestore();
    const restarted = setup(true);
    vi.mocked(restarted.overdue.restrictionPage).mockResolvedValueOnce([{ id: 'confirmed' }]);
    await restarted.scheduler.start();
    await vi.runAllTimersAsync();
    expect(restarted.overdue.reconcileScopedRestriction).toHaveBeenCalledExactlyOnceWith('confirmed');
    expect(restarted.overdue.workForLoan).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await restarted.scheduler.onModuleDestroy();
  });

  it('si falla el fallback mismo lo declara y no devuelve un error de una escritura confirmada', async () => {
    vi.useFakeTimers();
    const { scheduler, prisma } = setup(true);
    await scheduler.start();
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(scheduler, 'refreshUser').mockImplementationOnce(() => { throw new Error('delivery'); });
    vi.spyOn(scheduler, 'recoverDeadline').mockImplementationOnce(() => { throw new Error('fallback'); });
    await expect(committedDeadlineTransaction(prisma, async (tx) => {
      prisma.recordDeadline(tx, 'user', 'affected');
      return 1;
    })).resolves.toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('DEADLINE_RECOVERY_UNAVAILABLE:user:affected'));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('DEADLINE_SCHEDULER_UNAVAILABLE'));
    expect(vi.getTimerCount()).toBe(0);
    await scheduler.onModuleDestroy();
  });
  it('publica solo después de commit; descarta rollback sin notificar ni enmascarar el fallo', async () => {
    const sink = { refreshUser: vi.fn(), refreshLoan: vi.fn(), refreshReservation: vi.fn(), recoverDeadline: vi.fn() };
    const tx = {};
    const prisma = Object.assign(Object.create(PrismaService.prototype) as object, {
      deadlineChanges: new WeakMap(), deadlineSink: sink,
      deadlineLogger: new Logger('test'),
      schemaCapabilities: { assert: vi.fn(), rethrowAfterRollback: (error: unknown) => { throw error; } },
      client: { transaction: vi.fn(async (work: (tx: object) => Promise<unknown>) => work(tx)) },
    }) as unknown as PrismaService;
    await loanSchemaTransaction(prisma, [], 'test', async (runtime) => {
      prisma.recordDeadline(runtime, 'reservation', 'r');
      expect(sink.refreshReservation).not.toHaveBeenCalled();
    });
    expect(sink.refreshReservation).toHaveBeenCalledExactlyOnceWith('r');
    await expect(loanSchemaTransaction(prisma, [], 'test', async (runtime) => {
      prisma.recordDeadline(runtime, 'user', 'u');
      throw new Error('rollback');
    })).rejects.toThrow('rollback');
    expect(sink.refreshUser).not.toHaveBeenCalled();
    expect(sink.recoverDeadline).not.toHaveBeenCalled();
    const warn = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    sink.refreshUser.mockImplementationOnce(() => { throw new Error('postcommit'); });
    await loanSchemaTransaction(prisma, [], 'test', async (runtime) => {
      prisma.recordDeadline(runtime, 'user', 'u');
    });
    expect(warn).toHaveBeenCalledWith('DEADLINE_SIGNAL_FAILURE:user:u');
    expect(sink.refreshUser).toHaveBeenCalledTimes(1);
    await loanSchemaTransaction(prisma, [], 'test', async (runtime) => {
      prisma.recordDeadline(runtime, 'loan', 'l');
    });
    expect(sink.refreshUser).toHaveBeenCalledTimes(1);
    expect(sink.recoverDeadline).toHaveBeenCalledExactlyOnceWith('user', 'u');
    expect(sink.refreshLoan).toHaveBeenCalledWith('l');
  });
});

describe('wiring Nest con transporte postcommit', () => {
  it('comparte el singleton, planifica, cancela y reevalúa sanción sin polling', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { prisma, reservations, overdue, query } = setup(true);
    const module = await Test.createTestingModule({ providers: [
      DeadlineScheduler,
      { provide: PrismaService, useValue: prisma },
      { provide: ReservationRepository, useValue: reservations },
      { provide: LoanOverdueSynchronizer, useValue: overdue },
    ] }).compile();
    const scheduler = module.get(DeadlineScheduler);
    expect(module.get(DeadlineScheduler)).toBe(scheduler);
    await scheduler.start();
    query.mockResolvedValueOnce([{ fechaLimiteRecogida: Temporal.Now.instant().add({ seconds: 1 }) }]);
    await committedDeadlineTransaction(prisma, async (tx) => prisma.recordDeadline(tx, 'reservation', 'r'));
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    await committedDeadlineTransaction(prisma, async (tx) => prisma.recordDeadline(tx, 'reservation', 'r'));
    await vi.advanceTimersByTimeAsync(1);
    expect(vi.getTimerCount()).toBe(0);
    scheduler.refreshUser('u');
    await vi.runAllTimersAsync();
    expect(overdue.reconcileRestriction).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await module.close();
  });
});
