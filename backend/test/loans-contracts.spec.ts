import 'reflect-metadata';
import { categoryPolicyFixture } from './helpers/category-policy-fixture.js';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  DocumentBuilder,
  SwaggerModule,
  type SchemaObject,
} from '@nestjs/swagger';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import postgres from '@prisma/orm-postgres/runtime';
import { Temporal } from 'temporal-polyfill/full';
import contractJson from '../prisma/contract.json' with { type: 'json' };
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { inMemoryPrisma } from './helpers/in-memory-prisma.js';
import { PrismaLoanRepository } from '../src/modules/loans/infrastructure/persistence/prisma/prisma-loan.repository.js';
import { PrismaReservationRepository } from '../src/modules/loans/infrastructure/persistence/prisma/prisma-reservation.repository.js';
import { PrismaInventoryRepository } from '../src/modules/inventory/infrastructure/persistence/prisma/prisma-inventory.repository.js';
import { InventoryService } from '../src/modules/inventory/application/use-cases/inventory.service.js';
import {
  ListReservationsUseCase,
  ListCopyHistoryUseCase,
  ListResourceHistoryUseCase,
  SaveReturnChecklistUseCase,
} from '../src/modules/loans/application/use-cases/loan-contracts.use-cases.js';
import { GetLoanUseCase } from '../src/modules/loans/application/use-cases/get-loan.use-case.js';
import { ReturnLoanUseCase } from '../src/modules/loans/application/use-cases/return-loan.use-case.js';
import { ListActiveLoansUseCase } from '../src/modules/loans/application/use-cases/list-active-loans.use-case.js';
import { ListOverdueLoansUseCase } from '../src/modules/loans/application/use-cases/list-overdue-loans.use-case.js';
import { ListUserLoanHistoryUseCase } from '../src/modules/loans/application/use-cases/list-user-loan-history.use-case.js';
import { CreateReservationUseCase } from '../src/modules/loans/application/use-cases/create-reservation.use-case.js';
import { PickupReservationUseCase } from '../src/modules/loans/application/use-cases/pickup-reservation.use-case.js';
import { CancelReservationUseCase } from '../src/modules/loans/application/use-cases/cancel-reservation.use-case.js';
import { UploadLoanEvidenceUseCase } from '../src/modules/loans/application/use-cases/upload-loan-evidence.use-case.js';
import { LoansController } from '../src/modules/loans/presentation/controllers/loans.controller.js';
import {
  ReservationsQueryDto,
  ResourceHistoryQueryDto,
  SaveReturnChecklistDto,
} from '../src/modules/loans/presentation/dto/loan-contracts.dto.js';
import { ReturnLoanDto } from '../src/modules/loans/presentation/dto/return-loan.dto.js';
import { AccessRole } from '../src/modules/auth/domain/entities/access-account.js';
import { JwtTokenAdapter } from '../src/modules/auth/infrastructure/security/jwt-token.adapter.js';
import { AuthGuard } from '../src/modules/auth/presentation/guards/auth.guard.js';
import { RolesGuard } from '../src/modules/auth/presentation/guards/roles.guard.js';
import { deriveAuthorization } from '../src/shared/presentation/openapi/authorization-metadata.js';
import type { CopyLoanSnapshot } from '../src/modules/inventory/domain/entities/resource-configuration.js';

vi.mock('dotenv/config', () => ({}));
const uuid = (n: number) =>
  `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`;
const resourceId = uuid(1),
  categoryId = uuid(2),
  copyId = uuid(3),
  userId = uuid(4),
  actorId = uuid(5),
  loanId = uuid(6),
  accessoryId = uuid(7),
  otherCopy = uuid(8),
  otherUser = uuid(9);
const snapshot: CopyLoanSnapshot = {
  schemaVersion: 1,
  copyId,
  resourceId,
  policy: {
    resourceId,
    categoryId,
    durationHours: null,
    effectiveDurationHours: 8,
    source: 'CATEGORY',
  },
  accessories: [{ id: accessoryId, nombre: 'Cable original' }],
};
const past = () => new Date(Date.now() - 600000);
const checklistBody = () => ({
  checkedAt: new Date().toISOString(),
  parts: [{ accessoryId, received: true }],
});
const returnBody = (n = 90) => ({
  requestId: uuid(n),
  inspection: { parts: [{ accessoryId, received: true }], condition: 'SANO' as const, evidenceIds: [] as string[] },
});
const returnData = (n = 90) => ({ ...returnBody(n), loanId, actor: { accountId: AccessRole.OPERATOR, userId: actorId } });

