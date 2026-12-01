import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import {
  LoanInventoryContentionException,
  lockLoanInventory,
  lockPublishedLoanPolicy,
} from '../src/shared/infrastructure/prisma/lock-loan-inventory.js';

function fixture() {
  const sql: string[] = [];
  const prisma = {
    client: {
      raw: {
        sql: (parts: TemplateStringsArray) => ({
          returnsRow: () => ({ build: () => parts.join('') }),
        }),
      },
    },
  } as unknown as PrismaService;
  const query = vi.fn(async (text: string) => {
    sql.push(text);
    return [];
  });
  const tx = { query } as unknown as Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>;
  return { prisma, tx, query, sql };
}

describe('barreras de circulación: transacción y orden, sin conexión real', () => {
  it('una sola adquisición por fase incluso con helpers y llamadas simultáneas', async () => {
    const { prisma, tx, sql } = fixture();
    await Promise.all([lockLoanInventory(prisma, tx), lockLoanInventory(prisma, tx)]);
    await lockPublishedLoanPolicy(prisma, tx);
    await lockLoanInventory(prisma, tx);
    expect(sql).toHaveLength(2); // antes: 4 pares de locks = 8 consultas
    expect(sql[0]).toContain('categorias_recurso, public.recursos, public.ejemplares');
    expect(sql[1]).toContain('versiones_terminos');
    expect(sql[0]).toContain('NOWAIT');
    expect(sql[1]).toContain('NOWAIT');
  });

  it('otra transacción vuelve a adquirir ambas barreras', async () => {
    const { prisma, tx, sql } = fixture();
    await lockLoanInventory(prisma, tx);
    await lockLoanInventory(prisma, { query: tx.query });
    expect(sql).toHaveLength(4);
  });

  it('55P03 conserva causa y aborta sin intentar publicación; otros errores no se traducen', async () => {
    const { prisma, tx, query } = fixture();
    const busy = Object.assign(new Error('busy'), { code: '55P03' });
    query.mockRejectedValueOnce(busy);
    await expect(lockLoanInventory(prisma, tx)).rejects.toBeInstanceOf(LoanInventoryContentionException);
    expect(query).toHaveBeenCalledTimes(1);
    const broken = Object.assign(new Error('schema'), { code: '42P01' });
    query.mockRejectedValueOnce(broken);
    await expect(lockLoanInventory(prisma, tx)).rejects.toBe(broken);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
