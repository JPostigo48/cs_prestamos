import { lockPublishedLoanPolicy } from '../../../../../shared/infrastructure/prisma/lock-loan-inventory.js';
import { PrismaTermsRepository } from '../../../../rules/infrastructure/persistence/prisma/prisma-terms.repository.js';
import { OfficialPolicyContext } from '../../integration/official-policy-context.js';
import type { RulesTransaction } from '../../../../rules/infrastructure/persistence/prisma/historical-loan-policy.reader.js';
import { copyTrustAllowed } from '../../integration/loan-trust-access.js';
import { releaseReservedCopy } from '../../integration/release-reserved-copy.js';
import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  HttpException,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import { Temporal } from 'temporal-polyfill/full';
import { param } from '@prisma/orm-postgres/relational-core/expression';
import { PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import {
  instantToDate,
  nullableInstantToDate,
} from '../../../../../shared/infrastructure/prisma/instant-to-date.js';
import { LoanStatus, type Loan } from '../../../domain/entities/loan.js';
import type { Reservation } from '../../../domain/entities/reservation.js';
import {
  ReservationRepository,
  type CancelReservationData,
  type CreateReservationData,
} from '../../../domain/repositories/reservation.repository.js';
import type {
  Page,
  ReservationsQuery,
} from '../../../domain/repositories/loan-queries.js';
import {
  captureLoanConfiguration,
  assertActiveInventory,
} from '../../integration/capture-loan-configuration.js';
import { LoanOverdueSynchronizer } from '../../loan-overdue-synchronizer.js';
import { readReservationSettings } from '../../../../system/infrastructure/prisma-reservation-settings.repository.js';
import {
  calculatePickupDeadline,
  INSTITUTION_TIME_ZONE,
} from '../../../../system/domain/reservation-settings.js';
import { registerReservationNoShow } from '../../integration/reservation-no-show.js';
import { LoanJobMonitor } from '../../loan-job-monitor.js';
import { SchemaCapabilityUnavailableException } from '../../../../../shared/infrastructure/prisma/schema-capabilities.js';
import { assertLoanSchema, loanFailureDiagnostic, scopedLoanTransaction, SANCTION_OPERATION_SCHEMA } from '../../loan-schema.js';
import { lockCirculationScope, lockCirculationUser } from '../../integration/loan-operation-scope.js';
import { readInstitutionalBlock } from '../../../../users/infrastructure/persistence/prisma/institutional-block.js';
import { lockLoanAdministration, LoanScopeChangedError } from '../../../../../shared/infrastructure/prisma/lock-granular-loan-scope.js';

class PendingCopyExpiry extends Error {
  constructor(readonly reservationId: string) { super('Vencimiento de otra reserva antes de reservar.'); }
}

@Injectable()
export class PrismaReservationRepository implements ReservationRepository {
  private expiryAfter: string | null = null;
  private expiryTraversalFailed = false;
  private readonly logger = new Logger(PrismaReservationRepository.name);
  private readonly expiryMonitor = LoanJobMonitor.forOwner(this, this.logger);
  constructor(private readonly prisma: PrismaService) {}

  private async operationEligibility(
    tx: RulesTransaction,
    userId: string,
    copyId: string,
    policies?: OfficialPolicyContext,
  ) {
    await lockPublishedLoanPolicy(this.prisma, tx);
    if (
      !(policies ? await policies.hasAccepted(userId) : await new PrismaTermsRepository(this.prisma)
        .forTransaction(tx)
        .hasAcceptedCurrentVersion(userId))
    )
      return new ConflictException('Debe aceptar los términos vigentes.');
    try {
      const allowed = await copyTrustAllowed(this.prisma, tx, userId, copyId, undefined, policies);
      if (allowed === null)
        return new ConflictException(
          'No se pudo verificar la política de acceso de esta categoría. Contacta con el personal.',
        );
      if (!allowed)
        return new ConflictException(
          'La confianza no autoriza esta categoría.',
        );
    } catch (error) {
      if (error instanceof HttpException) return error;
      throw error;
    }
    return null;
  }

  private get overdue() {
    return new LoanOverdueSynchronizer(this.prisma);
  }

  private runtime() {
    return this.prisma.client.runtime();
  }

  private instant(value: Date) {
    return Temporal.Instant.from(value.toISOString());
  }

  private map(row: any, loanId: string | null = null): Reservation {
    return {
      id: row.id,
      userId: row.usuarioId,
      copyId: row.ejemplarId,
      requestedAt: instantToDate(row.fechaSolicitada),
      pickupDeadline: instantToDate(row.fechaLimiteRecogida),
      loanDurationHours: row.duracionPrestamoHoras,
      pickedUpAt: nullableInstantToDate(row.fechaRecogida),
      cancelledAt: nullableInstantToDate(row.fechaCancelacion),
      status: row.estado,
      cancellationReason: row.motivoCancelacion,
      loanId,
      configurationSnapshot: row.configurationSnapshot ?? null,
    };
  }

  private select() {
    return this.prisma.sql.public.reservas.select(
      'id',
      'usuarioId',
      'ejemplarId',
      'fechaSolicitada',
      'fechaLimiteRecogida',
      'duracionPrestamoHoras',
      'fechaRecogida',
      'fechaCancelacion',
      'estado',
      'motivoCancelacion',
      'configurationSnapshot',
      'createdAt',
    );
  }

  async findMany(query: ReservationsQuery, staff = false): Promise<Page<Reservation>> {
    // Los listados son lecturas: la reconciliación la realizan el job o una operación focal.
    const filter = () => {
      const base = this.select();
      // Predicados aplicados antes de paginar y antes del conteo.
      return base.where((row, f) =>
        f.and(
          ...(query.userId ? [f.eq(row.usuarioId, query.userId)] : []),
          ...(query.copyId ? [f.eq(row.ejemplarId, query.copyId)] : []),
          ...(query.status ? [f.eq(row.estado, query.status)] : []),
        ),
      );
    };
    const counts = await this.runtime().query(
      this.prisma.sql.public.reservas
        .select((_r, f) => ({ total: f.count() }))
        .where((r, f) =>
          f.and(
            ...(query.userId ? [f.eq(r.usuarioId, query.userId)] : []),
            ...(query.copyId ? [f.eq(r.ejemplarId, query.copyId)] : []),
            ...(query.status ? [f.eq(r.estado, query.status)] : []),
          ),
        )
        .build(),
    );
    const rows = await this.runtime().query(
      filter()
        .orderBy((r) => r.fechaSolicitada, { direction: 'desc' })
        .orderBy((r) => r.id, { direction: 'asc' })
        .limit(query.limit)
        .offset((query.page - 1) * query.limit)
        .build(),
    );
    const loans = rows.length ? await this.runtime().query(
      this.prisma.sql.public.prestamos.select('id', 'reservaId')
        .where((r, f) => f.in(r.reservaId, rows.map((row) => row.id)))
        .build(),
    ) : [];
    const loanByReservation = new Map(loans.map((loan) => [loan.reservaId, loan.id]));
    const items = rows.map((row) => this.map(row, loanByReservation.get(row.id) ?? null));
    if (staff && rows.length) {
      // Proyectar solo la página autorizada: cuatro consultas fijas, nunca una por titular/ejemplar.
      const copies = await this.runtime().query(this.prisma.sql.public.ejemplares.select('id', 'recursoId')
        .where((r, f) => f.in(r.id, [...new Set(rows.map(row => row.ejemplarId))])).build());
      const resources = copies.length ? await this.runtime().query(this.prisma.sql.public.recursos.select('id', 'categoriaId')
        .where((r, f) => f.in(r.id, [...new Set(copies.map(copy => copy.recursoId))])).build()) : [];
      const categories = resources.length ? await this.runtime().query(this.prisma.sql.public.categorias_recurso.select('id', 'nombre')
        .where((r, f) => f.in(r.id, [...new Set(resources.map(resource => resource.categoriaId))])).build()) : [];
      const audits = await this.runtime().query<{ usuarioId: string; accion: string }>(this.prisma.client.raw.sql`
        SELECT DISTINCT ON ("usuarioId") "usuarioId"::text AS "usuarioId", accion
        FROM public.auditorias_usuario
        WHERE "usuarioId" = ANY(ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(${param(JSON.stringify([...new Set(rows.map(row => row.usuarioId))]), { codecId: 'pg/text@1' })}::jsonb)))
          AND accion IN ('BLOQUEO_INSTITUCIONAL_APLICADO', 'BLOQUEO_INSTITUCIONAL_LEVANTADO')
        ORDER BY "usuarioId", fecha DESC
      `.returnsRow({ usuarioId: 'pg/text@1', accion: 'pg/text@1' }).build());
      const resourceByCopy = new Map(copies.map(copy => [copy.id, copy.recursoId]));
      const categoryByResource = new Map(resources.map(resource => [resource.id, resource.categoriaId]));
      const nameByCategory = new Map(categories.map(category => [category.id, category.nombre]));
      const blockedByUser = new Map<string, boolean>();
      for (const audit of audits) if (audit.usuarioId && !blockedByUser.has(audit.usuarioId))
        blockedByUser.set(audit.usuarioId, audit.accion === 'BLOQUEO_INSTITUCIONAL_APLICADO');
      for (const item of items) {
        const categoryId = categoryByResource.get(resourceByCopy.get(item.copyId) ?? '');
        item.categoryName = categoryId ? nameByCategory.get(categoryId) ?? null : null;
        item.institutionalBlocked = blockedByUser.get(item.userId) ?? false;
      }
    }
    return {
      items,
      total: Number(counts[0]?.total ?? 0),
      page: query.page,
      limit: query.limit,
    };
  }

  async hasOpenReservationOrLoan(userId: string): Promise<boolean> {
    await this.expireForUser(userId, new Date());
    const reservations = await this.runtime().query(
      this.prisma.sql.public.reservas
        .select('id')
        .where((row, fns) => fns.eq(row.usuarioId, userId))
        .where((row, fns) => fns.eq(row.estado, 'CONFIRMADA'))
        .limit(1)
        .build(),
    );
    if (reservations[0]) return true;
    const loans = await this.runtime().query(
      this.prisma.sql.public.prestamos
        .select('id')
        .where((row, fns) => fns.eq(row.usuarioId, userId))
        .where((row, fns) => fns.eq(row.estado, 'ACTIVO'))
        .limit(1)
        .build(),
    );
    return Boolean(loans[0]);
  }

  async create(data: CreateReservationData): Promise<Reservation> {
    await assertLoanSchema(this.prisma, SANCTION_OPERATION_SCHEMA, 'reservations.create');
    // Primero resolver la reserva anterior del ejemplar, incluso si es de otro titular.
    // No reevaluar a B si no hay ninguna candidata vencida.
    await this.expireForCopy(data.copyId, new Date());
    await this.expireForUser(data.userId, new Date());
    for (let copyAttempt = 0; copyAttempt < 3; copyAttempt++) try {
      const rows = await scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'reservations.create', async (tx) => {
        await lockLoanAdministration(this.prisma, tx, 'shared');
        await lockPublishedLoanPolicy(this.prisma, tx);
        const policies = new OfficialPolicyContext(this.prisma, tx);
        // Todos los tipos de usuario se serializan con la baja administrativa.
        const users = await tx.query(
          this.prisma.sql.public.usuarios
            .update({ id: data.userId })
            .where((row, fns) => fns.eq(row.id, data.userId))
            .returning('id', 'tipoUsuario', 'vinculacionVigente')
            .build(),
        );
        if (!users[0])
          return { error: new ConflictException('El usuario no es elegible para préstamos.') };
        await lockCirculationScope(this.prisma, tx, data.userId, [data.copyId]);
        // Nunca procesar la B vencida reteniendo el lock de A. Descubrirla
        // bajo el scope de A, abortar y resolverla en una UoW independiente.
        const occupying = await tx.query(this.prisma.sql.public.reservas
          .select('id', 'fechaLimiteRecogida').where((r, f) => f.eq(r.ejemplarId, data.copyId))
          .where((r, f) => f.eq(r.estado, 'CONFIRMADA')).build());
        const due = occupying.find(r => instantToDate(r.fechaLimiteRecogida) < new Date());
        if (due) throw new PendingCopyExpiry(due.id);
        const eligibilityError = await this.overdue.recheckLocked(
          tx,
          data.userId,
        );
        if (eligibilityError) return { error: eligibilityError };
        if (users[0].vinculacionVigente !== true)
          return { error: new ConflictException('El usuario no es elegible para préstamos.') };
        if ((await readInstitutionalBlock(this.prisma, tx, data.userId)).blocked)
          return { error: new ConflictException('El titular tiene un bloqueo institucional vigente.') };
        const operationError = await this.operationEligibility(
          tx,
          data.userId,
          data.copyId,
          policies,
        );
        if (operationError) return { error: operationError };
        // El tipo autoritativo proviene de la fila bloqueada, no del llamador.
        if (users[0].tipoUsuario === 'ESTUDIANTE') {
          const reservations = await tx.query(
            this.prisma.sql.public.reservas
              .select('id')
              .where((row, fns) => fns.eq(row.usuarioId, data.userId))
              .where((row, fns) => fns.eq(row.estado, 'CONFIRMADA'))
              .limit(1)
              .build(),
          );
          const loans = await tx.query(
            this.prisma.sql.public.prestamos
              .select('id')
              .where((row, fns) => fns.eq(row.usuarioId, data.userId))
              .where((row, fns) => fns.eq(row.estado, 'ACTIVO'))
              .limit(1)
              .build(),
          );
          if (reservations[0] || loans[0]) {
            return {
              error: new ConflictException(
                'El estudiante ya tiene una operación abierta.',
              ),
            };
          }
        }
        const copies = await tx.query(
          this.prisma.sql.public.ejemplares
            .select('id')
            .where((row, fns) => fns.eq(row.id, data.copyId))
            .where((row, fns) => fns.eq(row.estado, 'DISPONIBLE'))
            .where((row, fns) => fns.eq(row.condicionFisica, 'APTO'))
            .where((row, fns) => fns.eq(row.habilitado, true))
            .build(),
        );
        if (!copies[0])
          return {
            error: new ConflictException('El ejemplar no está disponible.'),
          };
        let snapshot: Awaited<ReturnType<typeof captureLoanConfiguration>>;
        try {
          snapshot = await captureLoanConfiguration(
            this.prisma,
            tx,
            data.copyId,
            policies,
          );
        } catch (error) {
          if (error instanceof HttpException) return { error };
          throw error;
        }
        const settings = await readReservationSettings(this.prisma, tx, 'share');
        const pickupDeadline = calculatePickupDeadline(
          data.requestedAt,
          settings,
        );
        await tx.query(
          this.prisma.sql.public.ejemplares
            .update({ estado: 'RESERVADO' })
            .where((r, f) => f.eq(r.id, data.copyId))
            .build(),
        );
        const reservations = await tx.query(
          this.prisma.sql.public.reservas
            .insert([
              {
                usuarioId: data.userId,
                ejemplarId: data.copyId,
                fechaSolicitada: this.instant(data.requestedAt),
                fechaLimiteRecogida: this.instant(pickupDeadline),
                duracionPrestamoHoras: snapshot.policy.effectiveDurationHours,
                configurationSnapshot: {
                  ...snapshot,
                  reservationSettings: {
                    version: settings.version,
                    pickupWaitMinutes: settings.pickupWaitMinutes,
                    weeklySchedule:
                      settings.weeklySchedule?.map((d) => ({
                        ...d,
                        intervals: d.intervals.map((i) => ({ ...i })),
                      })) ?? null,
                    timeZone: INSTITUTION_TIME_ZONE,
                  },
                  policy: { ...snapshot.policy },
                  accessories: snapshot.accessories.map((a) => ({ ...a })),
                },
                estado: 'CONFIRMADA',
                updatedAt: this.instant(new Date()),
              },
            ])
            .returning(
              'id',
              'usuarioId',
              'ejemplarId',
              'fechaSolicitada',
              'fechaLimiteRecogida',
              'duracionPrestamoHoras',
              'fechaRecogida',
              'fechaCancelacion',
              'estado',
              'motivoCancelacion',
              'configurationSnapshot',
            )
            .build(),
        );
        if (!reservations[0])
          throw new InternalServerErrorException(
            'No se pudo crear la reserva.',
          );
        this.prisma.recordDeadline?.(tx, 'reservation', reservations[0].id);
        return reservations[0];
      });
      if ('error' in rows) throw rows.error;
      return this.map(rows);
    } catch (error) {
      if (error instanceof PendingCopyExpiry) {
        await this.expireById(error.reservationId, new Date());
        continue;
      }
      if (error instanceof HttpException) throw error;
      const diagnostic = loanFailureDiagnostic(error);
      this.logger.error(`reservations.create: ${diagnostic}`);
      if (diagnostic === 'CONNECTION_UNAVAILABLE')
        throw new ServiceUnavailableException('La conexión con la base de datos no está disponible.');
      throw new InternalServerErrorException('No se pudo confirmar la reserva. Consulta tus reservas antes de volver a intentar.');
    }
    throw new ServiceUnavailableException('El ejemplar cambió durante el vencimiento; reintente la reserva.');
  }

  async findById(reservationId: string): Promise<Reservation | null> {
    const rows = await this.runtime().query(
      this.select()
        .where((row, fns) => fns.eq(row.id, reservationId))
        .limit(1)
        .build(),
    );
    if (!rows[0]) return null;
    const loans = await this.runtime().query(
      this.prisma.sql.public.prestamos
        .select('id')
        .where((row, fns) => fns.eq(row.reservaId, reservationId))
        .limit(1)
        .build(),
    );
    return this.map(rows[0], loans[0]?.id ?? null);
  }

  async pickup(
    reservationId: string,
    pickedUpAt: Date,
  ): Promise<{ reservation: Reservation; loan: Loan }> {
    await assertLoanSchema(this.prisma, SANCTION_OPERATION_SCHEMA, 'reservations.pickup');
    await this.expireById(reservationId, new Date());
    const result = await scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'reservations.pickup', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      await lockPublishedLoanPolicy(this.prisma, tx);
      const policies = new OfficialPolicyContext(this.prisma, tx);
      const reservations = await tx.query(
        this.select()
          .where((row, fns) => fns.eq(row.id, reservationId))
          .limit(1)
          .build(),
      );
      let reservation = reservations[0];
      if (!reservation)
        throw new ConflictException('La reserva no existe.');
      if (reservation.estado !== 'CONFIRMADA')
        throw new ConflictException(reservation.estado === 'VENCIDA'
          ? 'La ventana de recogida venció.'
          : 'La reserva ya no está disponible para recogida.');
      if (!(await lockCirculationUser(this.prisma, tx, reservation.usuarioId)))
        return { error: new ConflictException('El usuario no es elegible para préstamos.') };
      await lockCirculationScope(this.prisma, tx, reservation.usuarioId, [reservation.ejemplarId]);
      const current = (await tx.query(this.select().where((r, f) => f.eq(r.id, reservationId)).limit(1).build()))[0];
      if (!current || current.usuarioId !== reservation.usuarioId || current.ejemplarId !== reservation.ejemplarId)
        throw new LoanScopeChangedError();
      if (current.estado !== 'CONFIRMADA')
        throw new ConflictException('La reserva ya no está disponible para recogida.');
      reservation = current;
      const users = await tx.query(
        this.prisma.sql.public.usuarios
          .update({ id: reservation.usuarioId })
          .where((r, f) => f.eq(r.id, reservation.usuarioId))
          .returning('id', 'tipoUsuario', 'vinculacionVigente')
          .build(),
      );
      if (!users[0])
        return { error: new ConflictException('El usuario no es elegible para préstamos.') };
      const eligibilityError = await this.overdue.recheckLocked(
        tx,
        reservation.usuarioId,
      );
      if (eligibilityError) return { error: eligibilityError };
      // El reloj se vuelve a capturar bajo el bloqueo del titular. El UPDATE
      // condicional en expireLocked revalida estado y vencimiento en la misma tx.
      if (instantToDate(reservation.fechaLimiteRecogida) < new Date()) {
        const expired = await this.expireLocked(tx, reservation, new Date());
        return { error: new ConflictException(expired ? 'La ventana de recogida venció.' : 'La reserva ya fue procesada.') };
      }
      if (users[0].vinculacionVigente !== true)
        return { error: new ConflictException('El usuario no es elegible para préstamos.') };
      if ((await readInstitutionalBlock(this.prisma, tx, reservation.usuarioId)).blocked)
        return { error: new ConflictException('El titular tiene un bloqueo institucional vigente; no se puede entregar la reserva.') };
      const operationError = await this.operationEligibility(
        tx,
        reservation.usuarioId,
        reservation.ejemplarId,
        policies,
      );
      if (operationError) return { error: operationError };
      // Bloquear TODAS las filas que pueden causar espera antes de capturar el reloj.
      const locked = await tx.query(
        this.prisma.sql.public.reservas
          .update({ id: reservationId })
          .where((r, f) => f.eq(r.id, reservationId))
          .where((r, f) => f.eq(r.estado, 'CONFIRMADA'))
          .returning('id')
          .build(),
      );
      if (!locked[0])
        return { error: new ConflictException('La reserva ya fue procesada.') };
      await tx.query(
        this.prisma.sql.public.ejemplares
          .select('id')
          .where((r, f) => f.eq(r.id, reservation.ejemplarId))
          .build(),
      );
      try {
        await assertActiveInventory(this.prisma, tx, reservation.ejemplarId);
      } catch (error) {
        if (error instanceof HttpException) return { error };
        throw error;
      }
      pickedUpAt = new Date();
      if (pickedUpAt > instantToDate(reservation.fechaLimiteRecogida)) {
        await this.expireLocked(tx, reservation, pickedUpAt);
        return {
          error: new ConflictException('La ventana de recogida venció.'),
        };
      }
      if (pickedUpAt < instantToDate(reservation.fechaSolicitada))
        return {
          error: new ConflictException(
            'Todavía no comienza la ventana de recogida.',
          ),
        };
      if (users[0].tipoUsuario === 'ESTUDIANTE') {
        const loans = await tx.query(
          this.prisma.sql.public.prestamos
            .select('id')
            .where((r, f) => f.eq(r.usuarioId, reservation.usuarioId))
            .where((r, f) => f.eq(r.estado, 'ACTIVO'))
            .limit(1)
            .build(),
        );
        const others = await tx.query(
          this.prisma.sql.public.reservas
            .select('id')
            .where((r, f) => f.eq(r.usuarioId, reservation.usuarioId))
            .where((r, f) => f.eq(r.estado, 'CONFIRMADA'))
            .where((r, f) => f.ne(r.id, reservationId))
            .limit(1)
            .build(),
        );
        if (loans[0] || others[0])
          return {
            error: new ConflictException(
              'El estudiante ya tiene otra operación abierta.',
            ),
          };
      }
      const updated = await tx.query(
        this.prisma.sql.public.reservas
          .update({
            estado: 'RECOGIDA',
            fechaRecogida: this.instant(pickedUpAt),
          })
          .where((row, fns) => fns.eq(row.id, reservationId))
          .where((row, fns) => fns.eq(row.estado, 'CONFIRMADA'))
          .where((row, fns) =>
            fns.gte(row.fechaLimiteRecogida, this.instant(pickedUpAt)),
          )
          .where((row, fns) =>
            fns.lte(row.fechaSolicitada, this.instant(pickedUpAt)),
          )
          .returning(
            'id',
            'usuarioId',
            'ejemplarId',
            'fechaSolicitada',
            'fechaLimiteRecogida',
            'duracionPrestamoHoras',
            'fechaRecogida',
            'fechaCancelacion',
            'estado',
            'motivoCancelacion',
            'configurationSnapshot',
          )
          .build(),
      );
      if (!updated[0])
        throw new ConflictException('La reserva ya fue procesada.');
      const copies = await tx.query(
        this.prisma.sql.public.ejemplares
          .update({ estado: 'PRESTADO' })
          .where((row, fns) => fns.eq(row.id, reservation.ejemplarId))
          .where((row, fns) => fns.eq(row.estado, 'RESERVADO'))
          .where((row, fns) => fns.eq(row.condicionFisica, 'APTO'))
          .where((row, fns) => fns.eq(row.habilitado, true))
          .returning('id')
          .build(),
      );
      if (!copies[0])
        throw new ConflictException('El ejemplar ya no está reservado.');
      const loans = await tx.query(
        this.prisma.sql.public.prestamos
          .insert([
            {
              usuarioId: reservation.usuarioId,
              ejemplarId: reservation.ejemplarId,
              reservaId: reservationId,
              configurationSnapshot: reservation.configurationSnapshot ?? null,
              fechaInicio: this.instant(pickedUpAt),
              fechaFin: this.instant(
                new Date(
                  pickedUpAt.getTime() +
                    reservation.duracionPrestamoHoras * 60 * 60 * 1000,
                ),
              ),
              estado: 'ACTIVO',
              updatedAt: this.instant(new Date()),
            },
          ])
          .returning(
            'id',
            'usuarioId',
            'ejemplarId',
            'reservaId',
            'fechaInicio',
            'fechaFin',
            'estado',
            'configurationSnapshot',
          )
          .build(),
      );
      if (!loans[0])
        throw new InternalServerErrorException('No se pudo crear el préstamo.');
      this.prisma.recordDeadline?.(tx, 'reservation', reservationId);
      this.prisma.recordDeadline?.(tx, 'loan', loans[0].id);
      return {
        reservation: this.map(updated[0], loans[0].id),
        loan: {
          id: loans[0].id,
          userId: loans[0].usuarioId,
          copyId: loans[0].ejemplarId,
          startsAt: instantToDate(loans[0].fechaInicio),
          endsAt: instantToDate(loans[0].fechaFin),
          status: loans[0].estado as LoanStatus,
          return: null,
          configurationSnapshot:
            (reservation.configurationSnapshot as Loan['configurationSnapshot']) ??
            null,
          returnChecklist: null,
        },
      };
    });
    if ('error' in result) throw result.error;
    return result;
  }

  async cancel(data: CancelReservationData): Promise<Reservation> {
    const result = await scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'reservations.cancel', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      const initial = (
        await tx.query(
          this.select()
            .where((r, f) => f.eq(r.id, data.reservationId))
            .limit(1)
            .build(),
        )
      )[0];
      if (!initial)
        throw new ConflictException('La reserva ya no puede cancelarse.');
      if (initial.usuarioId !== data.userId)
        return { error: new ConflictException('La reserva no pertenece al usuario autenticado.') };
      await this.overdue.lockUser(tx, initial.usuarioId);
      await lockCirculationScope(this.prisma, tx, initial.usuarioId, [initial.ejemplarId]);
      const current = (await tx.query(this.select().where((r, f) => f.eq(r.id, data.reservationId)).limit(1).build()))[0];
      if (!current || current.usuarioId !== initial.usuarioId || current.ejemplarId !== initial.ejemplarId)
        throw new LoanScopeChangedError();
      const eligibilityError = await this.overdue.recheckLocked(
        tx,
        initial.usuarioId,
      );
      // Una restricción propia puede cancelar la reserva sin fabricar no-show.
      if (eligibilityError) return { error: eligibilityError };
      const locked = (
        await tx.query(
          this.prisma.sql.public.reservas
            .update({ id: initial.id })
            .where((r, f) => f.eq(r.id, initial.id))
            .where((r, f) => f.eq(r.estado, 'CONFIRMADA'))
            .returning('id', 'usuarioId', 'ejemplarId', 'fechaLimiteRecogida')
            .build(),
        )
      )[0];
      if (!locked)
        return {
          error: new ConflictException('La reserva ya no puede cancelarse.'),
        };
      await tx.query(
        this.prisma.sql.public.ejemplares
          .select('id')
          .where((r, f) => f.eq(r.id, locked.ejemplarId))
          .build(),
      );
      data = { ...data, cancelledAt: new Date() };
      if (data.cancelledAt > instantToDate(locked.fechaLimiteRecogida)) {
        await this.expireLocked(tx, initial, data.cancelledAt);
        return {
          error: new ConflictException('La ventana de recogida venció.'),
        };
      }
      const rows = await tx.query(
        this.prisma.sql.public.reservas
          .update({
            estado: 'CANCELADA',
            fechaCancelacion: this.instant(data.cancelledAt),
            motivoCancelacion: data.reason?.trim() || null,
          })
          .where((row, fns) => fns.eq(row.id, data.reservationId))
          .where((row, fns) => fns.eq(row.estado, 'CONFIRMADA'))
          .where((row, fns) =>
            fns.gte(row.fechaLimiteRecogida, this.instant(data.cancelledAt)),
          )
          .returning(
            'id',
            'usuarioId',
            'ejemplarId',
            'fechaSolicitada',
            'fechaLimiteRecogida',
            'duracionPrestamoHoras',
            'fechaRecogida',
            'fechaCancelacion',
            'estado',
            'motivoCancelacion',
            'configurationSnapshot',
          )
          .build(),
      );
      if (!rows[0])
        throw new ConflictException('La reserva ya no puede cancelarse.');
      await releaseReservedCopy(this.prisma, tx, rows[0].ejemplarId);
      this.prisma.recordDeadline?.(tx, 'reservation', rows[0].id);
      return this.map(rows[0]);
    });
    if ('error' in result) throw result.error;
    return result;
  }

  async expire(at: Date): Promise<Reservation[]> {
    try {
      await assertLoanSchema(this.prisma, SANCTION_OPERATION_SCHEMA, 'reservations.expire');
      let query = this.select()
        .where((r, f) => f.eq(r.estado, 'CONFIRMADA'))
        .where((r, f) => f.lt(r.fechaLimiteRecogida, this.instant(at)));
      if (this.expiryAfter)
        query = query.where((r, f) => f.gt(r.id, this.expiryAfter!));
      const candidates = await this.runtime().query(
        query
          .orderBy((r) => r.id, { direction: 'asc' })
          .limit(100)
          .build(),
      );
      const expired: Reservation[] = [];
      for (const candidate of candidates) {
        // Avanzar incluso si la unidad no tiene política resoluble. Se reintenta
        // en la siguiente vuelta del cursor, nunca ocupa permanentemente el lote.
        this.expiryAfter = candidate.id;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            // Confirmar consecuencias antes de reclamar VENCIDA: nunca fabricar no-show
            // para una reserva que el motor debía cancelar.
            const result = await this.expireById(candidate.id, at);
            if (result) expired.push(result);
            break;
          } catch (error) {
            if (error instanceof SchemaCapabilityUnavailableException) throw error;
            if (attempt === 1) {
              this.expiryTraversalFailed = true;
              this.expiryMonitor.failed(error);
            }
          }
        }
      }
      const completed = candidates.length < 100;
      if (completed) this.expiryAfter = null;
      if (completed && !this.expiryTraversalFailed) this.expiryMonitor.ready();
      // A clean tail cannot recover a failed traversal; start fresh next time.
      if (completed) this.expiryTraversalFailed = false;
      return expired;
    } catch (error) {
      if (this.expiryAfter !== null) this.expiryTraversalFailed = true;
      this.expiryMonitor.failed(error);
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException(
        'No se pudo consultar el vencimiento. Reintente más tarde.',
        { cause: error },
      );
    }
  }

  private async expireForUser(userId: string, at: Date): Promise<void> {
    await this.expireMatching(at, 'usuarioId', userId);
  }

  private async expireForCopy(copyId: string, at: Date): Promise<void> {
    await this.expireMatching(at, 'ejemplarId', copyId);
  }

  private async expireMatching(
    at: Date,
    field: 'usuarioId' | 'ejemplarId',
    id: string,
  ): Promise<void> {
    // Releer después de cada unidad: una sanción puede cancelar otras reservas.
    // El cursor evita repetir una candidata que dejó de ser procesable.
    let after: string | null = null;
    while (true) {
      let query = this.prisma.sql.public.reservas.select('id')
        .where((r, f) => f.eq(r.estado, 'CONFIRMADA'))
        .where((r, f) => f.lt(r.fechaLimiteRecogida, this.instant(at)))
        .where((r, f) => f.eq(r[field], id));
      if (after) query = query.where((r, f) => f.gt(r.id, after!));
      const rows = await this.runtime().query(
        query.orderBy((r) => r.id, { direction: 'asc' }).limit(1).build(),
      );
      if (!rows[0]) return;
      after = rows[0].id;
      await this.expireById(after, at);
    }
  }

  /** Unidad portable para el futuro scheduler. No barre ni ignora fallos de auditoría. */
  async expireById(reservationId: string, at: Date): Promise<Reservation | null> {
    const candidate = (
      await this.runtime().query(
        this.prisma.sql.public.reservas.select('id', 'usuarioId')
          .where((r, f) => f.eq(r.id, reservationId))
          .where((r, f) => f.eq(r.estado, 'CONFIRMADA'))
          .where((r, f) => f.lt(r.fechaLimiteRecogida, this.instant(at)))
          .limit(1).build(),
      )
    )[0];
    if (!candidate) return null;
    const result = await scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'reservations.expire', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      const snapshot = (await tx.query(this.select().where((r, f) => f.eq(r.id, reservationId)).limit(1).build()))[0];
      if (!snapshot || snapshot.estado !== 'CONFIRMADA' ||
          instantToDate(snapshot.fechaLimiteRecogida) >= at) return { error: null, expired: null };
      if (snapshot.usuarioId !== candidate.usuarioId) throw new LoanScopeChangedError();
      const users = await tx.query(
        this.prisma.sql.public.usuarios.update({ id: candidate.usuarioId })
          .where((r, f) => f.eq(r.id, candidate.usuarioId))
          .returning('id').build(),
      );
      if (!users[0])
        throw new ServiceUnavailableException('No se pudo bloquear el titular de la reserva.');
      await lockCirculationScope(this.prisma, tx, candidate.usuarioId, [snapshot.ejemplarId]);
      const current = (await tx.query(this.select().where((r, f) => f.eq(r.id, reservationId)).limit(1).build()))[0];
      if (!current || current.usuarioId !== candidate.usuarioId || current.ejemplarId !== snapshot.ejemplarId)
        throw new LoanScopeChangedError();
      const eligibilityError = await this.overdue.recheckLocked(tx, candidate.usuarioId);
      if (eligibilityError) return { error: eligibilityError, expired: null };
      return { error: null, expired: await this.expireLocked(tx, candidate, at) };
    });
    if (result.error) {
      // Una sanción propia puede cancelar B antes de producir no-show; A puede
      // competir solo si B dejó de estar CONFIRMADA. Un 503 nunca habilita A.
      if (!(result.error instanceof ConflictException)) throw result.error;
      const stillConfirmed = await this.runtime().query(
        this.prisma.sql.public.reservas.select('id')
          .where((r, f) => f.eq(r.id, reservationId))
          .where((r, f) => f.eq(r.estado, 'CONFIRMADA'))
          .limit(1).build(),
      );
      if (stillConfirmed[0]) throw result.error;
    }
    return result.expired;
  }

  /** La reclamación, liberación y no-show se confirman o revierten juntos. */
  private async expireLocked(
    tx: RulesTransaction,
    candidate: { id: string },
    at: Date,
  ) {
    const rows = await tx.query(
      this.prisma.sql.public.reservas
        .update({
          estado: 'VENCIDA',
          fechaCancelacion: this.instant(at),
          motivoCancelacion: 'Ventana de recogida vencida',
        })
        .where((row, fns) => fns.eq(row.id, candidate.id))
        .where((row, fns) => fns.eq(row.estado, 'CONFIRMADA'))
        .where((row, fns) => fns.lt(row.fechaLimiteRecogida, this.instant(at)))
        .returning(
          'id',
          'usuarioId',
          'ejemplarId',
          'fechaSolicitada',
          'fechaLimiteRecogida',
          'duracionPrestamoHoras',
          'fechaRecogida',
          'fechaCancelacion',
          'estado',
          'motivoCancelacion',
          'configurationSnapshot',
          'createdAt',
        )
        .build(),
    );
    const row = rows[0];
    if (!row) return null; // Otro worker, recogida o cancelación ya la procesó.
    await releaseReservedCopy(this.prisma, tx, row.ejemplarId);
    await registerReservationNoShow(this.prisma, tx, row, at);
    this.prisma.recordDeadline?.(tx, 'reservation', row.id);
    return this.map(row);
  }
}
