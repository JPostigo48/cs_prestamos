import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Windows puede resolver la misma unidad con distinta caja en el runner y en Node.
  root: realpathSync.native(fileURLToPath(new URL('.', import.meta.url))),
  envDir: false,
  resolve: {
    tsconfigPaths: true,
    alias: {
      'dotenv/config': fileURLToPath(new URL('./test/helpers/no-environment.ts', import.meta.url)),
    },
  },
  test: {
    globals: true,
    pool: 'vmThreads',
    env: { DATABASE_URL: '' },
    include: ['**/*.spec.ts'],
    exclude: ['**/*.e2e-spec.ts', '**/*.integration.spec.ts'],
  },
});
