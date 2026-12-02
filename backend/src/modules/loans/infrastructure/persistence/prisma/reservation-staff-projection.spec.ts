import { expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill/full';
import { inMemoryPrisma } from '../../../../../../test/helpers/in-memory-prisma.js';
import { PrismaReservationRepository } from './prisma-reservation.repository.js';
import { ReservationStatus } from '../../../domain/entities/reservation.js';

it('proyecta categoría real y último bloqueo solo para la página staff con consultas constantes', async () => {
  const instant = (hour: number) => Temporal.Instant.from(`2026-12-01T${String(hour).padStart(2, '0')}:00:00Z`);
  const db = inMemoryPrisma({
    reservas: [1, 2, 3].map(i => ({ id: `r${i}`, usuarioId: i === 2 ? 'u2' : 'u1', ejemplarId: `c${i}`,
      estado: 'CONFIRMADA', fechaSolicitada: null, fechaLimiteRecogida: null,
      duracionPrestamoHoras: 8, fechaRecogida: null, fechaCancelacion: null, motivoCancelacion: null })),
    ejemplares: [1, 2, 3].map(i => ({ id: `c${i}`, recursoId: `resource${i}` })),
    recursos: [1, 2, 3].map(i => ({ id: `resource${i}`, categoriaId: i === 2 ? 'catB' : 'catA' })),
    categorias_recurso: [{ id: 'catA', nombre: 'Equipos audiovisuales' }, { id: 'catB', nombre: 'Libros' }],
  });
  db.rows('reservas').forEach((row, index) => {
    row.fechaSolicitada = instant(index + 1);
    row.fechaLimiteRecogida = instant(index + 2);
  });
  const runtime = db.client.runtime();
  const query = runtime.query.bind(runtime);
  vi.spyOn(runtime, 'query').mockImplementation(async (plan: any) => {
    if (plan.text?.includes('DISTINCT ON ("usuarioId")')) {
      expect(JSON.parse(plan.values[0])).toEqual(['u1', 'u2']);
      return [{ usuarioId: 'u1', accion: 'BLOQUEO_INSTITUCIONAL_LEVANTADO' },
        { usuarioId: 'u2', accion: 'BLOQUEO_INSTITUCIONAL_APLICADO' }];
    }
    return query(plan);
  });
  const repository = new PrismaReservationRepository(db as any);
  const page = await repository.findMany({ page: 1, limit: 2, status: ReservationStatus.CONFIRMED }, true);
  expect(page.total).toBe(3);
  expect(page.items.map(item => [item.id, item.categoryName, item.institutionalBlocked])).toEqual([
    ['r3', 'Equipos audiovisuales', false], ['r2', 'Libros', true],
  ]);
  expect(db.calls.filter(call => call.operation === 'select')).toHaveLength(6); // conteo, filas, préstamos, ejemplares, recursos, categorías
  expect(runtime.query).toHaveBeenCalledTimes(7); // + última transición agrupada, no una por titular
  const personal = await repository.findMany({ page: 1, limit: 2, userId: 'u1' });
  expect(personal.items[0]).not.toHaveProperty('institutionalBlocked');
  expect(personal.items[0]).not.toHaveProperty('categoryName');
});
