import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { scopedLoanTransaction, SANCTION_OPERATION_SCHEMA } from '../src/modules/loans/infrastructure/loan-schema.js';

describe('retry de la unidad: evidencia del rollback del runtime instalado', () => {
  it.each(['rollback', 'rollback-failed', 'commit-failed'] as const)('%s', async (outcome) => {
    const original = Object.assign(new Error('deadlock'), { code: '40P01' });
    const work = vi.fn(async () => {
      if (outcome !== 'commit-failed') throw original;
      return 'callback-completado';
    });
    const publishDeadlines = vi.fn();
    const discardDeadlines = vi.fn();
    let calls = 0;
    const prisma = {
      schemaCapabilities: { assert: vi.fn(), rethrowAfterRollback: (error: unknown) => { throw error; } },
      client: { transaction: async (callback: (tx: object) => Promise<unknown>) => {
        calls++;
        const tx = {};
        if (outcome === 'commit-failed') {
          await callback(tx);
          throw Object.assign(new Error('commit incierto'), { code: 'RUNTIME.TRANSACTION_COMMIT_FAILED', cause: original });
        }
        try { return await callback(tx); }
        catch (error) {
          if (outcome === 'rollback-failed')
            throw Object.assign(new Error('rollback fallido'), { code: 'RUNTIME.TRANSACTION_ROLLBACK_FAILED', cause: error });
          throw error; // misma instancia: rollback confirmado por orm-family-sql
        }
      } },
      publishDeadlines, discardDeadlines,
    } as unknown as PrismaService;
    await expect(scopedLoanTransaction(prisma, SANCTION_OPERATION_SCHEMA, 'retry.test', work)).rejects.toMatchObject(
      outcome === 'rollback' ? { code: '40P01' } : { code: outcome === 'commit-failed' ? 'RUNTIME.TRANSACTION_COMMIT_FAILED' : 'RUNTIME.TRANSACTION_ROLLBACK_FAILED' },
    );
    expect(calls).toBe(outcome === 'rollback' ? 3 : 1);
    expect(work).toHaveBeenCalledTimes(outcome === 'rollback' ? 3 : 1);
    expect(discardDeadlines).toHaveBeenCalledTimes(calls);
    expect(publishDeadlines).not.toHaveBeenCalled();
  });
});
