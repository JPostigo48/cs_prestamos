import type { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service.js';
import { PrismaTermsRepository } from '../../../rules/infrastructure/persistence/prisma/prisma-terms.repository.js';
import { categoryPolicyConfiguration } from '../../../rules/domain/category-policy.js';

type Runtime = Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>;

/** Exclusivo de una operación en una tx, después de la barrera de publicación.
 * No conservar después de escribir publicación ni entre transacciones. */
export class OfficialPolicyContext {
  private loaded?: ReturnType<OfficialPolicyContext['load']>;
  constructor(private readonly prisma: PrismaService, private readonly tx: Runtime) {}

  private async load() {
    const terms = await new PrismaTermsRepository(this.prisma).forTransaction(this.tx).readPublicVersion();
    const rules = await this.tx.query(this.prisma.sql.public.reglas_uso.select('versionVigenteId').build());
    const ids = rules.map((r) => r.versionVigenteId).filter((id): id is string => id !== null);
    const versions = ids.length ? await this.tx.query(this.prisma.sql.public.versiones_regla
      .select('id', 'estado').where((r, f) => f.in(r.id, ids)).build()) : [];
    return { terms, active: new Set(versions.filter((v) => v.estado === 'ACTIVA').map((v) => v.id)) };
  }

  private current() { return this.loaded ??= this.load(); }

  async hasAccepted(userId: string): Promise<boolean> {
    const { terms } = await this.current();
    if (!terms) return false;
    const rows = await this.tx.query(this.prisma.sql.public.aceptaciones_terminos
      .select('id').where((r, f) => f.eq(r.usuarioId, userId))
      .where((r, f) => f.eq(r.versionTerminosId, terms.id)).limit(1).build());
    return Boolean(rows[0]);
  }

  async category(categoryId: string) {
    const { terms, active } = await this.current();
    return categoryPolicyConfiguration(terms, categoryId, active);
  }
}
