import 'dotenv/config';
import 'temporal-polyfill/full/global';
import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import postgres from '@prisma/orm-postgres/runtime';
import type { Contract } from '../../../../prisma/contract.d.ts';
import contractJson from '../../../../prisma/contract.json' with { type: 'json' };
import { SchemaCapabilities } from './schema-capabilities.js';

export type DeadlineScope = 'policy' | 'rule' | 'resource' | 'history';
export type DeadlineSignal = 'user' | 'loan' | 'reservation' | DeadlineScope;

export interface CommittedDeadlineSink {
  refreshUser(id: string): void;
  refreshLoan(id: string): void;
  refreshReservation(id: string): void;
  refreshScope(kind: DeadlineScope, id: string): void;
  recoverDeadline(kind: DeadlineSignal, id: string): void;
  deadlineUnavailable(): void;
}

type DeadlineChanges = Map<DeadlineSignal, Set<string>>;

@Injectable()
export class PrismaService implements OnModuleInit, OnApplicationShutdown {
  private readonly deadlineLogger = new Logger(PrismaService.name);
  private readonly shutdownWaiters: Array<() => Promise<void>> = [];
  private deadlineSink: CommittedDeadlineSink | null = null;
  private readonly deadlineChanges = new WeakMap<object, DeadlineChanges>();

  registerDeadlineSink(sink: CommittedDeadlineSink): void { this.deadlineSink = sink; }

  recordDeadline(tx: object, kind: DeadlineSignal, id: string): void {
    let changes = this.deadlineChanges.get(tx);
    if (!changes) {
      changes = new Map();
      this.deadlineChanges.set(tx, changes);
    }
    let ids = changes.get(kind);
    if (!ids) changes.set(kind, ids = new Set());
    ids.add(id);
  }

  publishDeadlines(tx: object): void {
    const changes = this.deadlineChanges.get(tx);
    this.deadlineChanges.delete(tx);
    if (!changes) return;
    const sink = this.deadlineSink;
    for (const [kind, ids] of changes) for (const id of ids) {
      try {
        if (!sink) throw new Error('DEADLINE_SINK_MISSING');
        if (kind === 'user') sink.refreshUser(id);
        else if (kind === 'loan') sink.refreshLoan(id);
        else if (kind === 'reservation') sink.refreshReservation(id);
        else sink.refreshScope(kind, id);
      } catch {
        this.deadlineLogger.error(`DEADLINE_SIGNAL_FAILURE:${kind}:${id}`);
        try {
          if (!sink) throw new Error('DEADLINE_SINK_MISSING');
          sink.recoverDeadline(kind, id);
        } catch {
          // This write is confirmed. Do not pretend it rolled back or replay it.
          this.deadlineLogger.error(`DEADLINE_RECOVERY_UNAVAILABLE:${kind}:${id}; restaurar scheduler y reiniciar para reconstruir desde datos confirmados`);
          try { sink?.deadlineUnavailable(); }
          catch { this.deadlineLogger.error('DEADLINE_SCHEDULER_UNAVAILABLE: no se pudo detener; reiniciar ordenadamente'); }
        }
      }
    }
  }

  discardDeadlines(tx: object): void { this.deadlineChanges.delete(tx); }

  beforeDisconnect(waiter: () => Promise<void>): void {
    this.shutdownWaiters.push(waiter);
  }
  readonly client = postgres<Contract>({
    contractJson,
    url: process.env.DATABASE_URL!,
  });

  readonly schemaCapabilities = new SchemaCapabilities(this.client);

  get orm() {
    return this.client.orm;
  }

  get sql() {
    return this.client.sql;
  }

  get enums() {
    return this.client.enums;
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.client.connect();
    } catch {
      // Never expose the driver message, SQL or URL on a failed connection.
      throw new Error('SCHEMA_PREFLIGHT_CONNECTION_UNAVAILABLE');
    }
    await this.assertSchemaReady();
  }

  /** Reusable startup gate for future background workers. */
  async assertSchemaReady(): Promise<void> {
    await this.schemaCapabilities.preflight();
  }

  /** Nest disposes the HTTP adapter after module-destroy and before this hook. */
  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.shutdownWaiters.map((waiter) => waiter()));
    await this.client.close();
  }
}

/** Only the owner of the outer transaction can release its deadline signals. */
export async function committedDeadlineTransaction<T>(
  prisma: PrismaService,
  work: (tx: Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>) => Promise<T>,
): Promise<T> {
  let runtime: object | undefined;
  let result: T;
  try {
    result = await prisma.client.transaction((tx) => { runtime = tx; return work(tx); });
  } catch (error) {
    if (runtime) prisma.discardDeadlines?.(runtime);
    throw error;
  }
  if (runtime) prisma.publishDeadlines?.(runtime);
  return result;
}
