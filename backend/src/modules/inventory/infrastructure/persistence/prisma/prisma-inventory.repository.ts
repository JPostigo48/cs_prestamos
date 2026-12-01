import { lockGranularLoanScope, lockLoanAdministration, LoanScopeChangedError } from '../../../../../shared/infrastructure/prisma/lock-granular-loan-scope.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import type { AuditActor } from '../../../../../shared/application/audit-actor.js';
import { committedDeadlineTransaction, PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import {
  SchemaCapabilityUnavailableException,
  type KnownSchemaCapabilities,
} from '../../../../../shared/infrastructure/prisma/schema-capabilities.js';
import type { InventoryCompatibility } from '../../../domain/entities/inventory-compatibility.js';
import type {
  InventoryCopyStateManaged,
  InventoryCopyStatus,
  ManagedCopyUpdate,
} from '../../../domain/entities/inventory.types.js';
import { validCopyVerification } from '../../../domain/entities/inventory.types.js';
import { InventoryRepository } from '../../../domain/repositories/inventory.repository.js';
import type { CategoryDeletionPreview } from '../../../domain/entities/category-deletion.js';
import { categoryPolicyConfiguration } from '../../../../rules/domain/category-policy.js';
import { PrismaTermsRepository } from '../../../../rules/infrastructure/persistence/prisma/prisma-terms.repository.js';
import {
  normalizeAccessoryName,
  type ResourceAccessoryInput,
  type StoredResourceAccessory,
} from '../../../domain/entities/resource-configuration.js';

type QueryRuntime = Pick<
  ReturnType<PrismaService['client']['runtime']>,
  'query'
>;

@Injectable()
export class PrismaInventoryRepository extends InventoryRepository {
  private transactionRuntime?: QueryRuntime;
  private auditActor?: AuditActor;
  private copyTransitions: unknown[] = [];
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  private runtime() {
    return this.transactionRuntime ?? this.prisma.client.runtime();
  }

  private async knownCapabilities(operation: string) {
    const snapshot = await this.prisma.schemaCapabilities.snapshot(
      this.transactionRuntime,
    );
    if (snapshot.status === 'unknown')
      throw new SchemaCapabilityUnavailableException(
        operation,
        'SCHEMA_UNKNOWN',
      );
    return snapshot;
  }

  private compatibility(
    snapshot: KnownSchemaCapabilities,
  ): InventoryCompatibility {
    const ready = snapshot.bundles.copyPhysicalState;
    return {
      status: ready ? 'READY' : 'UPDATE_PENDING',
      message: ready
        ? null
        : 'Actualización de inventario pendiente. La disponibilidad no se puede verificar y las operaciones de circulación están deshabilitadas.',
      capabilities: {
        physicalCondition:
          snapshot.capabilities['column:ejemplares.condicionFisica'] === true,
        administrativeEnablement:
          snapshot.capabilities['column:ejemplares.habilitado'] === true,
        verifiedAvailability: ready,
      },
      actions: {
        descriptiveEdits: true,
        create: ready,
        activate: ready,
        release: ready,
        rehabilitate: ready,
        manageCopy: ready,
      },
    };
  }

  async getCompatibility(): Promise<InventoryCompatibility> {
    return this.compatibility(
      await this.knownCapabilities('inventory.compatibility'),
    );
  }

  /** Never retry a read inside a caller-owned transaction: it may be aborted. */
  private async schemaRead<T>(
    operation: string,
    read: (snapshot: KnownSchemaCapabilities) => Promise<T>,
  ): Promise<T> {
    if (this.transactionRuntime)
      return read(await this.knownCapabilities(operation));
    return this.prisma.schemaCapabilities.read(
      'copyPhysicalState',
      operation,
      read,
      read,
    );
  }

  private physicalColumns(snapshot: KnownSchemaCapabilities) {
    return [
      ...(snapshot.capabilities['column:ejemplares.condicionFisica']
        ? ['condicionFisica' as const]
        : []),
      ...(snapshot.capabilities['column:ejemplares.habilitado']
        ? ['habilitado' as const]
        : []),
    ];
  }

  private async assertPhysicalState(operation: string, runtime?: QueryRuntime) {
    return this.prisma.schemaCapabilities.assert(
      'copyPhysicalState',
      operation,
      runtime ?? this.transactionRuntime,
    );
  }

  private async physicalWrite<T>(
    operation: string,
    work: (runtime: QueryRuntime) => Promise<T>,
  ): Promise<T> {
    await this.assertPhysicalState(operation);
    return this.copyTransaction(async (runtime) => {
      await this.assertPhysicalState(operation, runtime);
      return work(runtime);
    });
  }

  /** Lecturas de configuración en la transacción coordinadora de préstamos. */
  forTransaction(runtime: QueryRuntime): PrismaInventoryRepository {
    const scoped = new PrismaInventoryRepository(this.prisma);
    scoped.transactionRuntime = runtime;
    return scoped;
  }

  private async lockResource(runtime: QueryRuntime, resourceId: string) {
    await this.scopeResource(runtime, resourceId);
  }

  private async scopeResource(runtime: QueryRuntime, resourceId: string, mode: 'reader' | 'writer' = 'writer', extraCategories: string[] = []) {
    const resource = (await runtime.query(this.prisma.sql.public.recursos.select('id', 'categoriaId')
      .where((r, f) => f.eq(r.id, resourceId)).limit(1).build()))[0];
    if (!resource) throw new NotFoundException('Recurso no encontrado.');
    await lockGranularLoanScope(this.prisma, runtime, {
      copies: [], resources: [{ id: resourceId, categoryId: resource.categoriaId }],
      categories: extraCategories, resourceMode: mode,
    });
    return resource;
  }

  private async scopeCopy(runtime: QueryRuntime, copyId: string) {
    const copy = (await runtime.query(this.prisma.sql.public.ejemplares.select('id', 'recursoId')
      .where((r, f) => f.eq(r.id, copyId)).limit(1).build()))[0];
    if (!copy) throw new NotFoundException('Ejemplar no encontrado.');
    const resource = (await runtime.query(this.prisma.sql.public.recursos.select('categoriaId')
      .where((r, f) => f.eq(r.id, copy.recursoId)).limit(1).build()))[0];
    if (!resource) throw new LoanScopeChangedError();
    await lockGranularLoanScope(this.prisma, runtime, {
      copies: [{ id: copyId, resourceId: copy.recursoId, categoryId: resource.categoriaId }],
    });
  }

  async findResourceAccessories(
    resourceId: string,
  ): Promise<StoredResourceAccessory[]> {
    return this.runtime().query(
      this.prisma.sql.public.accesorios_recurso
        .select('id', 'recursoId', 'nombre', 'nombreNormalizado', 'activo')
        .where((row, fns) => fns.eq(row.recursoId, resourceId))
        .build(),
    );
  }

  async replaceResourceAccessories(
    resourceId: string,
    items: ResourceAccessoryInput[],
  ): Promise<StoredResourceAccessory[]> {
    return this.copyTransaction(async (runtime) => {
      // Serializa reemplazos de la misma plantilla. No se borran IDs históricos.
      await this.lockResource(runtime, resourceId);
      const previous = await runtime.query(
        this.prisma.sql.public.accesorios_recurso
          .select('id', 'recursoId', 'nombre', 'nombreNormalizado', 'activo')
          .where((row, fns) => fns.eq(row.recursoId, resourceId))
          .build(),
      );
      const next = items.map((item) => {
        const nombreNormalizado = normalizeAccessoryName(item.nombre);
        const existing = item.id
          ? previous.find((row) => row.id === item.id)
          : previous.find((row) => row.nombreNormalizado === nombreNormalizado);
        if (item.id && !existing)
          throw new NotFoundException(
            'El accesorio no pertenece a este recurso.',
          );
        return { ...item, nombreNormalizado, existing };
      });
      if (
        new Set(next.map((item) => item.existing?.id).filter(Boolean)).size !==
        next.filter((item) => item.existing).length
      )
        throw new ConflictException(
          'Un accesorio no puede aparecer dos veces.',
        );
      await runtime.query(
        this.prisma.sql.public.accesorios_recurso
          .update({ activo: false })
          .where((row, fns) => fns.eq(row.recursoId, resourceId))
          .returning('id')
          .build(),
      );
      const result: StoredResourceAccessory[] = [];
      for (const item of next) {
        const data = {
          nombre: item.nombre,
          nombreNormalizado: item.nombreNormalizado,
          activo: true,
        };
        const table = this.prisma.sql.public.accesorios_recurso;
        const query = item.existing
          ? table
              .update(data)
              .where((row, fns) => fns.eq(row.id, item.existing!.id))
          : table.insert([{ ...data, recursoId: resourceId }]);
        const rows = await runtime.query(
          query
            .returning(
              'id',
              'recursoId',
              'nombre',
              'nombreNormalizado',
              'activo',
            )
            .build(),
        );
        result.push(rows[0]!);
      }
      return result;
    });
  }

  async updateResourceLoanPolicy(
    resourceId: string,
    durationHours: number | null,
  ): Promise<void> {
    return this.copyTransaction(async (runtime) => {
    await this.scopeResource(runtime, resourceId);
    const rows = await runtime.query(
      this.prisma.sql.public.recursos
        .update({ duracionPrestamoHoras: durationHours })
        .where((row, fns) => fns.eq(row.id, resourceId))
        .returning('id')
        .build(),
    );
    if (!rows[0]) throw new NotFoundException('Recurso no encontrado.');
    });
  }

  async audited<T>(
    actor: AuditActor,
    action: string,
    work: (repository: InventoryRepository) => Promise<T>,
  ): Promise<T> {
    try {
      return await committedDeadlineTransaction(this.prisma, async (tx) => {
        await lockLoanAdministration(this.prisma, tx, action === 'INVENTARIO_CATEGORIA_ELIMINADA' ? 'exclusive' : 'shared');
        const scoped = new PrismaInventoryRepository(this.prisma);
        scoped.transactionRuntime = tx;
        scoped.auditActor = actor;
        const result = await work(scoped);
        await tx.query(
          this.prisma.sql.public.auditorias_usuario
            .insert([
              {
                usuarioId: actor.userId,
                accion: action,
                datosNuevos: JSON.stringify({
                  actor,
                  result,
                  copyTransitions: scoped.copyTransitions,
                }),
              },
            ])
            .returning('id')
            .build(),
        );
        return result;
      });
    } catch (error) {
      const code =
        (error as { code?: string; cause?: { code?: string } })?.cause?.code ??
        (error as { code?: string })?.code;
      if (code === '23503' || code === '23505')
        throw new ConflictException(
          'La operación entra en conflicto con datos relacionados.',
        );
      throw error;
    }
  }

  private async copyTransaction<T>(
    work: (runtime: QueryRuntime) => Promise<T>,
  ): Promise<T> {
    return this.transactionRuntime
      ? work(this.transactionRuntime)
      : committedDeadlineTransaction(this.prisma, async (tx) => {
          await lockLoanAdministration(this.prisma, tx, 'shared');
          return work(tx);
        });
  }

  private async lockCopy(
    runtime: QueryRuntime,
    copyId: string,
    snapshot: KnownSchemaCapabilities,
  ) {
    const rows = await runtime.query(
      this.prisma.sql.public.ejemplares
        .select(
          'id', 'recursoId', 'codigoInventario', 'estado', ...this.physicalColumns(snapshot),
        )
        .where((row, fns) => fns.eq(row.id, copyId))
        .limit(1)
        .build(),
    );
    if (!rows[0]) throw new NotFoundException('Ejemplar no encontrado.');
    return rows[0];
  }

  async updateManagedCopy(copyId: string, data: ManagedCopyUpdate) {
    const descriptive =
      data.estado === undefined &&
      data.habilitado === undefined &&
      data.verification === undefined;
    if (!descriptive) await this.assertPhysicalState('inventory.updateCopy');
    else await this.knownCapabilities('inventory.updateCopyDescription');
    return this.copyTransaction(async (runtime) => {
      const snapshot = descriptive
        ? await this.forTransaction(runtime).knownCapabilities(
            'inventory.updateCopyDescription',
          )
        : await this.assertPhysicalState('inventory.updateCopy', runtime);
      await this.scopeCopy(runtime, copyId);
      const copy = await this.lockCopy(runtime, copyId, snapshot);
      if (copy.estado === 'PRESTADO' || copy.estado === 'RESERVADO')
        throw new ConflictException(
          'El ejemplar tiene una operación en curso.',
        );
      const loans = await runtime.query(
        this.prisma.sql.public.prestamos
          .select('id')
          .where((row, fns) => fns.eq(row.ejemplarId, copyId))
          .where((row, fns) => fns.in(row.estado, ['ACTIVO', 'PLANIFICADO']))
          .limit(1)
          .build(),
      );
      const reservations = await runtime.query(
        this.prisma.sql.public.reservas
          .select('id')
          .where((row, fns) => fns.eq(row.ejemplarId, copyId))
          .where((row, fns) => fns.eq(row.estado, 'CONFIRMADA'))
          .limit(1)
          .build(),
      );
      if (loans[0] || reservations[0])
        throw new ConflictException(
          'El ejemplar tiene reservas o préstamos pendientes.',
        );
      const { verification, ...update } = data;
      if (
        verification !== undefined &&
        (data.estado !== 'DISPONIBLE' || !validCopyVerification(verification))
      )
        throw new BadRequestException('Verificación de aptitud inválida.');
      if (data.estado === 'DISPONIBLE') {
        if ((data.habilitado ?? copy.habilitado) !== true)
          throw new ConflictException(
            'El ejemplar requiere habilitación administrativa explícita.',
          );
        // Los padres ya están retenidos en SHARE, antes del ejemplar.
        const resources = await runtime.query(this.prisma.sql.public.recursos
          .select('id', 'categoriaId', 'activo').where((r, f) => f.eq(r.id, copy.recursoId)).build());
        if (!resources[0]?.activo)
          throw new ConflictException('El recurso está inactivo o no existe.');
        const categories = await runtime.query(this.prisma.sql.public.categorias_recurso
          .select('id', 'activo').where((r, f) => f.eq(r.id, resources[0]!.categoriaId)).build());
        if (!categories[0]?.activo)
          throw new ConflictException(
            'La categoría está inactiva o no existe.',
          );
        if (
          copy.estado === 'NO_DISPONIBLE' ||
          copy.condicionFisica !== 'APTO'
        ) {
          if (!verification)
            throw new BadRequestException(
              'Se requiere verificación explícita de aptitud y componentes completos.',
            );
        }
        if (verification) {
          if (!this.auditActor)
            throw new ConflictException(
              'La rehabilitación requiere actor y auditoría transaccional.',
            );
          if (verification.evidenceIds.length) {
            const ids = verification.evidenceIds.map((id) => id.toLowerCase());
            const evidence = await runtime.query(
              this.prisma.sql.public.evidencias_prestamo
                .select('id', 'prestamoId')
                .where((r, f) => f.in(r.id, ids))
                .build(),
            );
            if (evidence.length !== ids.length)
              throw new BadRequestException(
                'Evidencia inexistente o ajena al ejemplar.',
              );
            const contextual = await runtime.query(
              this.prisma.sql.public.prestamos
                .select('id')
                .where((r, f) =>
                  f.in(r.id, [...new Set(evidence.map((e) => e.prestamoId))]),
                )
                .where((r, f) => f.eq(r.ejemplarId, copyId))
                .build(),
            );
            const contextualIds = new Set(contextual.map((loan) => loan.id));
            if (evidence.some((e) => !contextualIds.has(e.prestamoId)))
              throw new BadRequestException(
                'Evidencia inexistente o ajena al ejemplar.',
              );
          }
        }
      }
      const rows = await runtime.query(
        this.prisma.sql.public.ejemplares
          .update({
            ...update,
            ...(verification ? { condicionFisica: 'APTO' as const } : {}),
          })
          .where((row, fns) => fns.eq(row.id, copyId))
          .returning(
            'id',
            'recursoId',
            'codigoInventario',
            'estado',
            ...this.physicalColumns(snapshot),
          )
          .build(),
      );
      if (this.auditActor)
        this.copyTransitions.push({
          copyId,
          before: copy,
          after: rows[0],
          ...(verification
            ? {
                verification: {
                  ...verification,
                  reason: verification.reason.trim(),
                  evidenceIds: verification.evidenceIds.map((id) =>
                    id.toLowerCase(),
                  ),
                },
              }
            : {}),
        });
      return rows[0]
        ? {
            ...rows[0],
            condicionFisica: rows[0].condicionFisica ?? null,
            habilitado: rows[0].habilitado ?? null,
            compatibility: this.compatibility(snapshot),
          }
        : null;
    });
  }

  async createCategory(data: {
    nombre: string;
    descripcion?: string | null;
    activo?: boolean;
    tiempoMaximoPrestamoDias: number;
    tiempoMaximoPrestamoHoras?: number;
  }) {
    return this.physicalWrite('inventory.createCategory', async (runtime) => {
      await lockLoanAdministration(this.prisma, runtime, 'shared');
      const query = this.prisma.sql.public.categorias_recurso
        .insert([
          {
            nombre: data.nombre,
            descripcion: data.descripcion ?? null,
            activo: data.activo ?? true,
            tiempoMaximoPrestamoDias: data.tiempoMaximoPrestamoDias,
            tiempoMaximoPrestamoHoras:
              data.tiempoMaximoPrestamoHoras ??
              data.tiempoMaximoPrestamoDias * 24,
          },
        ])
        .returning(
          'id',
          'nombre',
          'descripcion',
          'activo',
          'tiempoMaximoPrestamoDias',
          'tiempoMaximoPrestamoHoras',
          'createdAt',
          'updatedAt',
        )
        .build();
      const rows = await runtime.query(query);
      return rows[0] ?? null;
    });
  }

  async findAllCategories() {
    const query = this.prisma.sql.public.categorias_recurso
      .select(
        'id',
        'nombre',
        'descripcion',
        'activo',
        'tiempoMaximoPrestamoDias',
        'tiempoMaximoPrestamoHoras',
      )
      .build();
    return await this.runtime().query(query);
  }

  async findCategoryById(categoryId: string) {
    const query = this.prisma.sql.public.categorias_recurso
      .select(
        'id',
        'nombre',
        'descripcion',
        'activo',
        'tiempoMaximoPrestamoDias',
        'tiempoMaximoPrestamoHoras',
        'createdAt',
        'updatedAt',
      )
      .where((row, fns) => fns.eq(row.id, categoryId))
      .limit(1)
      .build();
    const rows = await this.runtime().query(query);
    return rows[0] ?? null;
  }

  async updateCategory(
    categoryId: string,
    data: Partial<{
      nombre: string;
      descripcion: string | null;
      activo: boolean;
      tiempoMaximoPrestamoDias: number;
      tiempoMaximoPrestamoHoras: number;
    }>,
  ) {
    if (data.activo === true) {
      return this.physicalWrite('inventory.activateCategory', (runtime) =>
        this.forTransaction(runtime).writeCategory(categoryId, data),
      );
    }
    return this.writeCategory(categoryId, data);
  }

  private async writeCategory(
    categoryId: string,
    data: Partial<{
      nombre: string;
      descripcion: string | null;
      activo: boolean;
      tiempoMaximoPrestamoDias: number;
      tiempoMaximoPrestamoHoras: number;
    }>,
  ) {
    return this.copyTransaction(async (runtime) => {
    await lockGranularLoanScope(this.prisma, runtime, { copies: [], categories: [categoryId], categoryMode: 'writer' });
    const query = this.prisma.sql.public.categorias_recurso
      .update({
        ...(data.nombre !== undefined ? { nombre: data.nombre } : {}),
        ...(data.descripcion !== undefined
          ? { descripcion: data.descripcion }
          : {}),
        ...(data.activo !== undefined ? { activo: data.activo } : {}),
        ...(data.tiempoMaximoPrestamoDias !== undefined
          ? { tiempoMaximoPrestamoDias: data.tiempoMaximoPrestamoDias }
          : {}),
        ...(data.tiempoMaximoPrestamoHoras !== undefined
          ? { tiempoMaximoPrestamoHoras: data.tiempoMaximoPrestamoHoras }
          : {}),
      })
      .where((row, fns) => fns.eq(row.id, categoryId))
      .returning(
        'id',
        'nombre',
        'descripcion',
        'activo',
        'tiempoMaximoPrestamoDias',
        'createdAt',
        'updatedAt',
        'tiempoMaximoPrestamoHoras',
      )
      .build();
    const rows = await runtime.query(query);
    return rows[0] ?? null;
    });
  }

  async deleteCategory(categoryId: string) {
    try {
      const deleteWithGuard = async (runtime: QueryRuntime) => {
        // Exclusión excepcional ANTES de filas; cubre referencias JSON/texto sin FK.
        await lockLoanAdministration(this.prisma, runtime, 'exclusive');
        // Las referencias JSON/texto no tienen FK. El bloqueo impide escritores
        // concurrentes entre la revalidación y el borrado; NOWAIT evita esperas
        // largas/deadlocks con circulación. No se usa una cascada destructiva.
        await runtime.query(
          this.prisma.client.raw.sql`
          LOCK TABLE public.categorias_recurso, public.recursos,
            public.ejemplares, public.accesorios_recurso,
            public.observaciones_ejemplar, public.reservas, public.prestamos,
            public.inspecciones_devolucion, public.versiones_regla,
            public.versiones_terminos, public.auditorias_usuario
          IN SHARE ROW EXCLUSIVE MODE NOWAIT
        `
            .returnsRow({})
            .build(),
        );
        const scoped = this.forTransaction(runtime);
        const preview = await scoped.previewCategoryDeletion(categoryId);
        if (!preview.canDelete)
          throw new ConflictException(
            'La categoría tiene historial o dependencias que deben conservarse. Puede desactivarla.',
          );
        const sql = this.prisma.sql.public;
        for (const id of preview.copyIds)
          await runtime.query(
            sql.ejemplares
              .delete()
              .where((r, f) => f.eq(r.id, id))
              .returning('id')
              .build(),
          );
        for (const id of preview.accessoryIds)
          await runtime.query(
            sql.accesorios_recurso
              .delete()
              .where((r, f) => f.eq(r.id, id))
              .returning('id')
              .build(),
          );
        for (const id of preview.resourceIds)
          await runtime.query(
            sql.recursos
              .delete()
              .where((r, f) => f.eq(r.id, id))
              .returning('id')
              .build(),
          );
        const rows = await runtime.query(
          sql.categorias_recurso
            .delete()
            .where((r, f) => f.eq(r.id, categoryId))
            .returning('id')
            .build(),
        );
        return rows.length;
      };
      return this.transactionRuntime ? await deleteWithGuard(this.transactionRuntime)
        : await committedDeadlineTransaction(this.prisma, deleteWithGuard);
    } catch (error) {
      const e = error as { code?: string; cause?: { code?: string } };
      if (
        ['23503', '23505', '55P03', '40P01', '40001'].includes(
          e.cause?.code ?? e.code ?? '',
        )
      )
        throw new ConflictException(
          'No se pudo eliminar por dependencias o una operación concurrente. Reintente o desactive la categoría.',
        );
      throw error;
    }
  }

  async getCategoryPolicies(categoryId: string) {
    const runtime = this.runtime();
    const terms = await new PrismaTermsRepository(this.prisma)
      .forTransaction(runtime)
      .readPublicVersion();
    const sql = this.prisma.sql.public;
    const rules = await runtime.query(
      sql.reglas_uso.select('versionVigenteId').build(),
    );
    const versions = rules.length ? await runtime.query(
      sql.versiones_regla.select('id', 'estado')
        .where((r, f) => f.in(r.id, rules.map((rule) => rule.versionVigenteId).filter((id): id is string => id !== null)))
        .build(),
    ) : [];
    const active = new Set(
      versions
        .filter(
          (v) =>
            v.estado === 'ACTIVA' &&
            rules.some((r) => r.versionVigenteId === v.id),
        )
        .map((v) => v.id),
    );
    return categoryPolicyConfiguration(terms, categoryId, active);
  }

  async previewCategoryDeletion(
    categoryId: string,
  ): Promise<CategoryDeletionPreview> {
    const category = await this.findCategoryById(categoryId);
    if (!category) throw new NotFoundException('Categoría no encontrada.');
    const resources = await this.findAllResources({ categoryId });
    const resourceIds = resources.map((r) => r.id as string);
    const copies = (
      await Promise.all(resourceIds.map((id) => this.findCopiesByResource(id)))
    ).flat();
    const copyIds = copies.map((c) => c.id as string);
    const accessories = (
      await Promise.all(
        resourceIds.map((id) => this.findResourceAccessories(id)),
      )
    ).flat();
    const accessoryIds = accessories.map((a) => a.id);
    const ids = [categoryId, ...resourceIds, ...copyIds, ...accessoryIds];
    // Conservador: también conserva referencias embebidas en texto histórico.
    const references = (value: unknown) =>
      ids.some((id) =>
        JSON.stringify(value ?? '')
          .toLowerCase()
          .includes(id.toLowerCase()),
      );
    const sql = this.prisma.sql.public;
    const runtime = this.runtime();
    const blockers: CategoryDeletionPreview['blockers'] = [];
    const add = (dependency: string, count: number) => {
      if (count)
        blockers.push({
          dependency,
          count,
          reason:
            'Referencia histórica o configuración versionada; desactive para conservarla.',
        });
    };
    const reservations = await runtime.query(
      sql.reservas.select('id', 'ejemplarId', 'configurationSnapshot').build(),
    );
    const loans = await runtime.query(
      sql.prestamos.select('id', 'ejemplarId', 'configurationSnapshot').build(),
    );
    const observations = await runtime.query(
      sql.observaciones_ejemplar.select('id', 'ejemplarId').build(),
    );
    const inspections = await runtime.query(
      sql.inspecciones_devolucion
        .select('id', 'configurationSnapshot', 'parts')
        .build(),
    );
    const versions = await runtime.query(
      sql.versiones_regla.select('id', 'descripcion').build(),
    );
    const terms = await runtime.query(
      sql.versiones_terminos.select('id', 'contenido').build(),
    );
    const audits = await runtime.query(
      sql.auditorias_usuario
        .select('id', 'datosAnteriores', 'datosNuevos', 'motivo')
        .build(),
    );
    add('reservas', reservations.filter(references).length);
    add('prestamos', loans.filter(references).length);
    add('observaciones_ejemplar', observations.filter(references).length);
    add('inspecciones_devolucion', inspections.filter(references).length);
    add('versiones_regla', versions.filter(references).length);
    add('versiones_terminos', terms.filter(references).length);
    add('auditorias_usuario', audits.filter(references).length);
    add(
      'operaciones_pendientes',
      copies.filter((c) => c.estado === 'PRESTADO' || c.estado === 'RESERVADO')
        .length,
    );
    const canDelete = blockers.length === 0;
    return {
      categoryId,
      nombre: category.nombre,
      resourceIds,
      copyIds,
      accessoryIds,
      resourceCount: resourceIds.length,
      copyCount: copyIds.length,
      blockers,
      canDelete,
      wouldDelete: {
        categories: canDelete ? 1 : 0,
        resources: canDelete ? resourceIds.length : 0,
        copies: canDelete ? copyIds.length : 0,
        accessories: canDelete ? accessoryIds.length : 0,
      },
      alternative: 'DEACTIVATE',
    };
  }

  async countResourcesByCategory(categoryId: string): Promise<number> {
    const query = this.prisma.sql.public.recursos
      .select('id')
      .where((row, fns) => fns.eq(row.categoriaId, categoryId))
      .build();
    const rows = await this.runtime().query(query);
    return rows.length;
  }

  async createResource(data: {
    categoriaId: string;
    activo?: boolean;
    nombre: string;
    descripcion?: string | null;
  }) {
    return this.physicalWrite('inventory.createResource', async (runtime) => {
      await lockGranularLoanScope(this.prisma, runtime, { copies: [], categories: [data.categoriaId] });
      const category = (await runtime.query(this.prisma.sql.public.categorias_recurso
        .select('activo').where((r, f) => f.eq(r.id, data.categoriaId)).limit(1).build()))[0];
      if (!category?.activo) throw new ConflictException('La categoría está inactiva o no existe.');
      const query = this.prisma.sql.public.recursos
        .insert([
          {
            categoriaId: data.categoriaId,
            activo: data.activo ?? true,
            nombre: data.nombre,
            descripcion: data.descripcion ?? null,
          },
        ])
        .returning(
          'id',
          'activo',
          'categoriaId',
          'nombre',
          'descripcion',
          'duracionPrestamoHoras',
          'createdAt',
          'updatedAt',
        )
        .build();
      const rows = await runtime.query(query);
      return rows[0] ?? null;
    });
  }

  async findAllResources(filters?: {
    categoryId?: string;
    available?: boolean;
    search?: string;
    limit?: number;
    offset?: number;
  }) {
    let base = this.prisma.sql.public.recursos.select(
      'id',
      'activo',
      'categoriaId',
      'nombre',
      'descripcion',
      'duracionPrestamoHoras',
      'createdAt',
      'updatedAt',
    );

    if (filters?.categoryId) {
      base = base.where((row, fns) =>
        fns.eq(row.categoriaId, filters.categoryId!),
      );
    }

    if (filters?.search) {
      base = base.where((row, fns) =>
        fns.ilike(row.nombre, `%${filters.search!}%`),
      );
    }

    if (filters?.limit !== undefined) {
      base = base.limit(filters.limit);
    }
    if (filters?.offset !== undefined) {
      base = base.offset(filters.offset);
    }

    const query = base.build();
    return await this.runtime().query(query);
  }

  async countResources(filters?: { categoryId?: string; search?: string }) {
    let base = this.prisma.sql.public.recursos.select('id');
    if (filters?.categoryId) {
      base = base.where((row, fns) =>
        fns.eq(row.categoriaId, filters.categoryId!),
      );
    }
    if (filters?.search) {
      base = base.where((row, fns) =>
        fns.ilike(row.nombre, `%${filters.search!}%`),
      );
    }
    const rows = await this.runtime().query(base.build());
    return rows.length;
  }

  async findResourceById(resourceId: string) {
    const query = this.prisma.sql.public.recursos
      .select(
        'id',
        'activo',
        'categoriaId',
        'nombre',
        'descripcion',
        'duracionPrestamoHoras',
        'createdAt',
        'updatedAt',
      )
      .where((row, fns) => fns.eq(row.id, resourceId))
      .limit(1)
      .build();
    const rows = await this.runtime().query(query);
    return rows[0] ?? null;
  }

  async updateResource(
    resourceId: string,
    data: Partial<{
      categoriaId: string;
      activo: boolean;
      nombre: string;
      descripcion?: string | null;
    }>,
  ) {
    if (data.activo === true || data.categoriaId !== undefined) {
      return this.physicalWrite(
        'inventory.activateResource',
        async (runtime) => {
          return this.forTransaction(runtime).writeResource(resourceId, data);
        },
      );
    }
    return this.writeResource(resourceId, data);
  }

  private async writeResource(
    resourceId: string,
    data: Partial<{
      categoriaId: string;
      activo: boolean;
      nombre: string;
      descripcion?: string | null;
    }>,
  ) {
    return this.copyTransaction(async (runtime) => {
    const previous = await this.scopeResource(runtime, resourceId, 'writer', data.categoriaId ? [data.categoriaId] : []);
    if (data.categoriaId !== undefined || data.activo === true) {
      const current = (await runtime.query(this.prisma.sql.public.recursos.select('categoriaId')
        .where((r, f) => f.eq(r.id, resourceId)).limit(1).build()))[0];
      const categoryId = data.categoriaId ?? current?.categoriaId;
      const category = categoryId ? (await runtime.query(this.prisma.sql.public.categorias_recurso
        .select('activo').where((r, f) => f.eq(r.id, categoryId)).limit(1).build()))[0] : undefined;
      if (!category?.activo) throw new ConflictException('La categoría está inactiva o no existe.');
    }
    const query = this.prisma.sql.public.recursos
      .update({
        ...(data.categoriaId !== undefined
          ? { categoriaId: data.categoriaId }
          : {}),
        ...(data.activo !== undefined ? { activo: data.activo } : {}),
        ...(data.nombre !== undefined ? { nombre: data.nombre } : {}),
        ...(data.descripcion !== undefined
          ? { descripcion: data.descripcion ?? null }
          : {}),
      })
      .where((row, fns) => fns.eq(row.id, resourceId))
      .returning(
        'id',
        'activo',
        'categoriaId',
        'nombre',
        'descripcion',
        'duracionPrestamoHoras',
        'createdAt',
        'updatedAt',
      )
      .build();
    const rows = await runtime.query(query);
    if (rows[0] && data.categoriaId !== undefined && previous.categoriaId !== rows[0].categoriaId)
      this.prisma.recordDeadline?.(runtime, 'resource', resourceId);
    return rows[0] ?? null;
    });
  }

  async deleteResource(resourceId: string) {
    return this.copyTransaction(async (runtime) => {
    await this.scopeResource(runtime, resourceId);
    const query = this.prisma.sql.public.recursos
      .delete()
      .where((row, fns) => fns.eq(row.id, resourceId))
      .returning('id')
      .build();
    const rows = await runtime.query(query);
    return rows.length;
    });
  }

  async countCopiesByResource(resourceId: string): Promise<number> {
    const query = this.prisma.sql.public.ejemplares
      .select('id')
      .where((row, fns) => fns.eq(row.recursoId, resourceId))
      .build();
    const rows = await this.runtime().query(query);
    return rows.length;
  }

  async countAvailableCopiesByResource(
    resourceId: string,
  ): Promise<number | null> {
    return this.schemaRead(
      'inventory.countAvailableCopies',
      async (snapshot) => {
        if (!snapshot.bundles.copyPhysicalState) return null;
        const resource = await this.findResourceById(resourceId);
        const category =
          resource && (await this.findCategoryById(resource.categoriaId));
        if (resource?.activo !== true || category?.activo !== true) return 0;
        const query = this.prisma.sql.public.ejemplares
          .select('id')
          .where((row, fns) => fns.eq(row.recursoId, resourceId))
          .where((row, fns) => fns.eq(row.estado, 'DISPONIBLE'))
          .where((row, fns) => fns.eq(row.condicionFisica, 'APTO'))
          .where((row, fns) => fns.eq(row.habilitado, true))
          .build();
        const rows = await this.runtime().query(query);
        return rows.length;
      },
    );
  }

  async countCopiesByResourceAndState(
    resourceId: string,
    estado: InventoryCopyStatus,
  ): Promise<number> {
    const query = this.prisma.sql.public.ejemplares
      .select('id')
      .where((row, fns) => fns.eq(row.recursoId, resourceId))
      .where((row, fns) => fns.eq(row.estado, estado))
      .build();
    const rows = await this.runtime().query(query);
    return rows.length;
  }

  async createCopy(data: {
    recursoId: string;
    codigoInventario: string;
    estado?: InventoryCopyStatus;
  }) {
    return this.physicalWrite('inventory.createCopy', async (runtime) => {
      await this.scopeResource(runtime, data.recursoId, 'reader');
      const resource = (await runtime.query(this.prisma.sql.public.recursos.select('activo', 'categoriaId')
        .where((r, f) => f.eq(r.id, data.recursoId)).limit(1).build()))[0];
      const category = resource && (await runtime.query(this.prisma.sql.public.categorias_recurso.select('activo')
        .where((r, f) => f.eq(r.id, resource.categoriaId)).limit(1).build()))[0];
      if (!resource?.activo || !category?.activo)
        throw new ConflictException('El recurso o la categoría están inactivos.');
      const estado: InventoryCopyStatus = (data.estado ??
        'DISPONIBLE') as InventoryCopyStatus;
      const query = this.prisma.sql.public.ejemplares
        .insert([
          {
            recursoId: data.recursoId,
            codigoInventario: data.codigoInventario,
            estado,
            condicionFisica: 'APTO',
            habilitado: true,
          },
        ])
        .returning(
          'id',
          'recursoId',
          'codigoInventario',
          'estado',
          'condicionFisica',
          'habilitado',
          'createdAt',
          'updatedAt',
        )
        .build();
      const rows = await runtime.query(query);
      return rows[0] ?? null;
    });
  }

  async findCopiesByResource(resourceId: string) {
    return this.schemaRead('inventory.listCopies', async (snapshot) => {
      const query = this.prisma.sql.public.ejemplares
        .select(
          'id',
          'recursoId',
          'codigoInventario',
          'estado',
          ...this.physicalColumns(snapshot),
          'createdAt',
          'updatedAt',
        )
        .where((row, fns) => fns.eq(row.recursoId, resourceId))
        .build();
      const rows = await this.runtime().query(query);
      return rows.map((row) => ({
        ...row,
        condicionFisica: row.condicionFisica ?? null,
        habilitado: row.habilitado ?? null,
        compatibility: this.compatibility(snapshot),
      }));
    });
  }

  async findCopyById(copyId: string) {
    return this.schemaRead('inventory.getCopy', async (snapshot) => {
      const query = this.prisma.sql.public.ejemplares
        .select(
          'id',
          'recursoId',
          'codigoInventario',
          'estado',
          ...this.physicalColumns(snapshot),
          'createdAt',
          'updatedAt',
        )
        .where((row, fns) => fns.eq(row.id, copyId))
        .limit(1)
        .build();
      const rows = await this.runtime().query(query);
      if (!rows[0]) throw new NotFoundException('Ejemplar no encontrado.');
      return {
        ...rows[0],
        condicionFisica: rows[0].condicionFisica ?? null,
        habilitado: rows[0].habilitado ?? null,
        compatibility: this.compatibility(snapshot),
      };
    });
  }

  async deleteCopy(copyId: string) {
    // Nunca se borra físicamente: observaciones, préstamos y reservas se conservan.
    await this.updateManagedCopy(copyId, {
      estado: 'NO_DISPONIBLE',
      habilitado: false,
    });
    return 1;
  }

  async updateCopyState(copyId: string, estado: InventoryCopyStateManaged) {
    return this.updateManagedCopy(copyId, { estado });
  }

  async markCopyAsLoaned(copyId: string) {
    return this.physicalWrite('inventory.markCopyAsLoaned', async (runtime) => {
      await this.scopeCopy(runtime, copyId);
      const copy = (await runtime.query(this.prisma.sql.public.ejemplares.select('recursoId')
        .where((r, f) => f.eq(r.id, copyId)).limit(1).build()))[0];
      const resource = copy && (await runtime.query(this.prisma.sql.public.recursos.select('categoriaId', 'activo')
        .where((r, f) => f.eq(r.id, copy.recursoId)).limit(1).build()))[0];
      const category = resource && (await runtime.query(this.prisma.sql.public.categorias_recurso.select('activo')
        .where((r, f) => f.eq(r.id, resource.categoriaId)).limit(1).build()))[0];
      if (!resource?.activo || !category?.activo)
        throw new ConflictException('El recurso o la categoría están inactivos.');
      const query = this.prisma.sql.public.ejemplares
        .update({ estado: 'PRESTADO' })
        .where((row, fns) => fns.eq(row.id, copyId))
        .where((row, fns) => fns.eq(row.estado, 'DISPONIBLE'))
        .where((row, fns) => fns.eq(row.condicionFisica, 'APTO'))
        .where((row, fns) => fns.eq(row.habilitado, true))
        .returning(
          'id',
          'recursoId',
          'codigoInventario',
          'estado',
          'createdAt',
          'updatedAt',
        )
        .build();
      const rows = await runtime.query(query);
      if (!rows[0])
        throw new ConflictException('El ejemplar no está apto y disponible.');
      return rows[0] ?? null;
    });
  }

  async createObservation(data: { ejemplarId: string; descripcion: string }) {
    const query = this.prisma.sql.public.observaciones_ejemplar
      .insert([{ ejemplarId: data.ejemplarId, descripcion: data.descripcion }])
      .returning('id', 'ejemplarId', 'descripcion', 'fecha', 'createdAt')
      .build();
    const rows = await this.runtime().query(query);
    return rows[0] ?? null;
  }

  async findObservationsByCopy(copyId: string) {
    const query = this.prisma.sql.public.observaciones_ejemplar
      .select('id', 'ejemplarId', 'descripcion', 'fecha', 'createdAt')
      .where((row, fns) => fns.eq(row.ejemplarId, copyId))
      .build();
    return await this.runtime().query(query);
  }
}
