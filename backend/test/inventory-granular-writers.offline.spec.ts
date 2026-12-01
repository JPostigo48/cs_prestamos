import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { PrismaInventoryRepository } from '../src/modules/inventory/infrastructure/persistence/prisma/prisma-inventory.repository.js';
import { lockPublishedLoanPolicy, lockLoanPolicyWriter } from '../src/shared/infrastructure/prisma/lock-loan-inventory.js';
import { inMemoryPrisma } from './helpers/in-memory-prisma.js';
import { PrismaRuleRepository } from '../src/modules/rules/infrastructure/persistence/prisma/prisma-rule.repository.js';
import { PrismaTermsRepository } from '../src/modules/rules/infrastructure/persistence/prisma/prisma-terms.repository.js';
import { SuspensionType } from '../src/modules/rules/domain/entities/usage-rule.js';

function fixture() {
  const db = inMemoryPrisma({
    categorias_recurso: [{ id: 'c1', activo: true }, { id: 'c2', activo: true }],
    recursos: [{ id: 'r1', categoriaId: 'c1', activo: true }, { id: 'r2', categoriaId: 'c1', activo: true }],
    ejemplares: [{ id: 'e1', recursoId: 'r1', estado: 'DISPONIBLE', condicionFisica: 'APTO', habilitado: true },
      { id: 'e2', recursoId: 'r1', estado: 'DISPONIBLE', condicionFisica: 'APTO', habilitado: true }],
  });
  return { db, repo: new PrismaInventoryRepository(db as unknown as PrismaService) };
}

