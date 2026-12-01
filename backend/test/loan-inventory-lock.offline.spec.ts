import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import {
  LoanInventoryContentionException,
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
  it('una sola adquisición de publicación incluso con helpers y llamadas simultáneas', async () => {
    const { prisma, tx, sql } = fixture();
    await Promise.all([lockPublishedLoanPolicy(prisma, tx), lockPublishedLoanPolicy(prisma, tx)]);
    await lockPublishedLoanPolicy(prisma, tx);
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain('versiones_terminos');
    expect(sql[0]).toContain('IN SHARE MODE');
  });

  it('otra transacción vuelve a adquirir publicación', async () => {
    const { prisma, tx, sql } = fixture();
    await lockPublishedLoanPolicy(prisma, tx);
    await lockPublishedLoanPolicy(prisma, { query: tx.query });
    expect(sql).toHaveLength(2);
  });

  it('55P03 conserva causa; otros errores no se traducen', async () => {
    const { prisma, tx, query } = fixture();
    const busy = Object.assign(new Error('busy'), { code: '55P03' });
    query.mockRejectedValueOnce(busy);
    await expect(lockPublishedLoanPolicy(prisma, tx)).rejects.toBeInstanceOf(LoanInventoryContentionException);
    expect(query).toHaveBeenCalledTimes(1);
    const broken = Object.assign(new Error('schema'), { code: '42P01' });
    query.mockRejectedValueOnce(broken);
    await expect(lockPublishedLoanPolicy(prisma, tx)).rejects.toBe(broken);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
