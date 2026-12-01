import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PrismaInventoryRepository } from './prisma-inventory.repository.js';
import { inMemoryPrisma } from '../../../../../../test/helpers/in-memory-prisma.js';
import { inventorySchema } from '../../../../../../test/helpers/inventory-schema.js';

describe('PrismaInventoryRepository', () => {
  const query = { sql: 'QUERY' };
  let repository: PrismaInventoryRepository;
  let runtime: {
    query: ReturnType<typeof vi.fn<(...args: any[]) => Promise<any[]>>>;
    execute: ReturnType<typeof vi.fn>;
  };
  let builders: Record<string, any>;
  let prisma: any;

  beforeEach(() => {
    runtime = {
      query: vi.fn().mockResolvedValue([{ id: 'row-1' }]),
      execute: vi.fn().mockResolvedValue({ count: 1 }),
    };
    builders = {};
    const table = (name: string) => {
      const builder = {
        select: vi.fn().mockImplementation(() => builder),
        insert: vi.fn().mockImplementation(() => builder),
        update: vi.fn().mockImplementation(() => builder),
        delete: vi.fn().mockImplementation(() => builder),
        where: vi.fn().mockImplementation(() => builder),
        limit: vi.fn().mockImplementation(() => builder),
        offset: vi.fn().mockImplementation(() => builder),
        returning: vi.fn().mockImplementation(() => builder),
        build: vi.fn().mockReturnValue(query),
      };
      builders[name] = builder;
      return builder;
    };
    prisma = {
      schemaCapabilities: inMemoryPrisma().schemaCapabilities,
      sql: {
        public: {
          categorias_recurso: table('categorias_recurso'),
          recursos: table('recursos'),
          ejemplares: table('ejemplares'),
          observaciones_ejemplar: table('observaciones_ejemplar'),
          prestamos: table('prestamos'),
          reservas: table('reservas'),
          inspecciones_devolucion: table('inspecciones_devolucion'),
          versiones_regla: table('versiones_regla'),
          versiones_terminos: table('versiones_terminos'),
          auditorias_usuario: table('auditorias_usuario'),
        },
      },
      client: {
        raw: inMemoryPrisma().client.raw,
        runtime: vi.fn().mockReturnValue(runtime),
        transaction: vi.fn((work) =>
          work({
            query: (plan: any) =>
              plan.text?.includes('pg_catalog.pg_class')
                ? Promise.resolve([
                    { metadata: JSON.stringify(inventorySchema()) },
                  ])
                : runtime.query(plan),
          }),
        ),
      },
    };
    repository = new PrismaInventoryRepository(prisma);
  });

  it.each([
    [
      'createCategory',
      () =>
        repository.createCategory({
          nombre: 'Libros',
          tiempoMaximoPrestamoDias: 14,
        }),
      'categorias_recurso',
      'insert',
      'query',
    ],
    [
      'findCategoryById',
      () => repository.findCategoryById('cat-1'),
      'categorias_recurso',
      'select',
      'query',
    ],
    [
      'countResourcesByCategory',
      () => repository.countResourcesByCategory('cat-1'),
      'recursos',
      'select',
      'query',
    ],
    [
      'findResourceById',
      () => repository.findResourceById('resource-1'),
      'recursos',
      'select',
      'query',
    ],
    [
      'countCopiesByResource',
      () => repository.countCopiesByResource('resource-1'),
      'ejemplares',
      'select',
      'query',
    ],
    [
      'countAvailableCopiesByResource',
      () => repository.countAvailableCopiesByResource('resource-1'),
      'ejemplares',
      'select',
      'query',
    ],
    [
      'findCopiesByResource',
      () => repository.findCopiesByResource('resource-1'),
      'ejemplares',
      'select',
      'query',
    ],
    [
      'findCopyById',
      () => repository.findCopyById('copy-1'),
      'ejemplares',
      'select',
      'query',
    ],
    [
      'createObservation',
      () =>
        repository.createObservation({
          ejemplarId: 'copy-1',
          descripcion: 'Nota',
        }),
      'observaciones_ejemplar',
      'insert',
      'query',
    ],
    [
      'findObservationsByCopy',
      () => repository.findObservationsByCopy('copy-1'),
      'observaciones_ejemplar',
      'select',
      'query',
    ],
  ])(
    'builds and executes %s through query',
    async (_name, operation, table, builderMethod, runtimeMethod) => {
      if (_name === 'countAvailableCopiesByResource')
        runtime.query.mockResolvedValue([
          { id: 'resource-1', categoriaId: 'cat-1', activo: true },
        ]);
      await operation();
      expect(builders[table][builderMethod]).toHaveBeenCalled();
      expect(builders[table].build).toHaveBeenCalled();
      expect(
        runtime[runtimeMethod as keyof typeof runtime],
      ).toHaveBeenCalledWith(query);
    },
  );

  it('desactiva ejemplares sin borrar historial y borra categorías vacías con exclusión previa', async () => {
    const db = inMemoryPrisma({
      categorias_recurso: [{ id: 'cat-1', nombre: 'Test', activo: true }],
      recursos: [{ id: 'resource-1', categoriaId: 'cat-1', activo: true }],
      ejemplares: [{ id: 'copy-1', recursoId: 'resource-1', estado: 'DISPONIBLE', condicionFisica: 'APTO', habilitado: true }],
    });
    const real = new PrismaInventoryRepository(db as any);
    await expect(real.deleteCopy('copy-1')).resolves.toBe(1);
    expect(db.rows('ejemplares')[0]).toMatchObject({ estado: 'NO_DISPONIBLE', habilitado: false });
    expect(db.calls.some(p => p.table === 'ejemplares' && p.operation === 'delete')).toBe(false);
    await expect(real.deleteCategory('cat-1')).resolves.toBe(1);
    expect(db.rows('categorias_recurso')).toHaveLength(0);
    const exclusive = db.calls.findIndex(p => p.text?.includes('pg_advisory_xact_lock(731025'));
    const table = db.calls.findIndex(p => p.text?.includes('public.inspecciones_devolucion'));
    expect(exclusive).toBeGreaterThan(-1);
    expect(table).toBeGreaterThan(exclusive);
  });

  it('borra recursos sin copias con lock de padres', async () => {
    const db = inMemoryPrisma({ categorias_recurso: [{ id: 'cat-1' }], recursos: [{ id: 'resource-1', categoriaId: 'cat-1' }] });
    const real = new PrismaInventoryRepository(db as any);
    await expect(real.deleteResource('resource-1')).resolves.toBe(1);
    expect(db.rows('recursos')).toHaveLength(0);
    expect(db.calls.some(p => p.text?.includes('public.categorias_recurso') && p.text.includes('FOR SHARE'))).toBe(true);
  });

  it('adds category and search predicates to resource listing', async () => {
    await repository.findAllResources({
      categoryId: 'cat-1',
      search: 'code',
      limit: 20,
      offset: 20,
    });
    expect(builders.recursos.where).toHaveBeenCalledTimes(2);
    expect(builders.recursos.limit).toHaveBeenCalledWith(20);
    expect(builders.recursos.offset).toHaveBeenCalledWith(20);
    expect(runtime.query).toHaveBeenCalledWith(query);
  });

  it('counts resources using the same category and search predicates', async () => {
    await expect(
      repository.countResources({ categoryId: 'cat-1', search: 'code' }),
    ).resolves.toBe(1);
    expect(builders.recursos.where).toHaveBeenCalledTimes(2);
    expect(runtime.query).toHaveBeenCalledWith(query);
  });

  it('counts copies by resource and state', async () => {
    await expect(
      repository.countCopiesByResourceAndState('resource-1', 'PRESTADO'),
    ).resolves.toBe(1);
    expect(builders.ejemplares.where).toHaveBeenCalledTimes(2);
    expect(runtime.query).toHaveBeenCalledWith(query);
  });
});
