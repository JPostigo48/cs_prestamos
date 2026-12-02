import { describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill/full';
import { PrismaReservationRepository } from './prisma-reservation.repository.js';
import { inMemoryPrisma } from '../../../../../../test/helpers/in-memory-prisma.js';
import { categoryPolicyFixture } from '../../../../../../test/helpers/category-policy-fixture.js';
import { ReservationExpiryService } from '../../reservation-expiry.service.js';
import { DeadlineScheduler } from '../../deadline-scheduler.service.js';
import { PrismaInventoryRepository } from '../../../../inventory/infrastructure/persistence/prisma/prisma-inventory.repository.js';
import { ReservationStatus } from '../../../domain/entities/reservation.js';

const deadline = new Date('2026-11-04T10:30:00.123Z');
const after = new Date(deadline.getTime() + 1);
function setup(trust = 80) {
  const fixture = categoryPolicyFixture('category');
  const policy = fixture.versiones_regla.find(
    (r) => JSON.parse(r.descripcion).key === 'R-RES:LEVE',
  )!;
  // Dato persistido deliberadamente distinto al catálogo: no copiar 2 al runtime.
  policy.penalizacionPorcentual = '4.25';
  const db = inMemoryPrisma({
    ...fixture,
    usuarios: [
      { id: 'user', confianza: trust.toFixed(2), vinculacionVigente: true },
      { id: 'other', confianza: '95.00' },
    ],
    ejemplares: [{ id: 'copy', recursoId: 'resource', estado: 'RESERVADO', condicionFisica: 'APTO', habilitado: true }],
    recursos: [{ id: 'resource', categoriaId: 'category', activo: true }],
    categorias_recurso: [{ id: 'category', activo: true }],
    reservas: [
      {
        id: 'reservation',
        usuarioId: 'user',
        ejemplarId: 'copy',
        fechaSolicitada: new Date('2026-11-04T10:00:00.123Z'),
        fechaLimiteRecogida: deadline,
        duracionPrestamoHoras: 8,
        fechaRecogida: null,
        fechaCancelacion: null,
        motivoCancelacion: null,
        estado: 'CONFIRMADA',
        configurationSnapshot: {
          reservationEligibility: { confirmedAt: '2026-11-04T09:00:00Z', affiliation: true, trust },
          reservationNoShow: {
            termsVersionId: fixture.versiones_terminos[0].id,
            ruleVersionId: policy.id,
          },
        },
      },
    ],
  });
  db.rows('versiones_terminos')[0].createdAt = Temporal.Instant.from(
    '2026-11-01T00:00:00Z',
  );
  db.rows('reservas')[0].fechaSolicitada = Temporal.Instant.from(
    '2026-11-04T10:00:00.123Z',
  );
  db.rows('reservas')[0].createdAt = Temporal.Instant.from(
    '2026-11-04T09:00:00Z',
  );
  db.rows('reservas')[0].fechaLimiteRecogida = Temporal.Instant.from(
    deadline.toISOString(),
  );
  return { db, policy, repository: new PrismaReservationRepository(db as any) };
}

describe('vencimiento + NO_SHOW LEVE, repositorios reales con doble transaccional offline', () => {
  it.each([-1, 0])('no vence antes ni en el límite (%s ms)', async (offset) => {
    const { db, repository } = setup();
    expect(
      await repository.expire(new Date(deadline.getTime() + offset)),
    ).toEqual([]);
    expect(db.rows('reservas')[0].estado).toBe('CONFIRMADA');
    expect(db.rows('incumplimientos')).toHaveLength(0);
    expect(db.rows('usuarios')[0].confianza).toBe('80.00');
  });

  it('justo después registra una LEVE versionada, confianza, ejemplar, auditoría e historial', async () => {
    const { db, policy, repository } = setup();
    expect(await repository.expire(after)).toMatchObject([
      { id: 'reservation', status: 'VENCIDA', pickupDeadline: deadline },
    ]);
    expect(db.rows('incumplimientos')).toMatchObject([
      {
        reservaId: 'reservation',
        usuarioId: 'user',
        versionReglaId: policy.id,
        penalizacionAplicada: '4.25',
      },
    ]);
    expect(db.rows('sanciones')).toMatchObject([
      {
        estado: 'FINALIZADA',
        confianzaAnterior: '80.00',
        confianzaPosterior: '75.75',
        versionReglaId: policy.id,
      },
    ]);
    expect(db.rows('usuarios').map((r) => r.confianza)).toEqual([
      '75.75',
      '95.00',
    ]);
    expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
    expect(db.rows('prestamos')).toHaveLength(0);
    const audit = db.rows('auditorias_usuario');
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0].datosAnteriores)).toEqual({ confianza: 80 });
    expect(JSON.parse(audit[0].datosNuevos)).toMatchObject({
      confianza: 75.75,
      reservationId: 'reservation',
      sanctionId: db.rows('sanciones')[0].id,
      ruleVersionId: policy.id,
    });
    expect(
      (await repository.findMany({ userId: 'user', page: 1, limit: 20 })).items,
    ).toHaveLength(1);
    expect(
      (
        await repository.findMany({
          userId: 'user',
          status: ReservationStatus.CONFIRMED,
          page: 1,
          limit: 20,
        })
      ).total,
    ).toBe(0);
    const userLock = db.calls.findIndex(
      (p) => p.table === 'usuarios' && p.operation === 'update',
    );
    const claim = db.calls.findIndex(
      (p) => p.table === 'reservas' && p.operation === 'update',
    );
    expect(userLock).toBeLessThan(claim);
  });

  it('reintentos, reloj que retrocede y worker/listados no vuelven a descontar', async () => {
    const { db, repository } = setup();
    await repository.expire(after);
    await repository.expire(deadline);
    await repository.expire(after);
    await new ReservationExpiryService(repository).expire();
    expect(db.rows('incumplimientos')).toHaveLength(1);
    expect(db.rows('sanciones')).toHaveLength(1);
    expect(db.rows('auditorias_usuario')).toHaveLength(1);
    expect(db.rows('usuarios')[0].confianza).toBe('75.75');
  });

  it('el scheduler reconstruye y libera el mismo ejemplar legacy: las lecturas lo ofrecen y el segundo arranque no lo reencola', async () => {
    const { db, repository } = setup();
    delete db.rows('reservas')[0].configurationSnapshot.reservationEligibility;
    const inventory = new PrismaInventoryRepository(db as any);
    const prisma = Object.assign(db, { beforeDisconnect: vi.fn(), registerDeadlineSink: vi.fn() });
    const makeScheduler = () => new DeadlineScheduler(prisma as any, repository, {
      workSnapshot: vi.fn().mockResolvedValue([]), restrictionPage: vi.fn().mockResolvedValue([]),
      reconcileRestriction: vi.fn().mockResolvedValue(undefined), nextRestrictionStart: vi.fn().mockResolvedValue(null),
      workForUser: vi.fn().mockResolvedValue([]),
    } as any);
    const expire = vi.spyOn(repository, 'expireById');
    vi.useFakeTimers();
    vi.setSystemTime(after);
    const scheduler = makeScheduler();
    const restart = makeScheduler();
    try {
      expect(await inventory.countAvailableCopiesByResource('resource')).toBe(0);
      await expect(inventory.updateCopyState('copy', 'DISPONIBLE')).rejects.toMatchObject({ status: 409 });
      await scheduler.start();
      await vi.advanceTimersByTimeAsync(20);
      expect(await inventory.findCopyById('copy')).toMatchObject({ estado: 'DISPONIBLE' });
      expect(await inventory.countAvailableCopiesByResource('resource')).toBe(1);
      expect(expire).toHaveBeenCalledTimes(1);
      expect(db.rows('reservas')[0]).toMatchObject({
        estado: 'VENCIDA', motivoCancelacion: expect.stringContaining('NO_SHOW_ELIGIBILITY_EVIDENCE_MISSING'),
      });
      expect(db.rows('incumplimientos')).toHaveLength(0);
      expect(db.rows('sanciones')).toHaveLength(0);
      expect(db.rows('auditorias_usuario')).toHaveLength(0);
      expect(db.rows('usuarios')[0].confianza).toBe('80.00');
      expect(vi.getTimerCount()).toBe(0);
      await scheduler.onModuleDestroy();
      await restart.start();
      await vi.advanceTimersByTimeAsync(20);
      expect(expire).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      await expect(inventory.updateCopyState('copy', 'DISPONIBLE')).resolves.toMatchObject({ estado: 'DISPONIBLE' });
    } finally {
      await scheduler.onModuleDestroy();
      await restart.onModuleDestroy();
      vi.useRealTimers();
    }
  });

  it.each([true, false])('dos workers solo reclaman una vez con evidencia=%s', async (evidence) => {
    const { db, repository } = setup();
    if (!evidence) delete db.rows('reservas')[0].configurationSnapshot.reservationEligibility;
    const recordDeadline = vi.fn();
    Object.assign(db, { recordDeadline });
    const transaction = db.client.transaction.bind(db.client);
    // Serializa las transacciones como el bloqueo de usuario en PostgreSQL.
    // Este doble no demuestra concurrencia real del servidor SQL.
    let queue = Promise.resolve();
    db.client.transaction = (work) => {
      const next = queue.then(() => transaction(work));
      queue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    };
    const results = await Promise.all([
      repository.expire(after),
      repository.expire(after),
    ]);
    expect(results.flat()).toHaveLength(1);
    expect(db.rows('sanciones')).toHaveLength(evidence ? 1 : 0);
    expect(db.rows('usuarios')[0].confianza).toBe(evidence ? '75.75' : '80.00');
    expect(recordDeadline.mock.calls.filter(([, kind]) => kind === 'reservation')).toHaveLength(1);
    expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
  });

  it.each(['CANCELADA', 'RECOGIDA', 'VENCIDA'])(
    'no sanciona estados %s ni retroactivamente',
    async (status) => {
      const { db, repository } = setup();
      db.rows('reservas')[0].estado = status;
      expect(await repository.expire(after)).toEqual([]);
      expect(db.rows('incumplimientos')).toHaveLength(0);
    },
  );

  it.each(['incumplimientos', 'sanciones', 'auditorias_usuario'])(
    'fallo de %s revierte todo y permite reintentar',
    async (table) => {
      const { db, repository } = setup();
      const runtime = db.client.runtime();
      const query = runtime.query.bind(runtime);
      const spy = vi
        .spyOn(runtime, 'query')
        .mockImplementation(async (plan) => {
          if (plan.table === table && plan.operation === 'insert')
            throw new Error('simulated persistence failure');
          return query(plan);
        });
      expect(await repository.expire(after)).toEqual([]);
      expect(db.rows('reservas')[0].estado).toBe('CONFIRMADA');
      expect(db.rows('ejemplares')[0].estado).toBe('RESERVADO');
      expect(db.rows('usuarios')[0].confianza).toBe('80.00');
      for (const name of ['incumplimientos', 'sanciones', 'auditorias_usuario'])
        expect(db.rows(name)).toHaveLength(0);
      spy.mockRestore();
      await repository.expire(after);
      expect(db.rows('sanciones')).toHaveLength(1);
    },
  );

  it('el procesador focal no absorbe fallos de auditoría y revierte reclamación y liberación', async () => {
    const { db, repository } = setup();
    const runtime = db.client.runtime();
    const query = runtime.query.bind(runtime);
    const spy = vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      if (plan.table === 'auditorias_usuario' && plan.operation === 'insert')
        throw new Error('audit unavailable');
      return query(plan);
    });
    await expect(repository.expireById('reservation', after)).rejects.toThrow('audit unavailable');
    expect(db.rows('reservas')[0].estado).toBe('CONFIRMADA');
    expect(db.rows('ejemplares')[0].estado).toBe('RESERVADO');
    expect(db.rows('incumplimientos')).toHaveLength(0);
    spy.mockRestore();
    expect((await repository.expireById('reservation', after))?.status).toBe('VENCIDA');
  });

  it('si falla la liberación operativa revierte vencimiento, causal y señal; reintenta sin sancionar', async () => {
    const { db, repository } = setup();
    delete db.rows('reservas')[0].configurationSnapshot.reservationEligibility;
    const signal = vi.fn();
    Object.assign(db, { recordDeadline: signal });
    const runtime = db.client.runtime();
    const query = runtime.query.bind(runtime);
    const spy = vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      if (plan.table === 'ejemplares' && plan.operation === 'update') throw new Error('release unavailable');
      return query(plan);
    });
    await expect(repository.expireById('reservation', after)).rejects.toThrow('release unavailable');
    expect(db.rows('reservas')[0]).toMatchObject({ estado: 'CONFIRMADA', motivoCancelacion: null });
    expect(db.rows('ejemplares')[0].estado).toBe('RESERVADO');
    expect(signal).not.toHaveBeenCalled();
    spy.mockRestore();
    await expect(repository.expireById('reservation', after)).resolves.toMatchObject({ status: 'VENCIDA' });
    await expect(repository.expireById('reservation', after)).resolves.toBeNull();
    expect(signal).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'reservation', 'reservation');
    expect(db.rows('sanciones')).toHaveLength(0);
  });

  it.each(['pickup', 'cancel'] as const)('%s que cruza el plazo bajo locks comparte el vencimiento sin descuento', async (operation) => {
    const { db, repository } = setup();
    delete db.rows('reservas')[0].configurationSnapshot.reservationEligibility;
    const runtime = db.client.runtime();
    const query = runtime.query.bind(runtime);
    vi.useFakeTimers();
    vi.setSystemTime(deadline);
    const spy = vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      if (plan.table === 'usuarios' && plan.operation === 'update') vi.setSystemTime(after);
      return query(plan);
    });
    try {
      await expect(operation === 'pickup' ? repository.pickup('reservation', deadline) : repository.cancel({
        reservationId: 'reservation', userId: 'user', cancelledAt: deadline, reason: 'solicitud',
      })).rejects.toThrow('La ventana de recogida venció.');
      expect(db.rows('reservas')[0]).toMatchObject({ estado: 'VENCIDA',
        motivoCancelacion: expect.stringContaining('NO_SHOW_ELIGIBILITY_EVIDENCE_MISSING') });
      expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
      expect(db.rows('incumplimientos')).toHaveLength(0);
      expect(db.rows('prestamos')).toHaveLength(0);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each([
    'kind',
    'categoryId',
    'severity',
    'suspension',
    'version',
    'missing',
  ])('una política incorrecta (%s) no impide el vencimiento operativo ni autoriza un descuento', async (invalid) => {
    const { db, repository } = setup();
    const version = db
      .rows('versiones_regla')
      .find((r) => JSON.parse(r.descripcion).key === 'R-RES:LEVE')!;
    const metadata = JSON.parse(version.descripcion);
    if (invalid === 'kind') metadata.kind = 'DAMAGE';
    if (invalid === 'categoryId') metadata.categoryId = 'another-category';
    if (invalid === 'severity') metadata.severity = 'GRAVE';
    if (invalid === 'suspension') version.tipoSuspension = 'TEMPORAL';
    if (invalid === 'version')
      db.rows(
        'reservas',
      )[0].configurationSnapshot.reservationNoShow.ruleVersionId =
        'other-version';
    if (invalid === 'missing')
      db.rows('versiones_regla').splice(
        db.rows('versiones_regla').indexOf(version),
        1,
      );
    version.descripcion = JSON.stringify(metadata);
    expect(await repository.expire(after)).toMatchObject([{ status: 'VENCIDA',
      cancellationReason: expect.stringContaining('inasistencia no acreditable') }]);
    expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
    expect(db.rows('usuarios')[0].confianza).toBe('80.00');
    expect(db.rows('sanciones')).toHaveLength(0);
  });

  it('una referencia histórica incompatible no deshace la falta acreditada anterior ni se sanciona retroactivamente', async () => {
    const { db, repository } = setup();
    const damaged = db.rows('reservas')[0]!;
    damaged.configurationSnapshot.reservationNoShow.ruleVersionId = 'different-rule';
    const healthy = { ...damaged, id: 'healthy', ejemplarId: 'healthy-copy',
      configurationSnapshot: { reservationEligibility: damaged.configurationSnapshot.reservationEligibility, reservationNoShow: {
        ...damaged.configurationSnapshot.reservationNoShow,
        ruleVersionId: db.rows('versiones_regla').find((r) => JSON.parse(r.descripcion).key === 'R-RES:LEVE')!.id,
      } } };
    db.rows('reservas').push(healthy);
    db.rows('ejemplares').push({ ...db.rows('ejemplares')[0]!, id: 'healthy-copy' });
    await expect(repository.expireById('reservation', after)).rejects.toThrow('reserva anterior pendiente');
    expect(await repository.expireById('healthy', after)).toMatchObject({ status: 'VENCIDA' });
    await expect(repository.expireById('reservation', after)).resolves.toMatchObject({
      status: 'VENCIDA', cancellationReason: expect.stringContaining('NO_SHOW_RULE_MISMATCH'),
    });
    expect(db.rows('ejemplares')[0]!.estado).toBe('DISPONIBLE');
    expect(db.rows('incumplimientos').map(r => r.reservaId)).toEqual(['healthy']);
    expect(db.rows('usuarios')[0]!.confianza).toBe('75.75');
    db.rows('reservas')[0]!.configurationSnapshot.reservationNoShow.ruleVersionId = healthy.configurationSnapshot.reservationNoShow.ruleVersionId;
    expect(await repository.expireById('reservation', after)).toBeNull();
    expect(db.rows('incumplimientos').map(r => r.reservaId)).toEqual(['healthy']);
  });

  it('no interpreta una publicación malformada del snapshot como ausencia recuperable por fallback', async () => {
    const { db, repository } = setup();
    db.rows('reservas')[0]!.configurationSnapshot.reservationNoShow.termsVersionId = 'not-a-uuid';
    await expect(repository.expireById('reservation', after)).resolves.toMatchObject({
      status: 'VENCIDA', cancellationReason: expect.stringContaining('NO_SHOW_REFERENCE_INVALID'),
    });
    expect(db.rows('ejemplares')[0]!.estado).toBe('DISPONIBLE');
    expect(db.rows('incumplimientos')).toHaveLength(0);
  });

  it('usa la publicación histórica aunque haya otra actual con una penalización distinta', async () => {
    const { db, policy, repository } = setup();
    delete db.rows('reservas')[0].configurationSnapshot.reservationNoShow;
    const newerId = '123e4567-e89b-42d3-a456-426614174088';
    db.rows('versiones_regla').push({
      ...db.rows('versiones_regla').find((r) => r.id === policy.id),
      id: newerId,
      penalizacionPorcentual: '9.00',
    });
    db.rows('versiones_terminos').push({
      id: 'later',
      numero: 2,
      titulo: 'posterior',
      createdAt: Temporal.Instant.from('2026-11-04T09:30:00Z'),
      contenido: `<!-- epcc.policy-versions/v1: ${JSON.stringify([newerId])} -->`,
    });
    // La publicación posterior incompleta deja indeterminada la política de
    // acceso actual: no sustituir el snapshot histórico ni descontar a ciegas.
    await repository.expire(after);
    expect(db.rows('sanciones')).toHaveLength(0);
    expect(db.rows('usuarios')[0].confianza).toBe('80.00');
  });

  it.each([0, 1.5])('confianza crítica %s sin saldo histórico cierra sin atribuir una inasistencia', async (trust) => {
    const { db, repository } = setup(trust);
    await expect(repository.expireById('reservation', after)).resolves.toMatchObject({ status: 'VENCIDA',
      cancellationReason: expect.stringContaining('NO_SHOW_ELIGIBILITY_UNDETERMINED') });
    expect(db.rows('usuarios')[0].confianza).toBe(trust.toFixed(2));
    expect(db.rows('incumplimientos')).toHaveLength(0);
    expect(db.rows('sanciones')).toHaveLength(0);
  });

  it('el mismo titular escala a MODERADA y GRAVE sin recalcular los hechos previos', async () => {
    const { db, policy, repository } = setup();
    await repository.expire(after);
    const second = {
      ...db.rows('reservas')[0],
      id: 'second',
      estado: 'CONFIRMADA',
    };
    db.rows('reservas').push(second);
    db.rows('ejemplares')[0].estado = 'RESERVADO';
    await repository.expire(after);
    db.rows('reservas').push({ ...second, id: 'third', estado: 'CONFIRMADA' });
    db.rows('ejemplares')[0].estado = 'RESERVADO';
    await repository.expire(after);
    expect(db.rows('incumplimientos').map(r => r.penalizacionAplicada)).toEqual(['4.25', '3.00', '5.00']);
    expect(db.rows('sanciones').map((r) => r.versionReglaId)).toEqual([
      policy.id,
      db.rows('versiones_regla').find((r) => JSON.parse(r.descripcion).key === 'R-RES:MODERADA')!.id,
      db.rows('versiones_regla').find((r) => JSON.parse(r.descripcion).key === 'R-RES:GRAVE')!.id,
    ]);
    expect(db.rows('usuarios')[0].confianza).toBe('67.75');
  });

  it('un antecedente absuelto no cuenta en la ventana móvil de la siguiente reserva', async () => {
    const { db, policy, repository } = setup();
    await repository.expire(after);
    db.rows('sanciones')[0].estado = 'ABSUELTA';
    db.rows('ejemplares')[0].estado = 'RESERVADO';
    db.rows('reservas').push({ ...db.rows('reservas')[0], id: 'second', estado: 'CONFIRMADA' });
    expect((await repository.expireById('second', after))?.status).toBe('VENCIDA');
    expect(db.rows('sanciones').map(r => r.versionReglaId)).toEqual([policy.id, policy.id]);
  });

  it('excluye el extremo inferior de treinta días al escoger la variante', async () => {
    const { db, policy, repository } = setup();
    await repository.expire(after);
    const nextDeadline = new Date(deadline.getTime() + 30 * 86400000);
    db.rows('reservas').push({ ...db.rows('reservas')[0], id: 'second', estado: 'CONFIRMADA',
      fechaLimiteRecogida: Temporal.Instant.from(nextDeadline.toISOString()) });
    db.rows('ejemplares')[0].estado = 'RESERVADO';
    await repository.expireById('second', new Date(nextDeadline.getTime() + 1));
    expect(db.rows('sanciones').map(r => r.versionReglaId)).toEqual([policy.id, policy.id]);
  });

  it('simultáneas: difiere la de ID posterior hasta cerrar la anterior, sin descuentos duplicados', async () => {
    const { db, repository } = setup();
    db.rows('ejemplares').push({ ...db.rows('ejemplares')[0], id: 'copy-a' });
    db.rows('reservas').push({ ...db.rows('reservas')[0], id: 'aaa', ejemplarId: 'copy-a' });
    await expect(repository.expireById('reservation', after)).rejects.toMatchObject({ status: 503 });
    expect(db.rows('incumplimientos')).toHaveLength(0);
    expect((await repository.expireById('aaa', after))?.status).toBe('VENCIDA');
    expect((await repository.expireById('reservation', after))?.status).toBe('VENCIDA');
    expect(db.rows('sanciones').map(r => r.versionReglaId)).toEqual([
      db.rows('versiones_regla').find(r => JSON.parse(r.descripcion).key === 'R-RES:LEVE')!.id,
      db.rows('versiones_regla').find(r => JSON.parse(r.descripcion).key === 'R-RES:MODERADA')!.id,
    ]);
    expect(db.rows('usuarios')[0].confianza).toBe('72.75');
    expect(db.rows('prestamos')).toHaveLength(0);
  });

  it.each([false, true])('una predecesora no acreditable (falta sin sanción=%s) no retiene ninguno de los ejemplares', async (partial) => {
    const { db, repository } = setup();
    const current = db.rows('reservas')[0];
    const previous = { ...current, id: 'aaa', ejemplarId: 'copy-a', configurationSnapshot: null };
    db.rows('reservas').push(previous);
    db.rows('ejemplares').push({ ...db.rows('ejemplares')[0], id: 'copy-a' });
    if (partial) await db.client.runtime().query((db.sql.public as any).incumplimientos.insert([{
      reservaId: previous.id, usuarioId: current.usuarioId,
    }]).build());
    await expect(repository.expireById(current.id, after)).rejects.toThrow('reserva anterior pendiente');
    expect(await repository.expireById(previous.id, after)).toMatchObject({ status: 'VENCIDA',
      cancellationReason: expect.stringContaining(partial ? 'NO_SHOW_ANTECEDENT_INCOMPATIBLE' : 'NO_SHOW_ELIGIBILITY_EVIDENCE_MISSING') });
    expect(await repository.expireById(current.id, after)).toMatchObject({ status: 'VENCIDA',
      cancellationReason: expect.stringContaining('NO_SHOW_ANTECEDENT_UNDETERMINED') });
    expect(db.rows('ejemplares').map(r => r.estado)).toEqual(['DISPONIBLE', 'DISPONIBLE']);
    expect(db.rows('incumplimientos')).toHaveLength(partial ? 1 : 0);
    expect(db.rows('sanciones')).toHaveLength(0);
    expect(db.rows('usuarios')[0].confianza).toBe('80.00');
    expect(await repository.expire(after)).toEqual([]);
  });

  it('barrido ordena por vencimiento antes del ID y no bloquea al titular ajeno', async () => {
    const { db, repository } = setup();
    db.rows('ejemplares').push({ ...db.rows('ejemplares')[0], id: 'copy-a' },
      { ...db.rows('ejemplares')[0], id: 'copy-other' });
    db.rows('usuarios')[1].vinculacionVigente = true;
    db.rows('reservas').push({ ...db.rows('reservas')[0], id: 'aaa', ejemplarId: 'copy-a',
      fechaLimiteRecogida: Temporal.Instant.fromEpochMilliseconds(deadline.getTime() + 1000) },
      { ...db.rows('reservas')[0], id: 'other-reservation', usuarioId: 'other', ejemplarId: 'copy-other' });
    const result = await repository.expire(new Date(deadline.getTime() + 1001));
    expect(result.map(r => r.id)).toEqual(['other-reservation', 'reservation', 'aaa']);
    expect(db.rows('incumplimientos')).toHaveLength(3);
  });

  it('cambio de vinculación posterior al plazo no acredita retroactivamente elegibilidad', async () => {
    const { db, repository } = setup();
    await db.client.runtime().query((db.sql.public as any).auditorias_usuario.insert([{
      usuarioId: 'user', accion: 'VINCULACION_ACTUALIZADA',
      fecha: Temporal.Instant.fromEpochMilliseconds(deadline.getTime() + 1),
      datosNuevos: JSON.stringify({ user: { hasCurrentAffiliation: true } }),
    }]).returning('id').build());
    await expect(repository.expireById('reservation', after)).resolves.toMatchObject({ status: 'VENCIDA',
      cancellationReason: expect.stringContaining('NO_SHOW_ELIGIBILITY_UNDETERMINED') });
    expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
    expect(db.rows('sanciones')).toHaveLength(0);
  });

  it('snapshot legacy sin prueba de elegibilidad y confianza restablecida después: sin descuento', async () => {
    const { db, repository } = setup();
    delete db.rows('reservas')[0].configurationSnapshot.reservationEligibility;
    await expect(repository.expireById('reservation', after)).resolves.toMatchObject({ status: 'VENCIDA',
      cancellationReason: expect.stringContaining('NO_SHOW_ELIGIBILITY_EVIDENCE_MISSING') });
    expect(db.rows('incumplimientos')).toHaveLength(0);
  });

  it('una actualización de confianza posterior no habilita sancionar aun con saldo hoy favorable', async () => {
    const { db, repository } = setup();
    await db.client.runtime().query((db.sql.public as any).auditorias_usuario.insert([{
      usuarioId: 'user', accion: 'CONFIANZA_ACTUALIZADA',
      fecha: Temporal.Instant.fromEpochMilliseconds(deadline.getTime() + 1),
      datosAnteriores: JSON.stringify({ confianza: 1 }),
      datosNuevos: JSON.stringify({ confianza: 80 }),
    }]).returning('id').build());
    await expect(repository.expireById('reservation', after)).resolves.toMatchObject({ status: 'VENCIDA',
      cancellationReason: expect.stringContaining('NO_SHOW_ELIGIBILITY_UNDETERMINED') });
    expect(db.rows('incumplimientos')).toHaveLength(0);
  });

  it('sanción anterior al plazo cancela sin falta; posterior al hecho no borra la falta', async () => {
    const before = setup();
    const historical = { id: 'historic', usuarioId: 'user', estado: 'FINALIZADA',
      fechaInicio: Temporal.Instant.fromEpochMilliseconds(deadline.getTime() - 1000),
      fechaFin: Temporal.Instant.fromEpochMilliseconds(deadline.getTime() + 1000) };
    await before.db.client.runtime().query((before.db.sql.public as any).sanciones.insert([historical]).returning('id').build());
    expect(await before.repository.expireById('reservation', after)).toBeNull();
    expect(before.db.rows('reservas')[0].estado).toBe('CANCELADA');
    expect(before.db.rows('incumplimientos')).toHaveLength(0);
    expect(before.db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
    expect(before.db.rows('incumplimientos')).toHaveLength(0);

    const later = setup();
    await later.db.client.runtime().query((later.db.sql.public as any).sanciones.insert([{ ...historical, estado: 'ACTIVA',
      fechaInicio: Temporal.Instant.fromEpochMilliseconds(deadline.getTime() + 1), fechaFin: null }]).returning('id').build());
    expect((await later.repository.expireById('reservation', after))?.status).toBe('VENCIDA');
    expect(later.db.rows('incumplimientos')).toHaveLength(1);
    expect(later.db.rows('usuarios')[0].confianza).toBe('75.75');
  });

  it('esquema pendiente devuelve 503 controlado sin efectos', async () => {
    const { db, repository } = setup();
    vi.spyOn(db.client.runtime(), 'query').mockRejectedValueOnce(
      Object.assign(new Error('missing column'), { code: '42703' }),
    );
    await expect(repository.expire(after)).rejects.toMatchObject({
      status: 503,
    });
    expect(db.rows('reservas')[0].estado).toBe('CONFIRMADA');
    expect(db.rows('usuarios')[0].confianza).toBe('80.00');
  });

  it.each(['FINALIZADA', 'ABSUELTA'])('conserva la falta registrada (%s) aunque no quede evidencia de elegibilidad', async (status) => {
    const { db, policy, repository } = setup();
    await repository.expire(after);
    db.rows('sanciones')[0].estado = status;
    const reservation = db.rows('reservas')[0];
    const snapshot = reservation.configurationSnapshot;
    // Simula un antecedente consolidado con estado de reserva aún pendiente.
    reservation.estado = 'CONFIRMADA';
    reservation.configurationSnapshot = null;
    db.rows('ejemplares')[0].estado = 'RESERVADO';
    await repository.expire(after);
    expect(db.rows('sanciones')).toHaveLength(1);
    expect(db.rows('sanciones')[0].estado).toBe(status);
    expect(db.rows('reservas')[0].estado).toBe('VENCIDA');
    expect(db.rows('usuarios')[0].confianza).toBe('75.75');
    db.rows('reservas').push({ ...reservation, id: 'second', estado: 'CONFIRMADA', configurationSnapshot: snapshot });
    db.rows('ejemplares')[0].estado = 'RESERVADO';
    await repository.expire(after);
    expect(db.rows('sanciones').map(r => r.versionReglaId)).toEqual([policy.id,
      status === 'ABSUELTA' ? policy.id : db.rows('versiones_regla').find(r => JSON.parse(r.descripcion).key === 'R-RES:MODERADA')!.id]);
  });

  it.each([
    ['ACTIVO', true], ['ACTIVO', false], ['PLANIFICADO', false],
  ] as const)('no libera un ejemplar ocupado por préstamo %s (historia acreditable=%s)', async (status, evidence) => {
    const { db, repository } = setup();
    if (!evidence) db.rows('reservas')[0].configurationSnapshot = null;
    await db.client
      .runtime()
      .query(
        (db.sql.public as any).prestamos
          .insert([{ id: 'loan', ejemplarId: 'copy', estado: status }])
          .build(),
      );
    expect(await repository.expire(after)).toHaveLength(1);
    expect(db.rows('ejemplares')[0].estado).toBe('NO_DISPONIBLE');
    expect(db.rows('reservas')[0].estado).toBe('VENCIDA');
    expect(db.rows('prestamos')[0].estado).toBe(status);
    expect(await new PrismaInventoryRepository(db as any).countAvailableCopiesByResource('resource')).toBe(0);
  });

  it('una mora sin política histórica no retiene el ejemplar de la reserva ni cierra el préstamo activo', async () => {
    const { db, repository } = setup();
    const loan = { id: 'unrelated-active-loan', usuarioId: 'user', ejemplarId: 'other-copy', estado: 'ACTIVO',
      configurationSnapshot: null, reservaId: null, fechaFin: Temporal.Instant.fromEpochMilliseconds(deadline.getTime() - 1) };
    await db.client.runtime().query((db.sql.public as any).prestamos.insert([loan]).build());
    vi.useFakeTimers();
    vi.setSystemTime(after);
    try {
      await expect(repository.expireById('reservation', after)).resolves.toMatchObject({ status: 'VENCIDA',
        cancellationReason: expect.stringContaining('HISTORICAL_REFERENCE_MISSING') });
      expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
      expect(db.rows('prestamos')).toEqual([loan]);
      expect(db.rows('incumplimientos')).toHaveLength(0);
      expect(db.rows('sanciones')).toHaveLength(0);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ['ejemplares', { condicionFisica: 'DANADO' }, 'NO_DISPONIBLE'],
    ['ejemplares', { habilitado: false }, 'NO_DISPONIBLE'],
    ['recursos', { activo: false }, 'NO_DISPONIBLE'],
    ['categorias_recurso', { activo: false }, 'NO_DISPONIBLE'],
    ['ejemplares', { estado: 'PRESTADO' }, 'PRESTADO'],
  ] as const)('vence sin fabricar disponibilidad ante %s %j', async (table, change, physicalStatus) => {
    const { db, repository } = setup();
    db.rows('reservas')[0].configurationSnapshot = null;
    Object.assign(db.rows(table)[0], change);
    await expect(repository.expireById('reservation', after)).resolves.toMatchObject({ status: 'VENCIDA' });
    expect(db.rows('ejemplares')[0].estado).toBe(physicalStatus);
    expect(db.rows(table)[0]).toMatchObject(change);
    expect(await new PrismaInventoryRepository(db as any).countAvailableCopiesByResource('resource')).toBe(0);
    expect(db.rows('sanciones')).toHaveLength(0);
  });
});
