import 'temporal-polyfill/full/global';
import { prepareInputs } from '../seeds/inputs.js';
import { initBusiness, prepareInit } from '../seeds/init.js';
import { assertArgs, assertWritersStopped, authorizeWrite, inspect, MaintenanceError, openDatabase, parseDestination, safeFailure } from './common.js';

async function main(args: string[]) {
  assertArgs(args, ['--validate-inputs','--dry-run','--apply','--target','--writers-stopped','--confirm-remote']);
  const action = ['--validate-inputs','--dry-run','--apply'].filter((flag) => args.includes(flag));
  if (action.length !== 1) throw new MaintenanceError('Seleccione exactamente --validate-inputs, --dry-run o --apply.');
  if (action[0] === '--validate-inputs') {
    if (args.length !== 1) throw new MaintenanceError('Validación offline no admite otros flags.');
    const { people } = await prepareInputs(); // sin hash, dotenv ni cliente de DB
    console.info('Entradas locales válidas: usuarios/cuentas/aceptaciones', people.length, 'recursos 23, ejemplares 45, accesorios 46, políticas 35.');
    return;
  }
  if (action[0] === '--dry-run' && args.length !== 1) throw new MaintenanceError('Dry-run solo admite --dry-run.');
  const destination = parseDestination(process.env.DATABASE_URL);
  if (action[0] === '--apply') authorizeWrite(args, destination, false);
  const prepared = action[0] === '--apply' ? await prepareInit() : null;
  const client = await openDatabase(destination);
  try {
    const counts = await inspect(client);
    if (action[0] === '--dry-run') { console.info('Solo lectura: conteos de 25 tablas:', counts, 'Destino:', destination.kind, 'huella SHA-256:', destination.fingerprint); return; }
    if (Object.values(counts).some((n) => n !== 0)) throw new Error('Init requiere tablas vacías.');
    await assertWritersStopped(client);
    const result = await initBusiness(client, prepared!);
    console.info('Init transaccional verificado: conteos', result);
  } finally { await client.close(); }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(safeFailure(error));
  process.exitCode = 1;
});
