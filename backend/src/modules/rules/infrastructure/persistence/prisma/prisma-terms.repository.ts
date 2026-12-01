import { Injectable } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import type { PublicTerms } from '../../../domain/entities/public-terms.js';
import {
  termsPolicyManifest,
  projectPublicPolicy,
} from '../../../domain/public-terms-policy.js';
import { committedDeadlineTransaction, PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import { lockLoanPolicyWriter } from '../../../../../shared/infrastructure/prisma/lock-loan-inventory.js';
import type {
  TermsAcceptance,
  TermsVersion,
} from '../../../domain/entities/terms.js';
import {
  TermsRepository,
  type AcceptTermsVersionData,
  type CreateTermsVersionData,
} from '../../../domain/repositories/terms.repository.js';

@Injectable()
export class PrismaTermsRepository implements TermsRepository {
  private transactionRuntime?: Pick<
    ReturnType<PrismaService['client']['runtime']>,
    'query'
  >;
  constructor(private readonly prisma: PrismaService) {}

  forTransaction(
    runtime: Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>,
  ) {
    const scoped = new PrismaTermsRepository(this.prisma);
    scoped.transactionRuntime = runtime;
    return scoped;
  }

  async readPublicVersion(versionId?: string): Promise<PublicTerms | null> {
    const sql = this.prisma.sql.public;
    let query = sql.versiones_terminos.select(
      'id',
      'numero',
      'titulo',
      'contenido',
      'createdAt',
    );
    if (versionId) query = query.where((r, f) => f.eq(r.id, versionId));
    else query = query.orderBy((r) => r.numero, { direction: 'desc' })
      .orderBy((r) => r.id, { direction: 'asc' }).limit(1);
    const rows = await this.runtime().query(query.build());
    // El contrato no tiene fechas de vigencia programada: mayor número publicado,
    // igual que elegibilidad. Desempate estable, incluso ante datos inválidos antiguos.
    const row = rows.sort(
      (a, b) => b.numero - a.numero || a.id.localeCompare(b.id),
    )[0];
    if (!row) return null;
    const terms = this.mapVersion(row);
    const manifest = termsPolicyManifest(terms);
    const publishedAt = row.createdAt
      ? new Date(row.createdAt.epochMilliseconds).toISOString()
      : null;
    if (!manifest)
      return {
        ...terms,
        publishedAt,
        policiesStatus: 'UNAVAILABLE',
        policies: [],
      };
    const policies: PublicTerms['policies'] = [];
    const versions = await this.runtime().query(
      sql.versiones_regla
        .select(
          'id',
          'reglaId',
          'numero',
          'titulo',
          'descripcion',
          'penalizacionPorcentual',
          'consecuencia',
          'tipoSuspension',
          'diasSuspension',
        )
        .where((r, f) => f.in(r.id, manifest.ids))
        .build(),
    );
    const byId = new Map(versions.map((version) => [version.id, version]));
    for (const id of manifest.ids) {
      const version = byId.get(id);
      const policy = version && projectPublicPolicy(version, manifest.legacy);
      if (policy) policies.push(policy);
    }
    return {
      ...terms,
      publishedAt,
      policiesStatus:
        policies.length === manifest.ids.length ? 'COMPLETE' : 'INCOMPLETE',
      policies,
    };
  }

  /** Una lectura de publicaciones y una de versiones para una página histórica. */
  async readPublicVersions(ids: readonly string[]): Promise<Map<string, PublicTerms | null>> {
    const result = new Map<string, PublicTerms | null>();
    if (!ids.length) return result;
    const sql = this.prisma.sql.public;
    const rows = await this.runtime().query(sql.versiones_terminos
      .select('id', 'numero', 'titulo', 'contenido', 'createdAt')
      .where((r, f) => f.in(r.id, [...new Set(ids)])).build());
    const manifests = rows.map((row) => ({ row, manifest: termsPolicyManifest(this.mapVersion(row)) }));
    const versionIds = [...new Set(manifests.flatMap(({ manifest }) => manifest?.ids ?? []))];
    const versions = versionIds.length ? await this.runtime().query(sql.versiones_regla
      .select('id', 'reglaId', 'numero', 'titulo', 'descripcion', 'penalizacionPorcentual',
        'consecuencia', 'tipoSuspension', 'diasSuspension')
      .where((r, f) => f.in(r.id, versionIds)).build()) : [];
    const byId = new Map(versions.map((version) => [version.id, version]));
    for (const { row, manifest } of manifests) {
      const policies = manifest?.ids.flatMap((id) => {
        const version = byId.get(id);
        const policy = version && projectPublicPolicy(version, manifest.legacy);
        return policy ? [policy] : [];
      }) ?? [];
      result.set(row.id, {
        ...this.mapVersion(row),
        publishedAt: row.createdAt ? new Date(row.createdAt.epochMilliseconds).toISOString() : null,
        policiesStatus: !manifest ? 'UNAVAILABLE' : policies.length === manifest.ids.length ? 'COMPLETE' : 'INCOMPLETE',
        policies,
      });
    }
    return result;
  }

  private runtime() {
    return this.transactionRuntime ?? this.prisma.client.runtime();
  }
  private mapVersion(row: any): TermsVersion {
    return {
      id: row.id,
      number: row.numero,
      title: row.titulo,
      content: row.contenido,
    };
  }
  async createVersion(data: CreateTermsVersionData): Promise<TermsVersion> {
    const write = async (tx: NonNullable<typeof this.transactionRuntime>) => {
      await lockLoanPolicyWriter(this.prisma, tx);
      const table = this.prisma.sql.public.versiones_terminos;
      const rows = await tx.query(table
        .insert([
          {
            numero: data.number,
            titulo: data.title ?? null,
            contenido: data.content ?? null,
          },
        ])
        .returning('id', 'numero', 'titulo', 'contenido')
        .build(),
      );
      const publication = this.mapVersion(rows[0]);
      this.prisma.recordDeadline?.(tx, 'history', publication.id);
      const latest = await tx.query(table.select('id').orderBy((r) => r.numero, { direction: 'desc' }).limit(1).build());
      if (latest[0]?.id === publication.id) this.prisma.recordDeadline?.(tx, 'policy', 'current');
      return publication;
    };
    return this.transactionRuntime ? write(this.transactionRuntime) : committedDeadlineTransaction(this.prisma, write);
  }

  async findVersionById(versionId: string): Promise<TermsVersion | null> {
    const rows = await this.runtime().query(
      this.prisma.sql.public.versiones_terminos
        .select('id', 'numero', 'titulo', 'contenido')
        .where((r, f) => f.eq(r.id, versionId))
        .limit(1)
        .build(),
    );
    return rows[0] ? this.mapVersion(rows[0]) : null;
  }

  async accept(data: AcceptTermsVersionData): Promise<TermsAcceptance> {
    try {
      const rows = await this.runtime().query(
        this.prisma.sql.public.aceptaciones_terminos
          .insert([
            {
              usuarioId: data.userId,
              versionTerminosId: data.termsVersionId,
              fecha: Temporal.Instant.from(data.acceptedAt.toISOString()),
            },
          ])
          .returning('id', 'usuarioId', 'versionTerminosId', 'fecha')
          .build(),
      );
      return {
        id: rows[0].id,
        userId: rows[0].usuarioId,
        termsVersionId: rows[0].versionTerminosId,
        acceptedAt: new Date(rows[0].fecha.epochMilliseconds),
      };
    } catch (error) {
      if (String(error).toLowerCase().includes('unique'))
        throw new Error('Los términos ya fueron aceptados.');
      throw error;
    }
  }

  async findAcceptancesByUserId(userId: string): Promise<TermsAcceptance[]> {
    const rows = await this.runtime().query(
      this.prisma.sql.public.aceptaciones_terminos
        .select('id', 'usuarioId', 'versionTerminosId', 'fecha')
        .where((r, f) => f.eq(r.usuarioId, userId))
        .build(),
    );
    return rows.map((r: any) => ({
      id: r.id,
      userId: r.usuarioId,
      termsVersionId: r.versionTerminosId,
      acceptedAt: new Date(r.fecha.epochMilliseconds),
    }));
  }

  async hasAcceptedCurrentVersion(userId: string): Promise<boolean> {
    const versions = await this.runtime().query(
      this.prisma.sql.public.versiones_terminos.select('id', 'numero')
        .orderBy((r) => r.numero, { direction: 'desc' })
        .orderBy((r) => r.id, { direction: 'asc' }).limit(1).build(),
    );
    if (versions.length === 0) return false;
    const acceptances = await this.runtime().query(
      this.prisma.sql.public.aceptaciones_terminos
        .select('id')
        .where((row, fns) => fns.eq(row.usuarioId, userId))
        .where((row, fns) => fns.eq(row.versionTerminosId, versions[0]!.id))
        .limit(1)
        .build(),
    );
    return Boolean(acceptances[0]);
  }
}