describe('F08/F09/F14 HTTP + production repositories, isolated SQL/transactions in memory (not PostgreSQL)', () => {
  let app: INestApplication;
  let db: ReturnType<typeof inMemoryPrisma>;
  let loans: PrismaLoanRepository;
  let reservations: PrismaReservationRepository;
  let inventory: InventoryService;
  let jwt: JwtTokenAdapter;
  let enabled = true;
  const pickupAt = async (reservationId: string, at: Date) => {
    // Recogida reconsulta la hora después del bloqueo: el cliente no fija el reloj.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at);
    try {
      return await reservations.pickup(reservationId, at);
    } finally {
      vi.useRealTimers();
    }
  };
  beforeEach(async () => {
    vi.stubEnv('JWT_SECRET', 'isolated-loans-contract-tests-only');
    vi.stubEnv('JWT_EXPIRES_IN', '3600s');
    enabled = true;
    db = inMemoryPrisma({
      configuracion_reservas: [{ id: 1, pickupWaitMinutes: 30, weeklySchedule: null, version: 1, updatedAt: new Date() }],
      sanciones: [],
      ...categoryPolicyFixture(categoryId),
      aceptaciones_terminos: [userId, otherUser].map((usuarioId, index) => ({
        id: uuid(100 + index),
        usuarioId,
        versionTerminosId: categoryPolicyFixture(categoryId).versiones_terminos[0].id,
        fecha: Temporal.Instant.from(past().toISOString()),
      })),
      usuarios: [
        { id: userId, vinculacionVigente: true, confianza: '80.00' },
        { id: actorId, vinculacionVigente: true },
        { id: otherUser, vinculacionVigente: true, confianza: '80.00' },
      ],
      recursos: [
        {
          id: resourceId,
          categoriaId: categoryId,
          nombre: 'Equipo',
          duracionPrestamoHoras: null,
        },
      ],
      categorias_recurso: [
        {
          id: categoryId,
          nombre: 'Categoría',
          tiempoMaximoPrestamoDias: 2,
          tiempoMaximoPrestamoHoras: 8,
        },
      ],
      accesorios_recurso: [
        {
          id: accessoryId,
          recursoId: resourceId,
          nombre: 'Cable original',
          nombreNormalizado: 'cable original',
          activo: true,
        },
      ],
      ejemplares: [
        {
          id: copyId,
          recursoId: resourceId,
          codigoInventario: 'T-1',
          estado: 'PRESTADO',
          habilitado: true,
          condicionFisica: 'APTO',
        },
        {
          id: otherCopy,
          recursoId: resourceId,
          codigoInventario: 'T-2',
          estado: 'NO_DISPONIBLE',
          condicionFisica: 'APTO',
          habilitado: true,
        },
      ],
      prestamos: [
        {
          id: loanId,
          usuarioId: userId,
          ejemplarId: copyId,
          fechaInicio: past(),
          fechaFin: new Date(Date.now() + 3600000),
          estado: 'ACTIVO',
          configurationSnapshot: { ...structuredClone(snapshot), loanPolicy: { categoryId, termsVersionId: categoryPolicyFixture(categoryId).versiones_terminos[0].id } },
        },
      ],
      reservas: [
        {
          id: uuid(10),
          usuarioId: userId,
          ejemplarId: copyId,
          fechaSolicitada: past(),
          fechaLimiteRecogida: new Date(),
          duracionPrestamoHoras: 8,
          estado: 'RECOGIDA',
          fechaRecogida: past(),
          fechaCancelacion: null,
          motivoCancelacion: null,
        },
        {
          id: uuid(11),
          usuarioId: otherUser,
          ejemplarId: otherCopy,
          fechaSolicitada: past(),
          fechaLimiteRecogida: new Date(Date.now() + 86400000),
          duracionPrestamoHoras: 4,
          estado: 'CONFIRMADA',
          fechaRecogida: null,
          fechaCancelacion: null,
          motivoCancelacion: null,
        },
      ],
    });
    // El ORM decodifica timestamptz como Temporal.Instant, no Date.
    for (const table of ['prestamos', 'reservas', 'configuracion_reservas'])
      for (const row of db.rows(table)) {
        for (const [key, value] of Object.entries(row))
          if (Object.prototype.toString.call(value) === '[object Date]')
            row[key] = Temporal.Instant.from((value as Date).toISOString());
      }
    const prisma = db as unknown as PrismaService;
    loans = new PrismaLoanRepository(prisma);
    reservations = new PrismaReservationRepository(prisma);
    inventory = new InventoryService(new PrismaInventoryRepository(prisma));
    jwt = new JwtTokenAdapter();
    const cases = [
      ReturnLoanUseCase,
      GetLoanUseCase,
      ListActiveLoansUseCase,
      ListUserLoanHistoryUseCase,
      ListOverdueLoansUseCase,
      CreateReservationUseCase,
      PickupReservationUseCase,
      CancelReservationUseCase,
      UploadLoanEvidenceUseCase,
      ListReservationsUseCase,
      ListResourceHistoryUseCase,
      ListCopyHistoryUseCase,
      SaveReturnChecklistUseCase,
    ];
    Reflect.defineMetadata('design:paramtypes', cases, LoansController);
    for (const [method, params] of [
      ['reservations', [ReservationsQueryDto, Object]],
      ['resourceHistory', [String, ResourceHistoryQueryDto]],
      ['returnChecklist', [String, SaveReturnChecklistDto, Object]],
      ['getById', [String, Object]],
      ['registerReturn', [String, ReturnLoanDto, Object]],
    ] as const)
      Reflect.defineMetadata(
        'design:paramtypes',
        params,
        LoansController.prototype,
        method,
      );
    const instances = [
      new ReturnLoanUseCase(loans),
      new GetLoanUseCase(loans),
      new ListActiveLoansUseCase(loans),
      new ListUserLoanHistoryUseCase(loans),
      new ListOverdueLoansUseCase(loans),
      {},
      new PickupReservationUseCase(reservations),
      {},
      {},
      new ListReservationsUseCase(reservations),
      new ListResourceHistoryUseCase(loans),
      new ListCopyHistoryUseCase(loans),
      new SaveReturnChecklistUseCase(loans),
    ];
    const module = await Test.createTestingModule({
      controllers: [LoansController],
      providers: cases.map((provide, i) => ({
        provide,
        useValue: instances[i],
      })),
    })
      .overrideGuard(AuthGuard)
      .useValue(
        new AuthGuard(jwt, {
          findById: async (id: string) => ({
            id,
            userId: id === AccessRole.USER ? userId : actorId,
            role: id,
            enabled,
          }),
        } as any),
      )
      .overrideGuard(RolesGuard)
      .useValue(new RolesGuard(new Reflector()))
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });
  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });
  const token = (role = AccessRole.OPERATOR) =>
    jwt.sign({
      accountId: role,
      userId: role === AccessRole.USER ? userId : actorId,
      role,
      userType: 'ESTUDIANTE',
    });
  const get = (path: string, role = AccessRole.OPERATOR) =>
    request(app.getHttpServer())
      .get(path)
      .auth(token(role), { type: 'bearer' });
  const inspect = (
    body: object = checklistBody(),
    role = AccessRole.OPERATOR,
    id = loanId,
  ) =>
    request(app.getHttpServer())
      .post(`/loans/${id}/return-checklist`)
      .auth(token(role), { type: 'bearer' })
      .send(body);

  it.each(['/loans/reservations', `/loans/resource/${resourceId}/history`])(
    'requires JWT and current enabled account for %s',
    async (path) => {
      await request(app.getHttpServer()).get(path).expect(401);
      await request(app.getHttpServer())
        .get(path)
        .auth('invalid.jwt', { type: 'bearer' })
        .expect(401);
      enabled = false;
      await get(path).expect(401);
    },
  );
  it('enforces operational roles for resource history and inspection, but permits own reservations', async () => {
    await get(`/loans/resource/${resourceId}/history`, AccessRole.USER).expect(
      403,
    );
    await inspect(checklistBody(), AccessRole.USER).expect(403);
    for (const role of [AccessRole.OPERATOR, AccessRole.ADMINISTRATOR]) {
      await get(`/loans/resource/${resourceId}/history`, role).expect(200);
      await inspect(checklistBody(), role).expect(201);
    }
    const own = await get('/loans/reservations', AccessRole.USER).expect(200);
    expect(own.body.total).toBe(1);
    expect(own.body.items.every((r: any) => r.userId === userId)).toBe(true);
    await get(
      `/loans/reservations?userId=${otherUser}`,
      AccessRole.USER,
    ).expect(403);
    await get(`/loans/reservations?userId=${userId}`, AccessRole.USER).expect(
      200,
    );
  });
  it('keeps loan detail ownership even with snapshots and audit information', async () => {
    db.rows('prestamos')[0]!.usuarioId = otherUser;
    await get(`/loans/${loanId}`, AccessRole.USER).expect(403);
    await get(`/loans/${loanId}`).expect(200);
  });
  it.each([
    'page=0',
    'page=1.2',
    'page=21474837',
    'limit=101',
    'limit=0',
    'status=BAD',
    'userId=no',
    'copyId=no',
    'page[]=1',
    'extra=1',
  ])('rejects reservation query %s', async (query) => {
    await get(`/loans/reservations?${query}`).expect(400);
  });
  it('lists/paginates/filters before slicing and resolves article to every copy', async () => {
    db.rows('prestamos').push({
      ...db.rows('prestamos')[0],
      id: uuid(12),
      ejemplarId: otherCopy,
      estado: 'FINALIZADO',
    });
    const history = await get(
      `/loans/resource/${resourceId}/history?limit=1&page=2`,
    ).expect(200);
    expect(history.body).toMatchObject({ total: 2, page: 2, limit: 1 });
    expect(history.body.items[0].copyId).toBe(otherCopy);
    const filtered = await get(
      `/loans/resource/${resourceId}/history?status=ACTIVO`,
    ).expect(200);
    expect(filtered.body.total).toBe(1);
    await get(`/loans/resource/${copyId}/history`).expect(404);
    await get('/loans/resource/no/history').expect(400);
    await get(`/loans/resource/${resourceId}/history?status=BAD`).expect(400);
    const list = await get(
      `/loans/reservations?status=CONFIRMADA&copyId=${otherCopy}&limit=1`,
    ).expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].userId).toBe(otherUser);
    const empty = await get('/loans/reservations?page=5').expect(200);
    expect(empty.body).toMatchObject({ items: [], total: 2, page: 5 });
  });
  it.each([
    { parts: null, checkedAt: new Date().toISOString() },
    { parts: [null], checkedAt: new Date().toISOString() },
    { parts: [], checkedAt: 'bad' },
    { parts: [], checkedAt: '2026-10-28' },
    {
      parts: [{ accessoryId: 'no', received: true }],
      checkedAt: new Date().toISOString(),
    },
    {
      parts: [{ accessoryId, received: 'true' }],
      checkedAt: new Date().toISOString(),
    },
    { ...checklistBody(), actorId: otherUser },
    { ...checklistBody(), parts: [] },
    { ...checklistBody(), parts: [{ accessoryId: uuid(99), received: true }] },
    {
      ...checklistBody(),
      parts: [
        { accessoryId, received: true },
        { accessoryId, received: true },
      ],
    },
  ])(
    'rejects malformed/incomplete inspection %# without persistence',
    async (body) => {
      await inspect(body).expect(400);
      expect(db.rows('inspecciones_devolucion')).toHaveLength(0);
      expect(db.rows('prestamos')[0]!.estado).toBe('ACTIVO');
    },
  );
  it('persists actor, original names and snapshot, returns the same immutable capture on retries', async () => {
    await inventory.replaceAccessories(resourceId, [
      { id: accessoryId, nombre: 'Cable actual' },
    ]);
    const first = await inspect().expect(201);
    expect(first.body).toMatchObject({
      actorId,
      loanId,
      configurationSnapshot: snapshot,
      parts: [{ accessoryId, nombre: 'Cable original', received: true }],
    });
    const retry = await inspect().expect(201);
    expect(retry.body).toEqual(first.body);
    await inspect({
      ...checklistBody(),
      parts: [{ accessoryId, received: false }],
    }).expect(409);
    expect(db.rows('inspecciones_devolucion')).toHaveLength(1);
    expect(db.rows('devoluciones')).toHaveLength(0);
    expect(db.rows('ejemplares')[0]!.estado).toBe('PRESTADO');
  });
  it('handles legacy without inventing accessories, and rejects new inspection after completion', async () => {
    db.rows('prestamos')[0]!.configurationSnapshot = null;
    await inspect().expect(400);
    const result = await inspect({
      checkedAt: new Date().toISOString(),
      parts: [],
    }).expect(201);
    expect(result.body).toMatchObject({
      configurationSnapshot: null,
      parts: [],
    });
    db.rows('inspecciones_devolucion').splice(0);
    db.rows('prestamos')[0]!.estado = 'FINALIZADO';
    await inspect({ checkedAt: new Date().toISOString(), parts: [] }).expect(
      409,
    );
  });
  it('rejects non-active, missing loans and inconsistent inspection dates', async () => {
    await inspect(checklistBody(), AccessRole.OPERATOR, uuid(999)).expect(404);
    await inspect(checklistBody(), AccessRole.OPERATOR, 'bad').expect(400);
    await inspect({
      ...checklistBody(),
      checkedAt: new Date(Date.now() + 60000).toISOString(),
    }).expect(409);
    await inspect({
      ...checklistBody(),
      checkedAt: new Date(Date.now() - 3600000).toISOString(),
    }).expect(409);
    db.rows('prestamos')[0]!.estado = 'PLANIFICADO';
    await inspect().expect(409);
  });
  it('keeps inspection separate; missing parts require incident, retries never duplicate return/copy effects', async () => {
    const inspection = await inspect({
      ...checklistBody(),
      parts: [{ accessoryId, received: false }],
    }).expect(201);
    const data = { ...returnData(), inspection: { ...returnBody().inspection, parts: [{ accessoryId, received: false }] } };
    await expect(loans.closeLoan(data)).rejects.toMatchObject({ status: 400 });
    expect(db.rows('devoluciones')).toHaveLength(0);
    const incidentData = { ...data, inspection: { ...data.inspection, damageSeverity: 'LEVE' as const, description: 'Falta cable' } };
    const closed = await loans.closeLoan(incidentData);
    expect(db.rows('ejemplares')[0]!.estado).toBe('NO_DISPONIBLE');
    expect(closed.consequences).toHaveLength(1);
    db.rows('ejemplares')[0]!.estado = 'RESERVADO';
    await expect(loans.closeLoan(incidentData)).resolves.toEqual(closed);
    expect(db.rows('devoluciones')).toHaveLength(1);
    expect(db.rows('cierres_prestamo')).toHaveLength(1);
    expect(db.rows('ejemplares')[0]!.estado).toBe('RESERVADO');
    const retry = await inspect({
      ...checklistBody(),
      parts: [{ accessoryId, received: false }],
    }).expect(201);
    expect(retry.body.id).toBe(inspection.body.id);
    expect(db.rows('sanciones')).toHaveLength(1);
  });
  it('requires final inspection, and rolls back all effects on persistence error', async () => {
    const runtime = db.client.runtime();
    const original = runtime.query.bind(runtime);
    const spy = vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      if (
        plan.table === 'auditorias_usuario' &&
        plan.operation === 'insert'
      )
        throw new Error('isolated storage failure');
      return original(plan);
    });
    await expect(
      loans.closeLoan(returnData()),
    ).rejects.toThrow('isolated storage failure');
    expect(db.rows('devoluciones')).toHaveLength(0);
    expect(db.rows('prestamos')[0]!.estado).toBe('ACTIVO');
    expect(db.rows('ejemplares')[0]!.estado).toBe('PRESTADO');
    spy.mockRestore();
    await loans.closeLoan(returnData());
    expect(db.rows('ejemplares')[0]!.estado).toBe('DISPONIBLE');
  });
  it('captures effective policy/accessories inside create transaction and transfers without consulting changed inventory', async () => {
    db.rows('ejemplares')[0]!.estado = 'DISPONIBLE';
    const requestedAt = new Date(Date.now() + 60_000);
    const reservation = await reservations.create({
      userId,
      copyId,
      enforceSingleOpenOperation: false,
      requestedAt,
      loanDurationHours: 999,
    });
    expect(reservation.loanDurationHours).toBe(8);
    const noShow = db.rows('versiones_regla').find(r => JSON.parse(r.descripcion).key === 'R-RES:LEVE')!;
    const expectedSnapshot = { ...snapshot, loanPolicy: { categoryId, termsVersionId: db.rows('versiones_terminos')[0].id }, reservationSettings: { version: 1, pickupWaitMinutes: 30, weeklySchedule: null, timeZone: 'America/Lima' }, reservationNoShow: { termsVersionId: db.rows('versiones_terminos')[0].id, ruleVersionId: noShow.id } };
    expect(reservation.configurationSnapshot).toMatchObject({ ...expectedSnapshot,
      reservationEligibility: { affiliation: true, trust: 80, confirmedAt: expect.any(String) } });
    await inventory.updateLoanPolicy(resourceId, 3);
    await inventory.replaceAccessories(resourceId, []);
    const picked = await pickupAt(reservation.id, requestedAt);
    expect(picked.loan.configurationSnapshot).toEqual(reservation.configurationSnapshot);
    expect(picked.loan.endsAt.getTime() - picked.loan.startsAt.getTime()).toBe(
      8 * 3600000,
    );
    expect(
      (await loans.findById(picked.loan.id))?.configurationSnapshot,
    ).toEqual(reservation.configurationSnapshot);
    const writes = db.calls.filter((p) => p.operation === 'update');
    expect(writes.some((p) => p.table === 'recursos')).toBe(true);
    expect(db.calls.some((p) => p.text?.includes('public.categorias_recurso') && p.text.includes('FOR SHARE'))).toBe(true);
    expect(writes.some((p) => p.table === 'categorias_recurso')).toBe(false);
  });
  it('uses current locked settings for new reservations only; pickup retains the stored deadline/snapshot', async () => {
    // El préstamo previo ya terminó antes de reutilizar el ejemplar. De otro modo,
    // avanzar 70 minutos genera mora real y cancela correctamente la nueva reserva.
    db.rows('prestamos')[0].estado = 'FINALIZADO';
    db.rows('ejemplares')[0].estado = 'DISPONIBLE';
    db.rows('configuracion_reservas')[0].pickupWaitMinutes = 75;
    db.rows('configuracion_reservas')[0].version = 2;
    const requestedAt = new Date(Date.now() + 60_000);
    const reservation = await reservations.create({ userId, copyId, enforceSingleOpenOperation: false, requestedAt, loanDurationHours: 8 });
    expect(reservation.pickupDeadline.getTime() - requestedAt.getTime()).toBe(75 * 60_000);
    expect(reservation.configurationSnapshot?.reservationSettings).toMatchObject({ version: 2, pickupWaitMinutes: 75 });
    expect(db.calls.some(p => p.operation === 'lock' && p.text?.includes('configuracion_reservas') && p.text.includes('FOR SHARE'))).toBe(true);
    db.rows('configuracion_reservas')[0].pickupWaitMinutes = 1;
    db.rows('configuracion_reservas')[0].weeklySchedule = Array.from({ length: 7 }, (_, i) => ({ day: i + 1, intervals: [] }));
    const picked = await pickupAt(reservation.id, new Date(requestedAt.getTime() + 70 * 60_000));
    expect(picked.reservation.pickupDeadline).toEqual(reservation.pickupDeadline);
    expect(picked.loan.configurationSnapshot).toEqual(reservation.configurationSnapshot);
  });
  it('dos altas disjuntas con padres/settings comunes no adquieren exclusión del singleton ni padres', async () => {
    db.rows('prestamos')[0].estado = 'FINALIZADO';
    for (const copy of db.rows('ejemplares')) copy.estado = 'DISPONIBLE';
    const at = new Date(Date.now() + 60_000);
    const runtime = db.client.runtime();
    const query = runtime.query.bind(runtime);
    let secondStatus: string | undefined;
    let interleaved = false;
    vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      if (!interleaved && plan.text?.includes('configuracion_reservas') && plan.text.includes('FOR SHARE')) {
        interleaved = true;
        // Pausar A en settings mientras B termina. El doble comprueba el punto
        // y los modos solicitados, no la compatibilidad real de locks.
        const second = await reservations.create({ userId: otherUser, copyId: otherCopy, requestedAt: at, loanDurationHours: 8, enforceSingleOpenOperation: false });
        secondStatus = second.status;
      }
      return query(plan);
    });
    const first = await reservations.create({ userId, copyId, requestedAt: at, loanDurationHours: 8, enforceSingleOpenOperation: false });
    expect(first.status).toBe('CONFIRMADA');
    expect(secondStatus).toBe('CONFIRMADA');
    const locks = db.calls.filter(p => p.operation === 'lock').map(p => p.text ?? '');
    expect(locks.filter(text => text.includes('configuracion_reservas') && text.includes('FOR SHARE'))).toHaveLength(2);
    expect(locks.filter(text => /configuracion_reservas.*FOR UPDATE|(?:categorias_recurso|recursos).*FOR (?:UPDATE|NO KEY UPDATE)/.test(text))).toHaveLength(0);
    const shared = db.calls.findIndex(p => p.text?.includes('pg_advisory_xact_lock_shared'));
    const publication = db.calls.findIndex(p => p.text?.includes('public.versiones_terminos') && p.text.includes('IN SHARE MODE'));
    const firstUserWrite = db.calls.findIndex(p => p.table === 'usuarios' && p.operation === 'update');
    const firstInsert = db.calls.findIndex(p => p.table === 'reservas' && p.operation === 'insert');
    expect(shared).toBeGreaterThanOrEqual(0);
    expect(publication).toBeGreaterThan(shared);
    expect(firstUserWrite).toBeGreaterThan(publication);
    expect(firstInsert).toBeGreaterThan(firstUserWrite);
  });

  it.each(['ejemplar', 'titular'] as const)('revalida el conflicto de %s tras la espera', async (entity) => {
    db.rows('prestamos')[0].estado = 'FINALIZADO';
    for (const copy of db.rows('ejemplares')) copy.estado = 'DISPONIBLE';
    const competing = db.rows('reservas')[1];
    competing.estado = 'CANCELADA';
    if (entity === 'titular') {
      competing.usuarioId = userId;
      db.rows('usuarios')[0].tipoUsuario = 'ESTUDIANTE';
    }
    const runtime = db.client.runtime();
    const query = runtime.query.bind(runtime);
    let waited = false;
    vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      const locksCopy = plan.text?.includes('FROM public.ejemplares WHERE') &&
        plan.text.includes('FOR NO KEY UPDATE') && plan.values?.[0] === JSON.stringify([otherCopy]);
      const locksUser = plan.table === 'usuarios' && plan.operation === 'update' &&
        !Array.isArray(plan.data) && plan.data?.id === userId;
      if (!waited && (entity === 'ejemplar' ? locksCopy : locksUser)) {
        waited = true;
        // Solo hacemos visible la reserva competidora al regresar del lock.
        competing.estado = 'CONFIRMADA';
        db.rows('ejemplares')[1].estado = 'RESERVADO';
      }
      return query(plan);
    });
    await expect(reservations.create({ userId, copyId: entity === 'ejemplar' ? otherCopy : copyId,
      requestedAt: new Date(Date.now() + 60_000), loanDurationHours: 8, enforceSingleOpenOperation: false,
    })).rejects.toMatchObject({ status: 409, message: entity === 'ejemplar'
      ? 'El ejemplar no está disponible.' : 'El estudiante ya tiene una operación abierta.' });
    expect(waited).toBe(true);
    expect(db.rows('reservas').filter(r => r.estado === 'CONFIRMADA').map(r => r.id)).toEqual([competing.id]);
    expect(db.rows('ejemplares').map(r => r.estado)).toEqual(['DISPONIBLE', 'RESERVADO']);
  });

  it('si B vence esperando su ejemplar, A revierte antes de expirar B y vuelve a competir', async () => {
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    const competing = db.rows('reservas')[1];
    const version = db.rows('versiones_regla').find(r => JSON.parse(r.descripcion).key === 'R-RES:LEVE')!;
    competing.configurationSnapshot = { reservationEligibility: { confirmedAt: new Date(start - 1000).toISOString(), affiliation: true, trust: 80 },
      reservationNoShow: { termsVersionId: db.rows('versiones_terminos')[0].id, ruleVersionId: version.id } };
    competing.fechaLimiteRecogida = Temporal.Instant.fromEpochMilliseconds(start + 10_000);
    db.rows('ejemplares')[1].estado = 'RESERVADO';
    const runtime = db.client.runtime();
    const query = runtime.query.bind(runtime);
    let copyLocks = 0;
    const trace: string[] = [];
    const transaction = db.client.transaction.bind(db.client);
    vi.spyOn(db.client, 'transaction').mockImplementation(async (work) => {
      try {
        const result = await transaction(work);
        trace.push('commit');
        return result;
      } catch (error) {
        trace.push('rollback');
        throw error;
      }
    });
    vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      if (plan.text?.includes('FROM public.usuarios WHERE') && plan.text.includes('FOR NO KEY UPDATE'))
        trace.push(String(plan.values?.[0]));
      if (plan.text?.includes('FROM public.ejemplares WHERE') && plan.text.includes('FOR NO KEY UPDATE') &&
          plan.values?.[0] === JSON.stringify([otherCopy]) && ++copyLocks === 1)
        vi.setSystemTime(start + 10_001);
      return query(plan);
    });
    const result = await reservations.create({ userId, copyId: otherCopy, requestedAt: new Date(start + 60_000),
      loanDurationHours: 8, enforceSingleOpenOperation: false });
    expect(result).toMatchObject({ userId, copyId: otherCopy, status: 'CONFIRMADA' });
    expect(copyLocks).toBe(3);
    expect(trace).toEqual([
      JSON.stringify([userId]), 'rollback',
      JSON.stringify([otherUser]), 'commit',
      JSON.stringify([userId]), 'commit',
    ]);
    expect(db.rows('reservas').find(r => r.id === competing.id)?.estado).toBe('VENCIDA');
    expect(db.rows('incumplimientos')).toMatchObject([{ reservaId: competing.id, usuarioId: otherUser }]);
  });
  it('missing settings returns 503 and rolls back copy reservation; no in-memory default', async () => {
    db.rows('ejemplares')[0].estado = 'DISPONIBLE';
    db.rows('configuracion_reservas').splice(0);
    const before = db.rows('reservas').length;
    await expect(reservations.create({ userId, copyId, enforceSingleOpenOperation: false, requestedAt: new Date(Date.now() + 60_000), loanDurationHours: 8 })).rejects.toMatchObject({ status: 503 });
    expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
    expect(db.rows('reservas')).toHaveLength(before);
  });
  it('expiry uses stored deadlines even without settings, stays VENCIDA on retry and preserves historical sanctions', async () => {
    const deadline = new Date(Date.now() + 60_000);
    const row = db.rows('reservas')[1];
    const version = db.rows('versiones_regla').find(r => JSON.parse(r.descripcion).key === 'R-RES:LEVE')!;
    row.configurationSnapshot = { reservationEligibility: { confirmedAt: new Date(Date.now() - 1000).toISOString(), affiliation: true, trust: 80 },
      reservationNoShow: { termsVersionId: db.rows('versiones_terminos')[0].id, ruleVersionId: version.id } };
    db.rows('usuarios').find(r => r.id === otherUser)!.confianza = '80.00';
    row.fechaLimiteRecogida = Temporal.Instant.from(deadline.toISOString());
    db.rows('ejemplares')[1].estado = 'RESERVADO';
    const sanction = {
      id: 'historical-no-show', usuarioId: otherUser, tipo: 'NO_SHOW', reservaId: row.id,
      estado: 'FINALIZADA', bloqueoIndefinido: false,
      fechaInicio: Temporal.Instant.from(new Date(Date.now() - 2 * 86_400_000).toISOString()),
      fechaFin: Temporal.Instant.from(new Date(Date.now() - 86_400_000).toISOString()),
    };
    db.rows('sanciones').push(sanction);
    db.rows('configuracion_reservas').splice(0);
    expect(await reservations.expire(deadline)).toEqual([]);
    const expired = await reservations.expire(new Date(deadline.getTime() + 1));
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({ status: 'VENCIDA', pickupDeadline: deadline });
    expect(db.rows('ejemplares')[1].estado).toBe('DISPONIBLE');
    expect(await reservations.expire(new Date(deadline.getTime() + 2))).toEqual([]);
    expect(db.rows('reservas')[1].estado).toBe('VENCIDA');
    expect(db.rows('sanciones')).toHaveLength(2);
    expect(db.rows('sanciones')[0]).toEqual(sanction);
    expect(db.rows('sanciones')[1]).toMatchObject({ versionReglaId: version.id, confianzaPosterior: '78.00', estado: 'FINALIZADA' });
    expect(db.rows('incumplimientos')).toHaveLength(1);
    expect(db.rows('incumplimientos')[0].reservaId).toBe(row.id);
  });
  it('transaction rejects closed-day and stale/past pickup dates without leaving a reserved copy', async () => {
    db.rows('ejemplares')[0].estado = 'DISPONIBLE';
    db.rows('configuracion_reservas')[0].weeklySchedule = Array.from({ length: 7 }, (_, i) => ({ day: i + 1, intervals: [] }));
    for (const requestedAt of [new Date(Date.now() + 60_000), new Date(Date.now() - 1), new Date(NaN)]) {
      await expect(reservations.create({ userId, copyId, enforceSingleOpenOperation: false, requestedAt, loanDurationHours: 8 })).rejects.toMatchObject({ status: 400 });
      expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
    }
  });
  it.each([
    { individual: 3, categoryHours: 8, expected: 3, source: 'RESOURCE' },
    { individual: null, categoryHours: null, expected: 48, source: 'CATEGORY' },
  ])(
    'freezes effective policy and its provenance: $source / $expected hours',
    async ({ individual, categoryHours, expected, source }) => {
      db.rows('ejemplares')[0]!.estado = 'DISPONIBLE';
      db.rows('recursos')[0]!.duracionPrestamoHoras = individual;
      db.rows('categorias_recurso')[0]!.tiempoMaximoPrestamoHoras =
        categoryHours;
      const reservation = await reservations.create({
        userId,
        copyId,
        enforceSingleOpenOperation: false,
        requestedAt: new Date(Date.now() + 60_000),
        loanDurationHours: 999,
      });
      expect(reservation.configurationSnapshot?.policy).toMatchObject({
        durationHours: individual,
        effectiveDurationHours: expected,
        source,
      });
      db.rows('categorias_recurso')[0]!.tiempoMaximoPrestamoHoras = 1;
      const picked = await pickupAt(reservation.id, reservation.requestedAt);
      expect(
        picked.loan.endsAt.getTime() - picked.loan.startsAt.getTime(),
      ).toBe(expected * 3600000);
    },
  );
  it('returns via the existing HTTP operation, confirms persistence, and rejects duplicate effects', async () => {
    await inspect().expect(201);
    const result = await request(app.getHttpServer())
      .post(`/loans/${loanId}/return`)
      .auth(token(), { type: 'bearer' })
      .send(returnBody())
      .expect(201);
    expect(result.body.status).toBe('FINALIZADO');
    expect(result.body.return).toBeTruthy();
    expect(result.body.returnChecklist.actorId).toBe(actorId);
    await request(app.getHttpServer())
      .post(`/loans/${loanId}/return`)
      .auth(token(), { type: 'bearer' })
      .send(returnBody(91))
      .expect(409);
    expect(db.rows('devoluciones')).toHaveLength(1);
  });

  it.each([AccessRole.OPERATOR, AccessRole.ADMINISTRATOR])(
    'conserva circulación e inspección histórica para %s aun con inventario inactivo',
    async (role) => {
      await inventory.updateCategory(categoryId, { activo: false });
      await inventory.updateResource(resourceId, { activo: false });
      await inspect(checklistBody(), role).expect(201);
      await request(app.getHttpServer())
        .post(`/loans/${loanId}/return`)
        .auth(token(role), { type: 'bearer' })
        .send(returnBody())
        .expect(201);
      expect(db.rows('prestamos')[0].estado).toBe('FINALIZADO');
    },
  );

  it.each([AccessRole.OPERATOR, AccessRole.ADMINISTRATOR])(
    'permite recogida histórica para %s sin recalcular duración',
    async (role) => {
      db.rows('reservas')[1].fechaLimiteRecogida = Temporal.Instant.from(
        new Date(Date.now() + 60000).toISOString(),
      );
      db.rows('ejemplares')[1].estado = 'RESERVADO';
      await inventory.updateCategory(categoryId, {
        tiempoMaximoPrestamoHoras: 1,
      });
      const result = await request(app.getHttpServer())
        .post(`/loans/reservations/${uuid(11)}/pickup`)
        .auth(token(role), { type: 'bearer' })
        .expect(201);
      expect(
        new Date(result.body.endsAt).getTime() -
          new Date(result.body.startsAt).getTime(),
      ).toBe(4 * 3600000);
    },
  );

  it.each(['categorias_recurso', 'recursos'])(
    'bloquea recogida si %s se desactiva, sin perder la reserva',
    async (table) => {
      db.rows('reservas')[1].fechaLimiteRecogida = Temporal.Instant.from(
        new Date(Date.now() + 60000).toISOString(),
      );
      db.rows('ejemplares')[1].estado = 'RESERVADO';
      db.rows(table)[0].activo = false;
      await request(app.getHttpServer())
        .post(`/loans/reservations/${uuid(11)}/pickup`)
        .auth(token(AccessRole.ADMINISTRATOR), { type: 'bearer' })
        .expect(409);
      expect(db.rows('ejemplares')[1].estado).toBe('RESERVADO');
      expect(db.rows('reservas')[1].estado).toBe('CONFIRMADA');
    },
  );
  it('rolls back reserved copy/configuration on failed create; preserves legacy reservation duration on pickup', async () => {
    db.rows('ejemplares')[0]!.estado = 'DISPONIBLE';
    const runtime = db.client.runtime(),
      original = runtime.query.bind(runtime);
    const spy = vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      if (plan.table === 'reservas' && plan.operation === 'insert')
        throw new Error('isolated insert failure');
      return original(plan);
    });
    await expect(
      reservations.create({
        userId,
        copyId,
        enforceSingleOpenOperation: false,
        requestedAt: new Date(Date.now() + 60_000),
        loanDurationHours: 8,
      }),
    ).rejects.toMatchObject({ status: 500, message: 'No se pudo confirmar la reserva. Consulta tus reservas antes de volver a intentar.' });
    expect(db.rows('ejemplares')[0]!.estado).toBe('DISPONIBLE');
    spy.mockRestore();
    db.rows('ejemplares')[0]!.estado = 'RESERVADO';
    await expect(reservations.create({
      userId, copyId, enforceSingleOpenOperation: false,
      requestedAt: new Date(Date.now() + 60_000), loanDurationHours: 8,
    })).rejects.toMatchObject({ status: 409 });
    db.rows('reservas')[1]!.fechaLimiteRecogida = Temporal.Instant.from(
      new Date(Date.now() + 60000).toISOString(),
    );
    db.rows('ejemplares')[1]!.estado = 'RESERVADO';
    const picked = await reservations.pickup(uuid(11), new Date());
    expect(picked.loan.configurationSnapshot).toBeNull();
    expect(picked.loan.endsAt.getTime() - picked.loan.startsAt.getTime()).toBe(
      4 * 3600000,
    );
  });
  it('does not report inspection success when storage fails', async () => {
    const runtime = db.client.runtime(),
      original = runtime.query.bind(runtime);
    vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      if (
        plan.table === 'inspecciones_devolucion' &&
        plan.operation === 'insert'
      )
        throw new Error('isolated inspection failure');
      return original(plan);
    });
    await expect(
      loans.saveReturnChecklist({
        loanId,
        actorId,
        checkedAt: new Date(),
        parts: [{ accessoryId, received: true }],
      }),
    ).rejects.toThrow('isolated inspection failure');
    expect(db.rows('inspecciones_devolucion')).toHaveLength(0);
  });
  it('serializes concurrent retries in a transaction double; PostgreSQL locking remains untested', async () => {
    const original = db.client.transaction.bind(db.client);
    let queue: Promise<unknown> = Promise.resolve();
    db.client.transaction = (work) => {
      const result = queue.then(() => original(work));
      queue = result.catch(() => {});
      return result;
    };
    const data = {
      loanId,
      actorId,
      checkedAt: new Date(),
      parts: [{ accessoryId, received: true }],
    };
    const [a, b] = await Promise.all([
      loans.saveReturnChecklist(data),
      loans.saveReturnChecklist(data),
    ]);
    expect(a.id).toBe(b.id);
    expect(db.rows('inspecciones_devolucion')).toHaveLength(1);
    const returns = await Promise.allSettled([
      loans.closeLoan(returnData()),
      loans.closeLoan(returnData(91)),
    ]);
    expect(returns.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(db.rows('devoluciones')).toHaveLength(1);
  });
  it('documents complete nested contracts and derives role/lock metadata for Showcase', () => {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().addBearerAuth().build(),
    );
    const schemas = doc.components!.schemas!;
    for (const [schema, properties] of [
      [
        'ReturnChecklistResponseDto',
        [
          'id',
          'loanId',
          'actorId',
          'checkedAt',
          'parts',
          'configurationSnapshot',
        ],
      ],
      [
        'CopyLoanSnapshotDto',
        ['schemaVersion', 'copyId', 'resourceId', 'policy', 'accessories'],
      ],
      ['ReservationsPageResponseDto', ['items', 'total', 'page', 'limit']],
      ['LoanHistoryPageResponseDto', ['items', 'total', 'page', 'limit']],
    ] as const)
      expect(
        Object.keys((schemas[schema] as SchemaObject).properties!),
      ).toEqual(expect.arrayContaining([...properties]));
    for (const name of ['resourceHistory', 'returnChecklist'] as const)
      expect(
        deriveAuthorization(LoansController, LoansController.prototype[name]),
      ).toMatchObject({
        'x-roles': [AccessRole.OPERATOR, AccessRole.ADMINISTRATOR],
      });
    expect(doc.paths['/loans/reservations']!.get!.parameters).toHaveLength(5);
    expect(
      doc.paths['/loans/{loanId}/return-checklist']!.post!.security,
    ).toEqual([{ bearer: [] }]);
  });
});

it('builds native ORM SQL plans for page/count filters without connecting to PostgreSQL', async () => {
  const builder = postgres({ contractJson });
  const query = vi.fn().mockResolvedValue([]);
  const prisma = {
    sql: builder.sql,
    schemaCapabilities: inMemoryPrisma().schemaCapabilities,
    client: { runtime: () => ({ query }) },
  } as unknown as PrismaService;
  await new PrismaReservationRepository(prisma).findMany({
    page: 1,
    limit: 20,
  });
  await new PrismaReservationRepository(prisma).findMany({
    page: 2,
    limit: 1,
    userId,
    copyId,
    status: 'CONFIRMADA' as any,
  });
  query
    .mockResolvedValueOnce([{ id: resourceId }])
    .mockResolvedValueOnce([{ id: copyId }]);
  await new PrismaLoanRepository(prisma).findResourceHistory(resourceId, {
    page: 1,
    limit: 10,
  });
  expect(
    query.mock.calls.every(([plan]) => plan.ast && plan.meta.lane === 'dsl'),
  ).toBe(true);
});
