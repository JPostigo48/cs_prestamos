import { Injectable } from '@nestjs/common';
import { committedDeadlineTransaction, PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import { lockLoanPolicyWriter } from '../../../../../shared/infrastructure/prisma/lock-loan-inventory.js';
import type {
  RuleStatus,
  RuleVersion,
  UsageRule,
} from '../../../domain/entities/usage-rule.js';
import {
  RuleRepository,
  type RuleVersionData,
} from '../../../domain/repositories/rule.repository.js';

@Injectable()
export class PrismaRuleRepository implements RuleRepository {
  constructor(private readonly prisma: PrismaService) {}

  private runtime() { return this.prisma.client.runtime(); }
  private version(row: any): RuleVersion {
    return { id: row.id, ruleId: row.reglaId, number: row.numero, title: row.titulo, description: row.descripcion, penaltyPercentage: Number(row.penalizacionPorcentual), consequence: row.consecuencia, suspensionType: row.tipoSuspension, suspensionDays: row.diasSuspension, status: row.estado };
  }

  async create(data: RuleVersionData): Promise<UsageRule> {
    return committedDeadlineTransaction(this.prisma, async (tx) => {
      await lockLoanPolicyWriter(this.prisma, tx);
      const rule = (await tx.query(this.prisma.sql.public.reglas_uso.insert([{}]).returning('id').build()))[0];
      const version = (await tx.query(this.prisma.sql.public.versiones_regla.insert([{ reglaId: rule.id, numero: 1, titulo: data.title, descripcion: data.description, penalizacionPorcentual: data.penaltyPercentage.toFixed(2), consecuencia: data.consequence, tipoSuspension: data.suspensionType, diasSuspension: data.suspensionDays ?? null, estado: 'ACTIVA' }]).returning('id').build()))[0];
      await tx.query(this.prisma.sql.public.reglas_uso.update({ versionVigenteId: version.id }).where((r, f) => f.eq(r.id, rule.id)).build());
      this.prisma.recordDeadline?.(tx, 'rule', version.id);
      return { id: rule.id, currentVersionId: version.id, versions: [this.version({ ...version, reglaId: rule.id, numero: 1, titulo: data.title, descripcion: data.description, penalizacionPorcentual: data.penaltyPercentage, consecuencia: data.consequence, tipoSuspension: data.suspensionType, diasSuspension: data.suspensionDays ?? null, estado: 'ACTIVA' })] };
    });
  }

  async findById(ruleId: string): Promise<UsageRule | null> {
    const rules = await this.runtime().query(this.prisma.sql.public.reglas_uso.select('id', 'versionVigenteId').where((r, f) => f.eq(r.id, ruleId)).limit(1).build());
    if (!rules[0]) return null;
    const rows = await this.runtime().query(this.prisma.sql.public.versiones_regla.select('id','reglaId','numero','titulo','descripcion','penalizacionPorcentual','consecuencia','tipoSuspension','diasSuspension','estado').where((r, f) => f.eq(r.reglaId, ruleId)).build());
    return { id: rules[0].id, currentVersionId: rules[0].versionVigenteId, versions: rows.map((r: any) => this.version(r)) };
  }

  async addVersion(ruleId: string, data: RuleVersionData): Promise<RuleVersion> {
    return committedDeadlineTransaction(this.prisma, async (tx) => {
      await lockLoanPolicyWriter(this.prisma, tx);
      const versions = await tx.query(this.prisma.sql.public.versiones_regla.select('numero')
        .where((r, f) => f.eq(r.reglaId, ruleId)).build());
      const number = Math.max(0, ...versions.map(v => v.numero)) + 1;
      const [previous] = await tx.query(this.prisma.client.raw.sql`
        SELECT "versionVigenteId"::text AS "versionVigenteId" FROM public.reglas_uso WHERE id = ${ruleId}::uuid FOR NO KEY UPDATE
      `.returnsRow({ versionVigenteId: 'pg/text@1' }).build());
      const rows = await tx.query(this.prisma.sql.public.versiones_regla.insert([{ reglaId: ruleId, numero: number, titulo: data.title, descripcion: data.description, penalizacionPorcentual: data.penaltyPercentage.toFixed(2), consecuencia: data.consequence, tipoSuspension: data.suspensionType, diasSuspension: data.suspensionDays ?? null, estado: 'ACTIVA' }]).returning('id','reglaId','numero','titulo','descripcion','penalizacionPorcentual','consecuencia','tipoSuspension','diasSuspension','estado').build());
      const version = rows[0];
      await tx.query(this.prisma.sql.public.reglas_uso.update({ versionVigenteId: version.id }).where((r, f) => f.eq(r.id, ruleId)).build());
      if (previous?.versionVigenteId) this.prisma.recordDeadline?.(tx, 'rule', previous.versionVigenteId);
      this.prisma.recordDeadline?.(tx, 'rule', version.id);
      return this.version(version);
    });
  }

  async setStatus(ruleId: string, status: RuleStatus): Promise<RuleVersion> {
    return committedDeadlineTransaction(this.prisma, async (tx) => {
      await lockLoanPolicyWriter(this.prisma, tx);
      const [rule] = await tx.query(this.prisma.client.raw.sql`
        SELECT "versionVigenteId"::text AS "versionVigenteId" FROM public.reglas_uso WHERE id = ${ruleId}::uuid FOR NO KEY UPDATE
      `.returnsRow({ versionVigenteId: 'pg/text@1' }).build());
      const versionId = rule?.versionVigenteId;
      if (!versionId) throw new Error('Regla no encontrada.');
      const table = this.prisma.sql.public.versiones_regla;
      const [current] = await tx.query(table.select('id','reglaId','numero','titulo','descripcion','penalizacionPorcentual','consecuencia','tipoSuspension','diasSuspension','estado')
        .where((r, f) => f.eq(r.id, versionId)).limit(1).build());
      if (!current) throw new Error('Regla no encontrada.');
      if (current.estado === status) return this.version(current);
      const [updated] = await tx.query(table.update({ estado: status }).where((r, f) => f.eq(r.id, versionId))
        .returning('id','reglaId','numero','titulo','descripcion','penalizacionPorcentual','consecuencia','tipoSuspension','diasSuspension','estado').build());
      this.prisma.recordDeadline?.(tx, 'rule', versionId);
      return this.version(updated);
    });
  }

  async findActiveVersions(): Promise<RuleVersion[]> {
    const rules = await this.runtime().query(this.prisma.sql.public.reglas_uso.select('versionVigenteId').build());
    const currentIds = new Set(rules.map((rule) => rule.versionVigenteId));
    const rows = await this.runtime().query(this.prisma.sql.public.versiones_regla.select('id','reglaId','numero','titulo','descripcion','penalizacionPorcentual','consecuencia','tipoSuspension','diasSuspension','estado').where((r, f) => f.eq(r.estado, 'ACTIVA')).build());
    return rows.filter((row) => currentIds.has(row.id)).map((r: any) => this.version(r));
  }
}
