import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import {
  canRetryLoanScope, LoanScopeChangedError, lockGranularLoanScope,
  lockLoanAdministration, lockLoanUsers,
} from '../src/shared/infrastructure/prisma/lock-granular-loan-scope.js';
import { inMemoryPrisma } from './helpers/in-memory-prisma.js';
import { assertCirculationScope, lockCirculationScope, lockCirculationUser } from '../src/modules/loans/infrastructure/integration/loan-operation-scope.js';

const scope = {
  users: ['u2', 'u1', 'u1'],
  copies: [
    { id: 'e2', resourceId: 'r2', categoryId: 'c2' },
    { id: 'e1', resourceId: 'r1', categoryId: 'c1' },
  ],
};

function fixture() {
  const calls: { text: string; args: unknown[] }[] = [];
  let moved = false;
  let movedCopy = false;
  let missingCopy = false;
  const prisma = { client: { raw: {
    sql: (parts: TemplateStringsArray, ...args: unknown[]) => ({
      returnsRow: () => ({ build: () => ({ text: parts.join('?'), args }) }),
    }),
  } } } as unknown as PrismaService;
  const query = vi.fn(async (plan: { text: string; args: unknown[] }) => {
    calls.push(plan);
    const text = plan.text;
    if (text.includes('FROM public.usuarios')) return [{ id: 'u1' }, { id: 'u2' }];
    if (text.includes('FROM public.categorias_recurso')) return [{ id: 'c1' }, { id: 'c2' }];
    if (text.includes('FROM public.recursos')) return text.includes('"categoriaId"')
      ? [{ id: 'r1', categoryId: moved ? 'c2' : 'c1' }, { id: 'r2', categoryId: 'c2' }]
      : [{ id: 'r1' }, { id: 'r2' }];
    if (text.includes('FROM public.ejemplares')) return text.includes('"recursoId"')
      ? missingCopy ? [{ id: 'e1', resourceId: 'r1' }] : [{ id: 'e1', resourceId: movedCopy ? 'r2' : 'r1' }, { id: 'e2', resourceId: 'r2' }]
      : [{ id: 'e1' }, { id: 'e2' }];
    return [];
  });
  const tx = { query } as unknown as Parameters<typeof lockGranularLoanScope>[1];
  return { prisma, tx, calls, query, move: () => { moved = true; }, moveCopy: () => { movedCopy = true; }, removeCopy: () => { missingCopy = true; } };
}

