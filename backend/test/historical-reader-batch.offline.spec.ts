import { describe, expect, it } from 'vitest';
import { inMemoryPrisma } from './helpers/in-memory-prisma.js';
import { categoryPolicyFixture } from './helpers/category-policy-fixture.js';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { HistoricalLoanConflict, HistoricalLoanPolicyReader } from '../src/modules/rules/infrastructure/persistence/prisma/historical-loan-policy.reader.js';

const category = '123e4567-e89b-42d3-a456-426614174097';
const terms = '123e4567-e89b-42d3-a456-426614174099';
const valid = { snapshot: { loanPolicy: { termsVersionId: terms, categoryId: category } }, reservationId: null };

describe('lector histórico por página sin DB', () => {
  it('un ID malformado no alcanza el WHERE UUID ni impide planificar el sano', async () => {
    const fixture = categoryPolicyFixture('123e4567-e89b-42d3-a456-426614174097');
    const db = inMemoryPrisma({ ...fixture, reservas: [] });
    const reader = new HistoricalLoanPolicyReader(db as unknown as PrismaService);
    const results = await reader.readMany(db.client.runtime() as never, [
      { snapshot: {}, reservationId: 'bad-uuid' }, valid,
      { snapshot: { loanPolicy: { termsVersionId: 'bad-uuid', categoryId: category } }, reservationId: null },
    ]);
    expect(results[0]).toMatchObject({ diagnostic: 'HISTORICAL_RESERVATION_INVALID' });
    expect(results[1]).toMatchObject({ termsVersionId: terms, categoryId: category });
    expect(results[2]).toMatchObject({ diagnostic: 'HISTORICAL_REFERENCE_INVALID' });
    expect(db.calls.filter((call) => call.table === 'reservas')).toHaveLength(0);
  });

  it('una lectura SQL fallida no se convierte en un conflicto de dato ni permite arrancar', async () => {
    const db = inMemoryPrisma(categoryPolicyFixture('123e4567-e89b-42d3-a456-426614174097'));
    const reader = new HistoricalLoanPolicyReader(db as unknown as PrismaService);
    await expect(reader.readMany({ query: async () => { throw new Error('connection lost'); } } as never,
      [valid])).rejects.toThrow('connection lost');
    expect(new HistoricalLoanConflict('HISTORICAL_REFERENCE_INVALID', 'private').getStatus()).toBe(409);
  });
});
