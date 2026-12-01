import { ConflictException, NotFoundException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill/full';
import type { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service.js';
import { InventoryService } from '../../../inventory/application/use-cases/inventory.service.js';
import { PrismaInventoryRepository } from '../../../inventory/infrastructure/persistence/prisma/prisma-inventory.repository.js';
import { reservationNoShowPolicy } from '../../../rules/domain/reservation-no-show-policy.js';
import { lockLoanInventory } from '../../../../shared/infrastructure/prisma/lock-loan-inventory.js';
import type { OfficialPolicyContext } from './official-policy-context.js';

type Runtime = Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>;

/** El ejemplar ya está bloqueado por create. Plantilla y categoría se leen tras
 * adquirir los mismos bloqueos de fila que sus editores, dentro de la misma tx. */
export async function captureLoanConfiguration(
  prisma: PrismaService,
  tx: Runtime,
  copyId: string,
  policyContext?: OfficialPolicyContext,
) {
  const repository = await assertActiveInventory(prisma, tx, copyId);
  const copy = await repository.findCopyById(copyId);
  const resource = await repository.findResourceById(copy.recursoId);
  // assertActiveInventory ya adquirió la guardia de publicación antes de las
  // filas; repetirla aquí añade SQL sin proteger ningún INSERT adicional.
  const configuration = policyContext ? await policyContext.category(resource.categoriaId)
    : await repository.getCategoryPolicies(resource.categoriaId);
  if (!configuration.eligibleForNewOperations)
    throw new ConflictException(
      'La categoría no tiene una política oficial completa y vigente para nuevas operaciones.',
    );
  const noShow = reservationNoShowPolicy(configuration.policies);
  const snapshot = await new InventoryService(repository).getCopyLoanSnapshot(copyId);
  return {
    ...snapshot,
    loanPolicy: {
      termsVersionId: configuration.termsVersionId!,
      categoryId: resource.categoriaId,
    },
    reservationNoShow: {
      termsVersionId: configuration.termsVersionId!,
      ruleVersionId: noShow.id,
    },
  };
}

/** Recogida histórica: valida actividad, NO vuelve a calcular duración/política. */
export async function assertActiveInventory(
  prisma: PrismaService,
  tx: Runtime,
  copyId: string,
) {
  await lockLoanInventory(prisma, tx);
  const copies = await tx.query(
    prisma.sql.public.ejemplares
      .select('recursoId', 'condicionFisica', 'habilitado')
      .where((r, f) => f.eq(r.id, copyId))
      .limit(1)
      .build(),
  );
  if (!copies[0]) throw new NotFoundException('Ejemplar no encontrado.');
  if (copies[0].condicionFisica !== 'APTO' || copies[0].habilitado !== true)
    throw new ConflictException('El ejemplar no está apto y habilitado para préstamo.');
  const resources = await tx.query(
    prisma.sql.public.recursos
      .update({ updatedAt: Temporal.Now.instant() })
      .where((r, f) => f.eq(r.id, copies[0]!.recursoId))
      .returning('id', 'categoriaId', 'activo')
      .build(),
  );
  if (!resources[0]) throw new NotFoundException('Recurso no encontrado.');
  if (!resources[0].activo)
    throw new ConflictException('El recurso está inactivo.');
  const categories = await tx.query(
    prisma.sql.public.categorias_recurso
      .update({ updatedAt: Temporal.Now.instant() })
      .where((r, f) => f.eq(r.id, resources[0]!.categoriaId))
      .returning('id', 'activo')
      .build(),
  );
  if (!categories[0]) throw new ConflictException('Categoría no encontrada.');
  if (!categories[0].activo)
    throw new ConflictException('La categoría está inactiva.');
  return new PrismaInventoryRepository(prisma).forTransaction(tx);
}