describe('scope granular (doble sin PostgreSQL)', () => {
  it('descubre todas las confirmadas del titular más el objetivo, sin ampliar hijos después', async () => {
    const db = inMemoryPrisma({
      usuarios: [{ id: 'owner' }],
      reservas: [
        { id: 'b', usuarioId: 'owner', estado: 'CONFIRMADA', ejemplarId: 'copy-b' },
        { id: 'a', usuarioId: 'owner', estado: 'CONFIRMADA', ejemplarId: 'copy-a' },
      ],
      ejemplares: ['copy-b', 'copy-a', 'target'].map(id => ({ id, recursoId: 'resource' })),
      recursos: [{ id: 'resource', categoriaId: 'category' }],
      categorias_recurso: [{ id: 'category' }],
    });
    const prisma = db as unknown as PrismaService;
    await db.client.transaction(async tx => {
      expect(await lockCirculationUser(prisma, tx as never, 'owner')).toBe(true);
      await lockCirculationScope(prisma, tx as never, 'owner', ['target']);
      assertCirculationScope(tx as never, 'owner', ['copy-a', 'copy-b', 'target']);
      expect(() => assertCirculationScope(tx as never, 'owner', ['new-copy'])).toThrow(LoanScopeChangedError);
      await expect(lockCirculationScope(prisma, tx as never, 'owner', ['new-copy']))
        .rejects.toBeInstanceOf(LoanScopeChangedError);
    });
    const raw = db.calls.filter(c => c.text?.includes('FOR '));
    expect(raw.map(c => c.text)).toEqual([
      expect.stringContaining('usuarios'), expect.stringContaining('categorias_recurso'),
      expect.stringContaining('recursos'), expect.stringContaining('ejemplares'),
    ]);
    expect(raw.at(-1)?.values?.[0]).toBe('["copy-a","copy-b","target"]');
  });
  it('guarda, ordena sets parametrizados, adquiere padres SHARE antes de ejemplares NO KEY UPDATE y revalida', async () => {
    const { prisma, tx, calls } = fixture();
    await Promise.all([lockGranularLoanScope(prisma, tx, scope), lockGranularLoanScope(prisma, tx, scope)]);
    await lockGranularLoanScope(prisma, tx, scope);
    expect(calls).toHaveLength(7);
    expect(calls.map(c => c.text)).toEqual([
      expect.stringContaining('pg_advisory_xact_lock_shared'),
      expect.stringMatching(/public\.usuarios.*ORDER BY id FOR NO KEY UPDATE/),
      expect.stringMatching(/public\.categorias_recurso.*ORDER BY id FOR SHARE/),
      expect.stringMatching(/public\.recursos.*ORDER BY id FOR SHARE/),
      expect.stringMatching(/public\.ejemplares.*ORDER BY id FOR NO KEY UPDATE/),
      expect.stringContaining('"categoriaId"'),
      expect.stringContaining('"recursoId"'),
    ]);
    for (const call of calls.slice(1)) {
      expect(call.text).not.toContain('e1');
      expect(call.text).toContain('?');
      expect(call.args).toHaveLength(1);
    }
    expect(calls[1]?.args[0]).toMatchObject({ value: '["u1","u2"]', codec: { codecId: 'pg/text@1' } });
    expect(calls[2]?.args[0]).toMatchObject({ value: '["c1","c2"]' });
    expect(calls[3]?.args[0]).toMatchObject({ value: '["r1","r2"]' });
    expect(calls[4]?.args[0]).toMatchObject({ value: '["e1","e2"]' });
  });

  it('detecta movimiento y prohíbe ampliar scope o hacer upgrade dentro de una tx', async () => {
    const { prisma, tx, move } = fixture();
    move();
    await expect(lockGranularLoanScope(prisma, tx, scope)).rejects.toBeInstanceOf(LoanScopeChangedError);
    for (const alteration of ['moveCopy', 'removeCopy'] as const) {
      const changed = fixture();
      changed[alteration]();
      await expect(lockGranularLoanScope(changed.prisma, changed.tx, scope)).rejects.toBeInstanceOf(LoanScopeChangedError);
    }
    const other = fixture();
    await lockGranularLoanScope(other.prisma, other.tx, scope);
    expect(() => lockGranularLoanScope(other.prisma, other.tx, { ...scope, copies: [] })).toThrow(LoanScopeChangedError);
    expect(() => lockLoanAdministration(other.prisma, other.tx, 'exclusive')).toThrow();
  });

  it('modo escritor para padres, guardia exclusiva solo cuando se solicita y tx distintas independientes', async () => {
    const first = fixture();
    await lockGranularLoanScope(first.prisma, first.tx, { ...scope, categoryMode: 'writer', resourceMode: 'writer', administration: 'exclusive' });
    expect(first.calls[0]?.text).toContain('pg_advisory_xact_lock(');
    expect(first.calls[2]?.text).toContain('FOR NO KEY UPDATE');
    expect(first.calls[3]?.text).toContain('FOR NO KEY UPDATE');
    const second = fixture();
    await lockGranularLoanScope(second.prisma, second.tx, scope);
    expect(second.calls).toHaveLength(7);
  });

  it('titulares solos ordenados y sin permitir añadir otro titular después', async () => {
    const { prisma, tx, calls } = fixture();
    await lockLoanUsers(prisma, tx, ['u2', 'u1', 'u1']);
    await lockLoanUsers(prisma, tx, ['u2', 'u1', 'u1']);
    expect(calls).toHaveLength(2);
    expect(() => lockLoanUsers(prisma, tx, ['u3'])).toThrow(LoanScopeChangedError);
  });

  it('retry solo con rollback acreditado y errores transitorios, no conflictos de negocio', () => {
    for (const error of [new LoanScopeChangedError(), ...['40P01', '40001', '55P03'].map(code => ({ cause: { code } }))]) {
      expect(canRetryLoanScope(error, true)).toBe(true);
      expect(canRetryLoanScope(error, false)).toBe(false);
    }
    for (const code of ['42P01', '23505', 'P2002']) expect(canRetryLoanScope({ code }, true)).toBe(false);
  });
});
