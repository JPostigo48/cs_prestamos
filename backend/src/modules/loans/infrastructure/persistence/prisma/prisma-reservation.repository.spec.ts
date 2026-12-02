import { describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill/full';
import { PrismaReservationRepository } from './prisma-reservation.repository.js';
import { ConflictException } from '@nestjs/common';
import { inMemoryPrisma } from '../../../../../../test/helpers/in-memory-prisma.js';
import { categoryPolicyFixture } from '../../../../../../test/helpers/category-policy-fixture.js';
import * as noShow from '../../integration/reservation-no-show.js';

describe('PrismaReservationRepository', () => {
  it('rechaza nuevas reservas y entregas de un titular bloqueado sin cancelar reservas existentes', async () => {
    const db = inMemoryPrisma({
      usuarios: [{ id: 'user', tipoUsuario: 'DOCENTE', vinculacionVigente: true, confianza: '75.00' }],
      auditorias_usuario: [{ id: 'audit', usuarioId: 'user', accion: 'BLOQUEO_INSTITUCIONAL_APLICADO',
        fecha: null, datosNuevos: JSON.stringify({ blocked: true, reason: 'MATRICULA', justification: 'Sin matrícula', actor: { accountId: 'admin', userId: 'admin' }, startedAt: '2026-11-01T00:00:00.000Z', changedAt: '2026-11-01T00:00:00.000Z' }) }],
      reservas: [{ id: 'reservation', usuarioId: 'user', ejemplarId: 'copy', estado: 'CONFIRMADA', fechaLimiteRecogida: null, duracionPrestamoHoras: 8 }],
      ejemplares: [{ id: 'copy', recursoId: 'resource', estado: 'RESERVADO', habilitado: true, condicionFisica: 'APTO' }],
      recursos: [{ id: 'resource', categoriaId: 'category', activo: true }],
      categorias_recurso: [{ id: 'category', activo: true }],
    });
    db.rows('auditorias_usuario')[0].fecha = Temporal.Instant.from('2026-11-01T00:00:00Z');
    db.rows('reservas')[0].fechaLimiteRecogida = Temporal.Instant.from('2035-01-01T00:00:00Z');
    const repo = new PrismaReservationRepository(db as any);
    await expect(repo.create({ userId: 'user', copyId: 'copy', enforceSingleOpenOperation: false,
      requestedAt: new Date(), loanDurationHours: 8 })).rejects.toThrow(ConflictException);
    await expect(repo.pickup('reservation', new Date())).rejects.toThrow(ConflictException);
    expect(db.rows('reservas')[0].estado).toBe('CONFIRMADA');
    expect(db.rows('prestamos')).toHaveLength(0);
  });
  it.each([true, false])(
    'rejects inactive users even when single-operation enforcement is %s',
    async (enforceSingleOpenOperation) => {
      const db = inMemoryPrisma({
        usuarios: [{ id: 'user', vinculacionVigente: false }],
        ejemplares: [{ id: 'copy', recursoId: 'resource', estado: 'DISPONIBLE' }],
        recursos: [{ id: 'resource', categoriaId: 'category' }],
        categorias_recurso: [{ id: 'category' }],
      });
      const repository = new PrismaReservationRepository(db as any);
      await expect(
        repository.create({
          userId: 'user',
          copyId: 'copy',
          enforceSingleOpenOperation,
          requestedAt: new Date(),
          loanDurationHours: 8,
        }),
      ).rejects.toThrow(ConflictException);
      expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
      expect(db.rows('reservas')).toHaveLength(0);
    },
  );

  it('expires confirmed reservations and releases copies in one transaction', async () => {
    const row = {
      id: 'reservation-1',
      usuarioId: 'user-1',
      ejemplarId: 'copy-1',
      fechaSolicitada: Temporal.Instant.from('2026-10-21T10:00:00.123Z'),
      fechaLimiteRecogida: Temporal.Instant.from('2026-10-21T10:30:00.123Z'),
      duracionPrestamoHoras: 8,
      fechaRecogida: null,
      fechaCancelacion: null,
      estado: 'CONFIRMADA',
      motivoCancelacion: null,
      configurationSnapshot: {
        reservationEligibility: { confirmedAt: '2026-10-21T09:00:00Z', affiliation: true, trust: 80 },
      },
    };
    const register = vi.fn(async () => undefined);
    const prepare = vi.spyOn(noShow, 'prepareReservationNoShow').mockResolvedValue(register);
    const db = inMemoryPrisma({
      ...categoryPolicyFixture('category'),
      usuarios: [{ id: 'user-1', vinculacionVigente: true, confianza: '80.00' }],
      reservas: [{ ...row, fechaSolicitada: null, fechaLimiteRecogida: null }],
      ejemplares: [{ id: 'copy-1', recursoId: 'resource', estado: 'RESERVADO', condicionFisica: 'APTO', habilitado: true }],
      recursos: [{ id: 'resource', categoriaId: 'category', activo: true }],
      categorias_recurso: [{ id: 'category', activo: true }],
    });
    Object.assign(db.rows('reservas')[0], row);
    const groups: (typeof db.calls)[] = [];
    const transaction = db.client.transaction.bind(db.client);
    vi.spyOn(db.client, 'transaction').mockImplementation(async (work) => {
      const start = db.calls.length;
      const result = await transaction(work);
      groups.push(db.calls.slice(start));
      return result;
    });
    const repository = new PrismaReservationRepository(db as any);
    await expect(
      repository.expire(new Date('2026-10-21T10:31:00.000Z')),
    ).resolves.toMatchObject([
      {
        id: 'reservation-1',
        status: 'VENCIDA',
        requestedAt: new Date('2026-10-21T10:00:00.123Z'),
        cancelledAt: new Date('2026-10-21T10:31:00.000Z'),
        pickedUpAt: null,
      },
    ]);
    const expiryWrites = groups.at(-1)!.filter((p) => p.operation === 'update');
    expect(expiryWrites.map((p) => p.table)).toEqual([
      'usuarios',
      'reservas',
      'ejemplares',
    ]);
    expect(db.rows('ejemplares')[0].estado).toBe('DISPONIBLE');
    expect(prepare).toHaveBeenCalledExactlyOnceWith(
      db,
      db.client.runtime(),
      expect.objectContaining({ id: row.id, estado: 'CONFIRMADA' }),
      new Date('2026-10-21T10:30:00.123Z'),
    );
    expect(register).toHaveBeenCalledOnce();
    prepare.mockRestore();
  });
});
