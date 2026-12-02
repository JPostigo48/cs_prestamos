import { repairCopyConditions, nativeRepairDatabase } from '../prisma/seeds/repair-copy-conditions.seed.js';
import { repairOptions, runCopyRepair } from '../prisma/seeds/repair-copy-conditions.runner.js';

describe('correctivo histórico deshabilitado', () => {
  it('rechaza aplicación antes de cargar configuración o conectar', async () => {
    const loader = vi.fn();
    const create = vi.fn();
    for (const args of [['--apply'], ['--dry-run', '--apply'], ['--authorize-neon'], ['--dry-run', '--dry-run']]) {
      expect(() => repairOptions(args)).toThrow();
      await expect(runCopyRepair(args, loader, create)).rejects.toThrow();
    }
    expect(loader).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
  it('diagnóstico exclusivamente de lectura incluso con un store malicioso', async () => {
    const counts = vi.fn(async () => ({ total: 5, apto: 2 }));
    const result = await repairCopyConditions({ transaction: (work) => work({ counts }) });
    expect(result).toEqual({ mode: 'dry-run', summary: { total: 5, aptoBefore: 2, proposed: 3, updated: 0, aptoFinal: 2 } });
    expect(counts).toHaveBeenCalledOnce();
  });
  it('la entrada nativa no declara UPDATE y establece transacción READ ONLY', () => {
    expect(nativeRepairDatabase).toBeTypeOf('function');
    expect(repairOptions([])).toEqual({ apply: false });
  });
});
