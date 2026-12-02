import 'temporal-polyfill/full/global';
import { resetBusiness } from '../seeds/reset.js';
import { assertArgs, assertWritersStopped, authorizeReset, inspect, MaintenanceError, openDatabase, parseDestination, safeFailure } from './common.js';

async function main(args: string[]) {
  assertArgs(args, ['--dry-run','--confirm-target']);
  const dry = args.includes('--dry-run');
  if (dry && args.length !== 1) throw new MaintenanceError('Dry-run solo admite --dry-run.');
  const destination = parseDestination(process.env.DATABASE_URL);
  if (!dry) authorizeReset(args, destination); // sin confirmación no se conecta
  const client = await openDatabase(destination);
  try {
    if (dry) {
      const counts = await client.transaction(async (tx) => {
        await tx.query(client.raw.sql`SET TRANSACTION READ ONLY`.returnsRow({}).build());
        const [status] = await tx.query(client.raw.sql`
          SELECT current_setting('transaction_read_only') AS mode
        `.returnsRow({ mode: 'pg/text@1' }).build());
        if (status?.mode !== 'on') throw new MaintenanceError('PostgreSQL no confirmó la transacción de solo lectura.');
        console.info('Identidad verificada y transaction_read_only=on antes del preflight.');
        return inspect(client, tx);
      });
      console.info('Solo lectura: conteos de 25 tablas:', counts, 'Destino:', destination.label);
      return;
    }
    await inspect(client);
    await assertWritersStopped(client);
    const result = await resetBusiness(client);
    console.info('Reset transaccional verificado:', result);
  } finally { await client.close(); }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(safeFailure(error));
  process.exitCode = 1;
});
