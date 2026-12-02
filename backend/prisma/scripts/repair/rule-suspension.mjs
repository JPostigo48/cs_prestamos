import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// SQL histórico conservado en su ubicación original (no se modifica ni ejecuta).
export const repairFile = new URL('../../../scripts/repair-rule-suspension.sql', import.meta.url);

export function authorizeRepair(args, databaseUrl) {
  void args; void databaseUrl;
  throw new Error('Correctivo histórico deshabilitado; solo --print offline.');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--print') {
    console.info(await readFile(repairFile, 'utf8'));
    return;
  }
  authorizeRepair(args, undefined);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    // Sólo errores controlados; nunca imprimir mensajes, stacks o URLs del driver.
    console.error(error.message.startsWith('Correctivo histórico')
      ? error.message : 'No se pudo completar la reparación; detalles del driver omitidos.');
    process.exitCode = 1;
  });
}