describe('writers coordinados de inventario y publicación (sin aislamiento PostgreSQL)', () => {
  it('dos ejemplares de la misma plantilla comparten padres SHARE y bloquean solo su fila', async () => {
    const { db, repo } = fixture();
    await repo.updateManagedCopy('e1', { estado: 'NO_DISPONIBLE' });
    await repo.updateManagedCopy('e2', { estado: 'NO_DISPONIBLE' });
    const parents = db.calls.filter(c => c.text?.includes('FOR SHARE'));
    expect(parents).toHaveLength(4);
    expect(parents.every(c => c.text?.includes('categorias_recurso') || c.text?.includes('public.recursos'))).toBe(true);
    const copies = db.calls.filter(c => c.text?.includes('FROM public.ejemplares') && c.text.includes('FOR NO KEY UPDATE'));
    expect(copies.map(c => c.values?.[0])).toEqual(['["e1"]', '["e2"]']);
    expect(db.calls.some(c => c.text?.includes('SHARE ROW EXCLUSIVE MODE NOWAIT'))).toBe(false);
  });

  it('edición de duración y categoría bloquean plantilla y categoría antes de UPDATE', async () => {
    const { db, repo } = fixture();
    await repo.updateResourceLoanPolicy('r1', 12);
    expect(db.rows('recursos')[0]?.duracionPrestamoHoras).toBe(12);
    const beforeUpdate = db.calls.slice(0, db.calls.findIndex(c => c.operation === 'update'));
    expect(beforeUpdate.some(c => c.text?.includes('public.categorias_recurso') && c.text.includes('FOR SHARE'))).toBe(true);
    expect(beforeUpdate.some(c => c.text?.includes('public.recursos') && c.text.includes('FOR NO KEY UPDATE'))).toBe(true);
    await repo.updateCategory('c1', { activo: false });
    expect(db.calls.some(c => c.text?.includes('public.categorias_recurso') && c.text.includes('FOR NO KEY UPDATE'))).toBe(true);
  });

  it('reasignación asegura las dos categorías y evita crear ejemplares tras desactivar el padre', async () => {
    const { db, repo } = fixture();
    await repo.updateResource('r1', { categoriaId: 'c2' });
    const categories = db.calls.find(c => c.text?.includes('public.categorias_recurso') && c.text.includes('FOR SHARE'));
    expect(categories?.values?.[0]).toBe('["c1","c2"]');
    db.rows('recursos')[0]!.activo = false;
    await expect(repo.createCopy({ recursoId: 'r1', codigoInventario: 'NUEVO' }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(db.rows('ejemplares')).toHaveLength(2);
  });

  it('lectores de publicación SHARE compatibles, escritor exclusivo previo al DML', async () => {
    const { db } = fixture();
    const prisma = db as unknown as PrismaService;
    await db.client.transaction(async tx => {
      await lockPublishedLoanPolicy(prisma, tx as never);
      await lockPublishedLoanPolicy(prisma, tx as never);
    });
    await db.client.transaction(async tx => { await lockPublishedLoanPolicy(prisma, tx as never); });
    await db.client.transaction(async tx => { await lockLoanPolicyWriter(prisma, tx as never); });
    const locks = db.calls.filter(c => c.text?.includes('LOCK TABLE public.reglas_uso'));
    expect(locks.map(c => c.text)).toEqual([
      expect.stringContaining('IN SHARE MODE'), expect.stringContaining('IN SHARE MODE'),
      expect.stringContaining('IN SHARE ROW EXCLUSIVE MODE'),
    ]);
    expect(locks.slice(0, 2).every(c => !c.text?.includes('NOWAIT'))).toBe(true);
  });

  it('alta de reglas y términos publica con lock escritor antes de INSERT', async () => {
    const { db } = fixture();
    const prisma = db as unknown as PrismaService;
    const rule = await new PrismaRuleRepository(prisma).create({
      title: 'Uso', description: 'Norma', penaltyPercentage: 5,
      consequence: 'Aviso', suspensionType: SuspensionType.NONE,
    });
    await new PrismaTermsRepository(prisma).createVersion({ number: 1, title: 'Términos', content: 'Contenido' });
    expect(rule.versions).toHaveLength(1);
    for (const table of ['reglas_uso', 'versiones_terminos']) {
      const firstInsert = db.calls.findIndex(c => c.operation === 'insert' && c.table === table);
      expect(firstInsert).toBeGreaterThan(0);
      expect(db.calls.slice(0, firstInsert).some(c => c.text?.includes('LOCK TABLE public.reglas_uso') &&
        c.text.includes('IN SHARE ROW EXCLUSIVE MODE'))).toBe(true);
    }
  });

  it.each(['edición', 'publicación'] as const)('%s espera su lock antes del DML', async (writer) => {
    const { db, repo } = fixture();
    const runtime = db.client.runtime();
    const query = runtime.query.bind(runtime);
    let release!: () => void;
    let reached!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const atLock = new Promise<void>(resolve => { reached = resolve; });
    vi.spyOn(runtime, 'query').mockImplementation(async (plan) => {
      const target = writer === 'edición'
        ? plan.text?.includes('FROM public.recursos WHERE') && plan.text.includes('FOR NO KEY UPDATE')
        : plan.text?.includes('LOCK TABLE public.reglas_uso') && plan.text.includes('IN SHARE ROW EXCLUSIVE MODE');
      if (target) {
        reached();
        await blocked;
      }
      return query(plan);
    });
    const work = writer === 'edición'
      ? repo.updateResourceLoanPolicy('r1', 12)
      : new PrismaTermsRepository(db as unknown as PrismaService)
        .createVersion({ number: 1, title: 'Términos', content: 'Contenido' });
    const beforeRelease = await Promise.race([atLock.then(() => 'lock'), work.then(() => 'fin')]);
    const wroteWhileBlocked = db.calls.some(p => ['insert', 'update', 'delete'].includes(p.operation));
    release();
    await work;
    expect(beforeRelease).toBe('lock');
    expect(wroteWhileBlocked).toBe(false);
    expect(db.calls.some(p => p.operation === (writer === 'edición' ? 'update' : 'insert'))).toBe(true);
  });
});
