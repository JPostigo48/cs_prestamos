import type postgres from '@prisma/orm-postgres/runtime';
import type { Contract } from '../contract.d.ts';

export class CopyRepairError extends Error {}

export interface RepairCounts {
  total: number;
  apto: number;
}
export interface RepairStore {
  counts(): Promise<RepairCounts>;
}
export interface RepairDatabase {
  transaction<T>(
    work: (store: RepairStore) => Promise<T>,
  ): Promise<T>;
}

/** Diagnóstico histórico exclusivamente de lectura; no existe entrada de escritura. */
export async function repairCopyConditions(
  database: RepairDatabase,
) {
  return database.transaction(async (store) => {
    const before = await store.counts();
    return {
      mode: 'dry-run',
      summary: {
        total: before.total,
        aptoBefore: before.apto,
        proposed: before.total - before.apto,
        updated: 0,
        aptoFinal: before.apto,
      },
    };
  });
}

type NativeClient = ReturnType<typeof postgres<Contract>>;
export function nativeRepairDatabase(client: NativeClient): RepairDatabase {
  return {
    transaction: (work) =>
      client.transaction(async (tx) => {
        await tx.query(
            client.raw
              .sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`
              .returnsRow({})
              .build(),
        );
        return work({
          counts: async () => {
            const [row] = await tx.query(
              client.raw.sql`
                SELECT count(*)::text AS total,
                  (count(*) FILTER (WHERE "condicionFisica" = ${'APTO'}))::text AS apto
                FROM public.ejemplares
              `
                .returnsRow({ total: 'pg/text@1', apto: 'pg/text@1' })
                .build(),
            );
            return { total: Number(row.total), apto: Number(row.apto) };
          },
        });
      }),
  };
}
