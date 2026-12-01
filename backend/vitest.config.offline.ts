import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.js';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

export default mergeConfig(
  base,
  defineConfig({
    // Una sola identidad de módulo en Windows (unidad y ruta con distinta caja).
    root: realpathSync.native('.'),
    resolve: {
      alias: {
        'dotenv/config': fileURLToPath(
          new URL('./test/helpers/offline-environment.ts', import.meta.url),
        ),
      },
    },
    // La reparación usa su configuración canónica vmThreads independiente.
    test: { pool: 'vmThreads', setupFiles: ['./test/setup-offline.ts'],
      exclude: ['**/*.e2e-spec.ts', '**/*.integration.spec.ts', 'test/repair-copy-conditions.offline.spec.ts'] },
  }),
);
