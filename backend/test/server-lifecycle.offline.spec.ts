import 'reflect-metadata';
import { EventEmitter } from 'node:events';
import { Controller, Get } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootstrap } from '../src/server-lifecycle.js';
import { DeadlineScheduler } from '../src/modules/loans/infrastructure/deadline-scheduler.service.js';
import { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { ReservationRepository } from '../src/modules/loans/domain/repositories/reservation.repository.js';
import { LoanOverdueSynchronizer } from '../src/modules/loans/infrastructure/loan-overdue-synchronizer.js';
import { Temporal } from 'temporal-polyfill/full';

const deferred = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
};
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

@Controller('work')
class WorkController {
  async work() { return {}; }
  @Get() async get() { return this.work(); }
}

describe('admisión y drenaje en cierre integrado Nest offline', () => {
  it('un preflight de conexión fallido no arranca carga ni listener', async () => {
    const signals = new EventEmitter();
    const scheduler = { start: vi.fn(), onModuleDestroy: vi.fn() };
    const module = await Test.createTestingModule({ providers: [
      { provide: 'preflight', useValue: { onModuleInit: () => {
        throw new Error('SCHEMA_PREFLIGHT_CONNECTION_UNAVAILABLE');
      } } },
      { provide: DeadlineScheduler, useValue: scheduler },
    ] }).compile();
    const app = module.createNestApplication();
    const listen = vi.spyOn(app, 'listen');
    await expect(bootstrap(async () => app, signals)).rejects.toThrow('SCHEMA_PREFLIGHT_CONNECTION_UNAVAILABLE');
    expect(scheduler.start).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });

  it.each(['preflight', 'load'] as const)('SIGTERM durante %s no abre listener ni rearma', async (phase) => {
    const signals = new EventEmitter();
    const gate = deferred();
    const init = { onModuleInit: vi.fn(() => phase === 'preflight' ? gate.promise : undefined) };
    const scheduler = { start: vi.fn(() => phase === 'load' ? gate.promise : undefined), stop: vi.fn(), onModuleDestroy: vi.fn() };
    const module = await Test.createTestingModule({ providers: [
      { provide: 'preflight', useValue: init }, { provide: DeadlineScheduler, useValue: scheduler },
    ] }).compile();
    const app = module.createNestApplication();
    const listen = vi.spyOn(app, 'listen');
    const started = bootstrap(async () => app, signals);
    for (let i = 0; i < 30 && (phase === 'preflight' ? !init.onModuleInit.mock.calls.length : !scheduler.start.mock.calls.length); i++)
      await new Promise((resolve) => setTimeout(resolve, 0));
    signals.emit('SIGTERM');
    gate.release();
    await started;
    expect(listen).not.toHaveBeenCalled();
    expect(scheduler.start).toHaveBeenCalledTimes(phase === 'load' ? 1 : 0);
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });

  it('SIGTERM en la primera página real interrumpe la carga sin otra lectura, timeout ni HTTP; cierra Prisma después del I/O', async () => {
    vi.stubEnv('PORT', '0');
    const signals = new EventEmitter();
    const gate = deferred();
    const order: string[] = [];
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    const builder = { where() { return this; }, orderBy() { return this; }, limit() { return this; }, build() { return {}; } };
    const query = vi.fn(async () => {
      order.push('page-start'); enter(); await gate.promise; order.push('page-end');
      return Array.from({ length: 100 }, (_, i) => ({ id: String(i), fechaLimiteRecogida: Temporal.Instant.from('2020-01-01T00:00:00Z') }));
    });
    const prisma = { sql: { public: { reservas: { select: () => builder }, sanciones: { select: () => builder } } },
      client: { runtime: () => ({ query }) }, beforeDisconnect: vi.fn(), registerDeadlineSink: vi.fn(),
      onApplicationShutdown: vi.fn(() => { order.push('db-close'); }) } as unknown as PrismaService;
    const overdue = { workSnapshot: vi.fn(), restrictionPage: vi.fn() } as unknown as LoanOverdueSynchronizer;
    const scheduler = new DeadlineScheduler(prisma, { expireById: vi.fn() } as unknown as ReservationRepository, overdue);
    const stop = vi.spyOn(scheduler, 'stop');
    const module = await Test.createTestingModule({ providers: [
      { provide: PrismaService, useValue: prisma }, { provide: DeadlineScheduler, useValue: scheduler },
    ] }).compile();
    const app = module.createNestApplication();
    const listen = vi.spyOn(app, 'listen');
    const started = bootstrap(async () => app, signals);
    await entered;
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    signals.emit('SIGTERM');
    expect(stop).toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
    expect(prisma.onApplicationShutdown).not.toHaveBeenCalled();
    gate.release();
    await started;
    expect(query).toHaveBeenCalledTimes(1);
    expect(overdue.workSnapshot).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
    expect(order).toEqual(['page-start', 'page-end', 'db-close']);
    expect(signals.listenerCount('SIGTERM')).toBe(0);
    expect(timeout).not.toHaveBeenCalled();
  });

  it('espera HTTP admitida y trabajo scheduler antes de desconectar, sin consultas tardías', async () => {
    vi.stubEnv('PORT', '0');
    const signals = new EventEmitter();
    const http = deferred(), job = deferred();
    const order: string[] = [];
    const db = { onApplicationShutdown: vi.fn(() => { order.push('db-close'); }) };
    const scheduler = { start: vi.fn(), stop: vi.fn(), onModuleDestroy: vi.fn(async () => {
      order.push('job-wait'); await job.promise; order.push('job-done');
    }) };
    const module = await Test.createTestingModule({ controllers: [WorkController], providers: [
      { provide: 'db', useValue: db },
      { provide: DeadlineScheduler, useValue: scheduler },
    ] }).compile();
    vi.spyOn(module.get(WorkController), 'work').mockImplementation(async () => {
      order.push('http-start'); await http.promise; order.push('http-done'); return { ok: true };
    });
    const app = module.createNestApplication();
    await bootstrap(async () => app, signals);
    const call = request(app.getHttpServer()).get('/work');
    const response = call.then((value) => value);
    for (let i = 0; i < 30 && !order.includes('http-start'); i++) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toContain('http-start');
    signals.emit('SIGTERM');
    await Promise.resolve();
    expect(db.onApplicationShutdown).not.toHaveBeenCalled();
    job.release();
    http.release();
    expect((await response).status).toBe(200);
    for (let i = 0; i < 30 && !order.includes('db-close'); i++) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order.indexOf('db-close')).toBeGreaterThan(order.indexOf('http-done'));
    expect(order.indexOf('db-close')).toBeGreaterThan(order.indexOf('job-done'));
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });
});
