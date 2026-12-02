import { describe, expect, it } from 'vitest';
import { ListUsersUseCase } from '../src/modules/users/application/use-cases/list-users.use-case.js';
import { PrismaUserRepository } from '../src/modules/users/infrastructure/persistence/prisma/prisma-user.repository.js';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { inMemoryPrisma } from './helpers/in-memory-prisma.js';

function setup() {
  const db = inMemoryPrisma({
    usuarios: Array.from({ length: 26 }, (_, index) => ({
      id: `fixture-${String(index).padStart(2, '0')}`,
      nombre: index < 21 ? 'Persona de prueba' : `Ejemplo Mirador ${index}`,
      tipoUsuario: index === 25 ? 'DOCENTE' : 'ESTUDIANTE',
      vinculacionVigente: index !== 24,
      identificadorInstitucional: `TEST-${index}`,
      telefono: null,
      confianza: 90,
    })),
  });
  const repository = new PrismaUserRepository(db as unknown as PrismaService);
  return { db, list: new ListUsersUseCase(repository) };
}

describe('búsqueda paginada de usuarios sin conexión', () => {
  it('encuentra un apellido parcial con distinta caja más allá de la página original y cuenta sin paginar', async () => {
    const { db, list } = setup();
    const original = await list.execute({});
    expect(original.items).toHaveLength(20);
    expect(original.items.every((item) => item.name === 'Persona de prueba')).toBe(true);
    expect(original.total).toBe(26);

    const page = await list.execute({ name: '  rADor  ', page: 1, limit: 2 });
    const next = await list.execute({ name: 'rADor', page: 2, limit: 2 });
    const beyond = await list.execute({ name: 'rADor', page: 4, limit: 2 });
    expect(page).toMatchObject({ page: 1, limit: 2, total: 5 });
    expect(page.items.map((item) => item.id)).toEqual(['fixture-21', 'fixture-22']);
    expect(next).toMatchObject({ page: 2, limit: 2, total: 5 });
    expect(next.items.map((item) => item.id)).toEqual(['fixture-23', 'fixture-24']);
    expect(beyond).toEqual({ items: [], page: 4, limit: 2, total: 5 });
    expect(db.calls.filter((call) => call.count)).toHaveLength(4);
  });

  it('combina nombre, tipo, vinculación negativa e identificador exacto; ignora nombres cortos', async () => {
    const { list } = setup();
    const filters = { userType: 'ESTUDIANTE', hasCurrentAffiliation: false, institutionalId: ' TEST-24 ' };
    const match = await list.execute({ ...filters, name: 'MIRador' });
    expect(match.total).toBe(1);
    expect(match.items[0]?.id).toBe('fixture-24');
    expect(await list.execute({ ...filters, name: '  mi  ' })).toEqual(match);
    for (const override of [
      { institutionalId: 'TEST-2' }, { name: 'distinto' },
      { userType: 'DOCENTE' }, { hasCurrentAffiliation: true },
    ]) {
      expect(await list.execute({ ...filters, name: 'mirador', ...override }))
        .toMatchObject({ items: [], total: 0 });
    }
  });
});
