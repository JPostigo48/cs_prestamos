import 'temporal-polyfill/full/global';
import { fileURLToPath } from 'node:url';
import postgres from '@prisma/orm-postgres/runtime';
import type { Contract } from '../contract.d.ts';
import contractJson from '../contract.json' with { type: 'json' };
import { CopyRepairError, nativeRepairDatabase, repairCopyConditions } from './repair-copy-conditions.seed.js';

export function repairOptions(args: readonly string[]) {
  if (new Set(args).size !== args.length || args.some((arg) => arg !== '--dry-run'))
    throw new CopyRepairError('Solo diagnóstico --dry-run; --apply retirado.');
  return { apply: false };
}

export async function runCopyRepair(
  args: readonly string[] = process.argv.slice(2),
  loadConfiguration: () => Promise<void> = async () => {
    const { config } = await import('dotenv');
    config({ quiet: true, path: fileURLToPath(new URL('../../.env', import.meta.url)) });
  },
  createClient: (url: string) => ReturnType<typeof postgres<Contract>> = (url) => postgres<Contract>({ contractJson, url }),
) {
  repairOptions(args);
  await loadConfiguration();
  const url = process.env.DATABASE_URL;
  if (!url) throw new CopyRepairError('DATABASE_URL no configurada para diagnóstico.');
  try {
    if (!['postgres:', 'postgresql:'].includes(new URL(url).protocol)) throw new Error();
  } catch { throw new CopyRepairError('Destino PostgreSQL inválido.'); }
  const client = createClient(url);
  try {
    await client.connect();
    const result = await repairCopyConditions(nativeRepairDatabase(client));
    console.info(JSON.stringify(result, null, 2));
    return result;
  } finally { await client.close(); }
}
