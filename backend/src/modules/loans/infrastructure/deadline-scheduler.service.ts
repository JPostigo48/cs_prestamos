import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { PrismaService, type DeadlineScope, type DeadlineSignal } from '../../../shared/infrastructure/prisma/prisma.service.js';
import { instantToDate } from '../../../shared/infrastructure/prisma/instant-to-date.js';
import { ReservationRepository } from '../domain/repositories/reservation.repository.js';
import { LoanOverdueSynchronizer, type OverdueWorkCandidate } from './loan-overdue-synchronizer.js';
import { DeadlineHeap, type Deadline } from './deadline-heap.js';
import { loanFailureDiagnostic } from './loan-schema.js';
import { HistoricalLoanConflict } from '../../rules/infrastructure/persistence/prisma/historical-loan-policy.reader.js';
import { RestrictionPolicyConflict } from '../../rules/infrastructure/persistence/prisma/prisma-sanction.repository.js';
import { ReservationNoShowHistoricalConflict } from './integration/reservation-no-show.js';

const PAGE = 100;
const BATCH = 25;
const MAX_DELAY = 2_147_483_647;
const backoff = (attempts: number) => Math.min(300_000, 1_000 * 2 ** Math.min(attempts, 8));

@Injectable()
export class DeadlineScheduler implements OnModuleDestroy {
  private readonly logger = new Logger(DeadlineScheduler.name);
  private readonly heap = new DeadlineHeap();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private wakeAt: number | null = null;
  private drain: Promise<void> | null = null;
  private stopped = false;
  private started = false;
  private unavailable = false;
  /** Estado en memoria para liveness: nunca consulta PostgreSQL. */
  isHealthy(): boolean { return !this.unavailable && !this.stopped; }
  private readonly pending = new Map<string, Deadline | null>();
  private readonly isolated = new Map<string, unknown>();
  private readonly userCursors = new Map<string, string>();
  private readonly scopeCursors = new Map<string, string>();
  private pageInvalidations: Set<string> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly reservations: ReservationRepository,
    private readonly overdue: LoanOverdueSynchronizer,
  ) {
    this.prisma.beforeDisconnect(() => this.onModuleDestroy());
    this.prisma.registerDeadlineSink(this);
  }

  /** Explicitly invoked only after Nest init (Prisma preflight), before HTTP listen. */
  async start(): Promise<void> {
    if (this.started || this.stopped) return;
    const entries: Deadline[] = [];
    const sql = this.prisma.sql.public;
    let after: string | null = null;
    for (;;) {
      let query = sql.reservas.select('id', 'fechaLimiteRecogida')
        .where((r, f) => f.eq(r.estado, 'CONFIRMADA'));
      if (after) query = query.where((r, f) => f.gt(r.id, after!));
      const rows = await this.prisma.client.runtime().query(query.orderBy((r) => r.id, { direction: 'asc' }).limit(PAGE).build());
      if (this.stopped) return;
      for (const row of rows) entries.push({ key: `r:${row.id}`, at: instantToDate(row.fechaLimiteRecogida).getTime() + 1, attempts: 0 });
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1]!.id;
    }
    after = null;
    for (;;) {
      const rows = await this.overdue.workSnapshot(new Date(), PAGE, after);
      if (this.stopped) return;
      for (const row of rows) {
        if (row.problem) this.isolate(`l:${row.loanId}`, row.problem.diagnostic, row.problem);
        else if (row.nextAt) entries.push({ key: `l:${row.loanId}`, at: row.nextAt.getTime(), attempts: 0 });
      }
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1]!.loanId;
    }
    after = null;
    for (;;) {
      let query = sql.sanciones.select('id', 'usuarioId', 'estado', 'fechaInicio', 'fechaFin');
      if (after) query = query.where((r, f) => f.gt(r.id, after!));
      const rows = await this.prisma.client.runtime().query(query.orderBy((r) => r.id, { direction: 'asc' }).limit(PAGE).build());
      if (this.stopped) return;
      for (const row of rows) {
        const start = instantToDate(row.fechaInicio).getTime();
        if (row.estado !== 'ABSUELTA' && row.estado !== 'FINALIZADA' &&
          (!row.fechaFin || instantToDate(row.fechaFin).getTime() > Date.now()) &&
          (!row.fechaFin || instantToDate(row.fechaFin).getTime() > start))
          entries.push({ key: `u:${row.usuarioId}`, at: start, attempts: 0 });
      }
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1]!.id;
    }
    // Reconstruction also covers missed policy changes with nextAt=null.
    after = null;
    for (;;) {
      const rows = await this.overdue.restrictionPage('policy', 'current', PAGE, after);
      if (this.stopped) return;
      for (const row of rows) entries.push({ key: `c:${row.id}`, at: Date.now(), attempts: 0 });
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1]!.id;
    }
    if (this.stopped) return;
    this.heap.replace(entries);
    for (const [key, entry] of this.pending) {
      if (entry) this.heap.set(entry); else this.heap.delete(key);
    }
    this.pending.clear();
    this.started = true;
    this.arm();
    if (this.unavailable) throw new Error('DEADLINE_SCHEDULER_UNAVAILABLE');
  }

  /** Only call after a successful commit; known dates need no read in the HTTP path. */
  reservation(id: string, deadline: Date | null): void {
    this.isolated.delete(`r:${id}`); // Señal explícita de cambio confirmado o reparación.
    this.change(`r:${id}`, deadline && deadline.getTime() + 1);
  }
  loan(id: string, nextAt: Date | null): void { this.change(`l:${id}`, nextAt?.getTime() ?? null); }
  /** A committed policy/episode change must be reconciled even without a known date. */
  refreshLoan(id: string): void { this.change(`l:${id}`, Date.now()); }
  refreshUser(id: string): void { this.queueUser(id); }

  private queueUser(id: string): void {
    this.userCursors.delete(id);
    this.change(`u:${id}`, Date.now());
    this.change(`v:${id}`, Date.now());
  }

  refreshReservation(id: string): void {
    // La relectura genérica no es una reparación: mantener aparcada la reserva aislada.
    if (this.isolated.has(`r:${id}`)) return;
    this.change(`q:${id}`, Date.now());
  }

  refreshScope(kind: DeadlineScope, id: string): void { this.queueScope(kind, id); }

  private queueScope(kind: DeadlineScope, id: string): void {
    const key = `s:${kind}:${id}`;
    this.scopeCursors.delete(key);
    this.change(key, Date.now());
  }

  recoverDeadline(kind: DeadlineSignal, id: string): void {
    // Separate from deadline keys: a later cancellation cannot erase repair.
    // Store only the invalidation, never a possibly stale postcommit payload.
    const key = `x:${kind}:${id}`;
    if (!this.heap.has(key) && !this.pending.has(key)) this.change(key, Date.now() + backoff(0));
  }

  deadlineUnavailable(): void {
    if (this.unavailable) return;
    this.unavailable = true;
    this.logger.error('DEADLINE_SCHEDULER_UNAVAILABLE: restaurar el temporizador y reiniciar ordenadamente para reconstruir desde datos confirmados');
    if (this.timer !== null) {
      try { clearTimeout(this.timer); }
      catch { this.logger.error('DEADLINE_TIMER_CLEAR_FAILURE; las tareas quedan detenidas hasta el reinicio'); }
      this.timer = null;
      this.wakeAt = null;
    }
  }

  private change(key: string, at: number | null): void {
    if (this.stopped || this.unavailable) return;
    const entry = at === null ? null : { key, at, attempts: 0 };
    if (key.startsWith('l:')) this.pageInvalidations?.add(key);
    this.isolated.delete(key);
    if (!this.started) this.pending.set(key, entry);
    else {
      if (entry) this.heap.set(entry); else this.heap.delete(key);
      this.arm();
    }
  }

  private isolate(key: string, diagnostic: string, reason?: unknown): void {
    this.isolated.set(key, reason ?? diagnostic);
    this.logger.error(`DEADLINE_EVENT_ISOLATED:${key}:${diagnostic}; verificar datos y reemitir señal pertinente o reiniciar tras corregirlos`);
  }

  private planLoan(loan: OverdueWorkCandidate): void {
    const key = `l:${loan.loanId}`;
    if (loan.problem) {
      this.heap.delete(key);
      this.isolate(key, loan.problem.diagnostic, loan.problem);
    } else {
      this.isolated.delete(key);
      if (loan.nextAt) this.heap.set({ key, at: loan.nextAt.getTime(), attempts: 0 });
      else this.heap.delete(key);
    }
  }

  private arm(): void {
    if (this.stopped || this.unavailable || this.drain) return;
    const head = this.heap.peek();
    const now = Date.now();
    const at = head ? Math.min(now + MAX_DELAY, head.at) : null;
    if (at === this.wakeAt && this.timer !== null) return;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        this.wakeAt = null;
        if (at === null) return;
        this.timer = setTimeout(() => {
          this.timer = null;
          this.wakeAt = null;
          this.drain = this.run().catch(() => this.deadlineUnavailable())
            .finally(() => { this.drain = null; this.arm(); });
        }, Math.max(0, at - now));
        this.wakeAt = at;
        break;
      } catch {
        if (attempt === 0) this.logger.warn('DEADLINE_TIMER_ARM_FAILURE: reintento único');
        else this.deadlineUnavailable();
      }
    }
    try { this.timer?.unref?.(); }
    catch { this.logger.warn('DEADLINE_TIMER_UNREF_FAILURE: temporizador operativo'); }
  }

  private async run(): Promise<void> {
    for (let i = 0; i < BATCH && !this.stopped && !this.unavailable; i++) {
      const head = this.heap.peek();
      if (!head || head.at > Date.now()) break;
      const task = this.heap.pop()!;
      try {
        const [kind, id] = [task.key.slice(0, 1), task.key.slice(2)];
        if (kind === 'x') {
          const separator = id.indexOf(':');
          const signal = id.slice(0, separator) as DeadlineSignal;
          const eventId = id.slice(separator + 1);
          // Bypass delivery and perform the same persistent rereads as a fresh invalidation.
          if (signal === 'reservation') {
            this.isolated.delete(`r:${eventId}`); // Recuperación postcommit explícita.
            this.change(`q:${eventId}`, Date.now());
          }
          else if (signal === 'loan') this.change(`l:${eventId}`, Date.now());
          else if (signal === 'user') this.queueUser(eventId);
          else this.queueScope(signal, eventId);
        } else if (kind === 'q') {
          const rows = await this.prisma.client.runtime().query(this.prisma.sql.public.reservas
            .select('fechaLimiteRecogida').where((r, f) => f.eq(r.id, id))
            .where((r, f) => f.eq(r.estado, 'CONFIRMADA')).limit(1).build());
          if (!this.heap.has(task.key) && !this.isolated.has(`r:${id}`))
            this.reservation(id, rows[0] ? instantToDate(rows[0].fechaLimiteRecogida) : null);
        } else if (kind === 'c') {
          await this.overdue.reconcileScopedRestriction(id);
        } else if (kind === 's') {
          const separator = id.indexOf(':');
          const scope = id.slice(0, separator) as DeadlineScope;
          const eventId = id.slice(separator + 1);
          const cursor = this.scopeCursors.get(task.key) ?? null;
          const rows = await (scope === 'history' ? this.overdue.confirmationPage(eventId, PAGE, cursor)
            : this.overdue.restrictionPage(scope, eventId, PAGE, cursor));
          if (this.heap.has(task.key)) continue;
          for (const row of rows) this.change(`${scope === 'history' ? 'l' : 'c'}:${row.id}`, Date.now());
          if (rows.length === PAGE) {
            this.scopeCursors.set(task.key, rows[rows.length - 1]!.id);
            this.change(task.key, Date.now());
          } else this.scopeCursors.delete(task.key);
        } else if (kind === 'r') {
          const expired = await this.reservations.expireById(id, new Date());
          if (expired) this.refreshUser(expired.userId);
        }
        else if (kind === 'l') {
          // Reconcile an uncertain previous commit before applying again.
          const current = await this.overdue.workForLoan(id);
          if (this.heap.has(task.key)) continue;
          if (current?.problem) { this.planLoan(current); continue; }
          if (current?.nextAt && current.nextAt.getTime() <= Date.now()) {
            const outcome = await this.overdue.executeLoan(id);
            const next = await this.overdue.workForLoan(id);
            if (this.heap.has(task.key)) continue;
            if (next?.problem) this.planLoan(next);
            else if (next?.nextAt) {
              const stale = next.nextAt.getTime() <= Date.now();
              const attempts = stale && next.nextAt.getTime() === current.nextAt.getTime() ? task.attempts + 1 : 0;
              if (attempts >= 4) { this.isolate(task.key, `THRESHOLD_NO_PROGRESS:${outcome}`); continue; }
              if (stale) this.logger.warn(`Umbral no saldado ${task.key}: ${outcome}`);
              this.heap.set({ key: task.key, at: stale
                ? Date.now() + backoff(task.attempts)
                : next.nextAt.getTime(), attempts });
            }
          } else if (current?.nextAt && !this.heap.has(task.key)) this.heap.set({ key: task.key, at: current.nextAt.getTime(), attempts: 0 });
        } else if (kind === 'u') {
          const observedAt = new Date(Math.max(task.at, Date.now()));
          await this.overdue.reconcileRestriction(id, new Date(task.at));
          const next = await this.overdue.nextRestrictionStart(id, observedAt);
          if (next && !this.heap.has(task.key)) this.heap.set({ key: task.key, at: next.getTime(), attempts: 0 });
        } else if (kind === 'v') {
          // One page per drain unit; a user's large history never monopolizes the loop.
          const invalidated = new Set<string>();
          this.pageInvalidations = invalidated;
          const loans = await this.overdue.workForUser(id, PAGE, this.userCursors.get(id) ?? null)
            .finally(() => { this.pageInvalidations = null; });
          if (this.heap.has(task.key)) continue; // A newer committed signal invalidated this page.
          for (const loan of loans) {
            if (!invalidated.has(`l:${loan.loanId}`)) this.planLoan(loan);
          }
          if (loans.length === PAGE) {
            this.userCursors.set(id, loans[loans.length - 1]!.loanId);
            if (!this.heap.has(task.key)) this.heap.set({ key: task.key, at: Date.now(), attempts: 0 });
          } else {
            this.userCursors.delete(id);
          }
        }
      } catch (error) {
        const status = (error as { status?: number } | null)?.status;
        // 409 can be transient lock contention; never infer permanence from its count.
        if (error instanceof HistoricalLoanConflict || error instanceof RestrictionPolicyConflict ||
          error instanceof ReservationNoShowHistoricalConflict) {
          this.isolate(task.key, error.diagnostic, error);
        } else if (status === 400 || status === 404 || status === 422) {
          this.isolate(task.key, `HTTP_${status}:${loanFailureDiagnostic(error)}`, error);
        } else if (task.key.startsWith('x:') && task.attempts >= 3) {
          this.logger.error(`DEADLINE_RECOVERY_UNAVAILABLE:${task.key}:${loanFailureDiagnostic(error)}`);
          this.deadlineUnavailable();
        } else {
          this.logger.warn(`Reintento ${task.key}: ${loanFailureDiagnostic(error)}`);
          if (!this.heap.has(task.key)) this.heap.set({ ...task, at: Date.now() + backoff(task.attempts), attempts: task.attempts + 1 });
        }
      }
    }
  }

  /** Interrumpe la reconstrucción entre páginas sin esperar I/O en vuelo. */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.wakeAt = null;
  }

  async onModuleDestroy(): Promise<void> {
    this.stop();
    await this.drain;
  }
}
