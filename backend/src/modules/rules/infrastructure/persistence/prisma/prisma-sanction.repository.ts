import { lockLoanAdministration } from '../../../../../shared/infrastructure/prisma/lock-granular-loan-scope.js';
import { assertCirculationScope, lockCirculationScope } from '../../../../loans/infrastructure/integration/loan-operation-scope.js';
import { lockPublishedLoanPolicy } from '../../../../../shared/infrastructure/prisma/lock-loan-inventory.js';
import { copyTrustAllowed } from '../../../../loans/infrastructure/integration/loan-trust-access.js';
import { releaseReservedCopy } from '../../../../loans/infrastructure/integration/release-reserved-copy.js';
import { hasEffectiveUserRestriction } from './effective-user-restriction.js';
import { assertLoanSchema, loanSchemaTransaction, scopedLoanTransaction, requireLoanColumns, SANCTION_OPERATION_SCHEMA } from '../../../../loans/infrastructure/loan-schema.js';
import type { KnownSchemaCapabilities } from '../../../../../shared/infrastructure/prisma/schema-capabilities.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Temporal } from 'temporal-polyfill/full';
import { PrismaService } from '../../../../../shared/infrastructure/prisma/prisma.service.js';
import {
  instantToDate,
  nullableInstantToDate,
} from '../../../../../shared/infrastructure/prisma/instant-to-date.js';
import type { AuditActor } from '../../../../../shared/application/audit-actor.js';
import {
  SanctionRepository,
  type AppealsQuery,
  type SanctionDetail,
  type SuspendUserData,
} from '../../../domain/repositories/sanction.repository.js';
import type { Appeal, AppealStatus } from '../../../domain/entities/appeal.js';
import type {
  RuleVersion,
  RuleStatus,
} from '../../../domain/entities/usage-rule.js';
import { SuspensionType } from '../../../domain/entities/usage-rule.js';
import { calculateTrustPenalty } from '../../../domain/entities/violation.js';
import {
  effectiveSanctionStatus,
  scheduleSanction,
} from '../../../domain/entities/sanction-schedule.js';
import { readOfficialPolicyEffect } from '../../../domain/official-policy.catalog.js';
import { PrismaTermsRepository } from './prisma-terms.repository.js';

type Runtime = Pick<ReturnType<PrismaService['client']['runtime']>, 'query'>;
type SanctionRow = {
  id: string;
  usuarioId: string;
  incumplimientoId: string | null;
  reglaId: string | null;
  versionReglaId: string | null;
  estado: SanctionDetail['status'];
  fechaInicio: unknown;
  fechaFin: unknown;
  confianzaAnterior: string;
  confianzaPosterior: string;
};
type AppealRow = {
  id: string;
  incumplimientoId: string;
  sancionId: string | null;
  usuarioId: string;
  motivo: string;
  fecha: unknown;
  estado: `${AppealStatus}`;
  resolucion: string | null;
  fechaResolucion: unknown;
  resueltaPorCuentaId: string | null;
};

/** Auditoría histórica: nunca interpreta texto no JSON ni fabrica datos ausentes. */
function payload(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Las huellas anteriores guardaban UUID con la capitalización recibida. Solo se
 * normalizan huellas completas y reconocibles; nunca se infiere un campo ausente. */
function canonicalFingerprint(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const fields: unknown = JSON.parse(value);
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return null;
    const p = fields as Record<string, unknown>;
    if (Object.keys(p).sort().join(',') !==
      'endsAt,incidentId,occurredAt,reason,ruleId,ruleVersionId,startsAt' ||
      JSON.stringify(p) !== value ||
      typeof p.ruleId !== 'string' || typeof p.reason !== 'string' ||
      !['incidentId', 'ruleVersionId', 'occurredAt', 'startsAt'].every(k => p[k] === null || typeof p[k] === 'string') ||
      !(p.endsAt === null || p.endsAt === 'UNSPECIFIED' || typeof p.endsAt === 'string')) return null;
    return JSON.stringify({ ...p,
      incidentId: typeof p.incidentId === 'string' ? p.incidentId.toLowerCase() : null,
    });
  } catch { return null; }
}

export class RestrictionPolicyConflict extends ConflictException {
  readonly diagnostic = 'CURRENT_RESTRICTION_POLICY_INDETERMINATE';
}

@Injectable()
export class PrismaSanctionRepository implements SanctionRepository {
  constructor(private readonly prisma: PrismaService) {}
  private runtime() {
    return this.prisma.client.runtime();
  }
  private instant(date: Date) {
    return Temporal.Instant.from(date.toISOString());
  }
  private sanctions() {
    return this.prisma.sql.public.sanciones.select(
      'id',
      'usuarioId',
      'incumplimientoId',
      'reglaId',
      'versionReglaId',
      'estado',
      'fechaInicio',
      'fechaFin',
      'confianzaAnterior',
      'confianzaPosterior',
    );
  }
  private appeals() {
    return this.prisma.sql.public.apelaciones.select(
      'id',
      'incumplimientoId',
      'sancionId',
      'usuarioId',
      'motivo',
      'fecha',
      'estado',
      'resolucion',
      'fechaResolucion',
      'resueltaPorCuentaId',
    );
  }
  private auditRows(userId: string, runtime: Runtime) {
    return runtime.query(
      this.prisma.sql.public.auditorias_usuario
        .select(
          'id',
          'accion',
          'motivo',
          'datosAnteriores',
          'datosNuevos',
          'fecha',
        )
        .where((r, f) => f.eq(r.usuarioId, userId))
        .orderBy((r) => r.fecha, { direction: 'asc' })
        .orderBy((r) => r.id, { direction: 'asc' })
        .build(),
    );
  }
  private mapAppeal(row: AppealRow): Appeal {
    return {
      id: row.id,
      violationId: row.incumplimientoId,
      sanctionId: row.sancionId,
      userId: row.usuarioId,
      reason: row.motivo,
      submittedAt: instantToDate(row.fecha),
      status: row.estado as AppealStatus,
      resolution: row.resolucion,
      resolvedAt: nullableInstantToDate(row.fechaResolucion),
      resolvedByAccountId: row.resueltaPorCuentaId,
    };
  }
  private schedule(row: SanctionRow) {
    return {
      status: row.estado,
      startsAt: instantToDate(row.fechaInicio),
      endsAt: nullableInstantToDate(row.fechaFin),
    };
  }
  private async lockUser(userId: string, runtime: Runtime) {
    // Actualización neutra: bloqueo de fila compartido con crear/recoger reservas.
    const rows = await runtime.query(
      this.prisma.sql.public.usuarios
        .update({ id: userId })
        .where((r, f) => f.eq(r.id, userId))
        .returning('id', 'confianza')
        .build(),
    );
    if (!rows[0]) throw new NotFoundException('Usuario no encontrado.');
    return rows[0];
  }
  private async audit(
    runtime: Runtime,
    userId: string,
    action: string,
    reason: string,
    actor: AuditActor,
    before: unknown,
    after: Record<string, unknown>,
    at: Date,
  ) {
    await runtime.query(
      this.prisma.sql.public.auditorias_usuario
        .insert([
          {
            usuarioId: userId,
            accion: action,
            motivo: reason,
            datosAnteriores: JSON.stringify(before),
            datosNuevos: JSON.stringify({
              ...after,
              actorAccountId: actor.accountId,
              actorUserId: actor.userId,
            }),
            fecha: this.instant(at),
          },
        ])
        .returning('id')
        .build(),
    );
  }

  async listAppeals(query: AppealsQuery) {
    const counts = await this.runtime().query(
      this.prisma.sql.public.apelaciones
        .select((_r, f) => ({ total: f.count() }))
        .where((r, f) =>
          f.and(
            ...(query.userId ? [f.eq(r.usuarioId, query.userId)] : []),
            ...(query.sanctionId ? [f.eq(r.sancionId, query.sanctionId)] : []),
            ...(query.status ? [f.eq(r.estado, query.status)] : []),
          ),
        )
        .build(),
    );
    const rows = await this.runtime().query(
      this.appeals()
        .where((r, f) =>
          f.and(
            ...(query.userId ? [f.eq(r.usuarioId, query.userId)] : []),
            ...(query.sanctionId ? [f.eq(r.sancionId, query.sanctionId)] : []),
            ...(query.status ? [f.eq(r.estado, query.status)] : []),
          ),
        )
        .orderBy((r) => r.fecha, { direction: 'desc' })
        .orderBy((r) => r.id, { direction: 'asc' })
        .offset((query.page - 1) * query.limit)
        .limit(query.limit)
        .build(),
    );
    return {
      items: rows.map((r) => this.mapAppeal(r)),
      total: Number(counts[0]?.total ?? 0),
      page: query.page,
      limit: query.limit,
    };
  }

  async findDetail(id: string): Promise<SanctionDetail | null> {
    const read = async (snapshot: KnownSchemaCapabilities) => {
      requireLoanColumns(snapshot, 'ajustes_incumplimiento', [
        'id', 'incumplimientoId', 'versionReglaId', 'severidad', 'efecto',
        'nominalObjetivo', 'incrementoNominal', 'descuentoEfectivo', 'saldoAnterior',
        'saldoPosterior', 'duracionTotalDias', 'fechaEfectiva', 'createdAt',
      ], 'sanctions.readDetail');
      return this.detail(id, this.runtime());
    };
    return this.prisma.schemaCapabilities.read('loanEpisodes', 'sanctions.readDetail', read, read);
  }
  private async detail(
    id: string,
    runtime: Runtime,
  ): Promise<SanctionDetail | null> {
    const row = (
      await runtime.query(
        this.sanctions()
          .where((r, f) => f.eq(r.id, id))
          .limit(1)
          .build(),
      )
    )[0];
    if (!row) return null;
    const schedule = this.schedule(row);
    const versions = row.versionReglaId
      ? await runtime.query(
          this.prisma.sql.public.versiones_regla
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
              'estado',
            )
            .where((r, f) => f.eq(r.id, row.versionReglaId!))
            .limit(1)
            .build(),
        )
      : [];
    const version = versions[0];
    const rule: RuleVersion | null = version
      ? {
          id: version.id,
          ruleId: version.reglaId,
          number: version.numero,
          title: version.titulo,
          description: version.descripcion,
          penaltyPercentage: Number(version.penalizacionPorcentual),
          consequence: version.consecuencia,
          suspensionType: version.tipoSuspension as SuspensionType | null,
          suspensionDays: version.diasSuspension,
          status: version.estado as RuleStatus,
        }
      : null;
    const violations = row.incumplimientoId
      ? await runtime.query(
          this.prisma.sql.public.incumplimientos
            .select(
              'id',
              'usuarioId',
              'reglaId',
              'versionReglaId',
              'fecha',
              'penalizacionAplicada',
            )
            .where((r, f) => f.eq(r.id, row.incumplimientoId!))
            .limit(1)
            .build(),
        )
      : [];
    const violation = violations[0];
    const appeals = await runtime.query(
      this.appeals()
        .where((r, f) => f.eq(r.sancionId, id))
        .orderBy((r) => r.fecha, { direction: 'asc' })
        .build(),
    );
    const audit = (await this.auditRows(row.usuarioId, runtime)).filter((a) => {
      const p = payload(a.datosNuevos);
      return (
        p.sanctionId === id ||
        p.sancionId === id ||
        (row.incumplimientoId !== null &&
          p.incumplimientoId === row.incumplimientoId)
      );
    });
    const registered = audit.find((a) => a.accion === 'SUSPENSION_REGISTRADA');
    const adjustments = row.incumplimientoId
      ? await runtime.query(this.prisma.sql.public.ajustes_incumplimiento
          .select('id', 'versionReglaId', 'severidad', 'efecto', 'nominalObjetivo',
            'incrementoNominal', 'descuentoEfectivo', 'saldoAnterior', 'saldoPosterior',
            'duracionTotalDias', 'fechaEfectiva', 'createdAt')
          .where((r, f) => f.eq(r.incumplimientoId, row.incumplimientoId!))
          .orderBy(r => r.fechaEfectiva, { direction: 'asc' })
          .orderBy(r => r.createdAt, { direction: 'asc' })
          .orderBy(r => r.id, { direction: 'asc' }).build())
      : [];
    const latest = adjustments.at(-1);
    const currentVersion = latest ? (await runtime.query(
      this.prisma.sql.public.versiones_regla
        .select('id', 'reglaId', 'numero', 'titulo', 'descripcion', 'penalizacionPorcentual',
          'consecuencia', 'tipoSuspension', 'diasSuspension', 'estado')
        .where((r, f) => f.eq(r.id, latest.versionReglaId)).limit(1).build(),
    ))[0] : null;
    if (latest && !currentVersion) throw new ConflictException('Versión histórica del ajuste no encontrada.');
    return {
      id,
      userId: row.usuarioId,
      violationId: row.incumplimientoId,
      ruleId: row.reglaId,
      ruleVersionId: row.versionReglaId,
      ...schedule,
      status: effectiveSanctionStatus(schedule, new Date()),
      previousTrust: Number(row.confianzaAnterior),
      resultingTrust: Number(row.confianzaPosterior),
      reason: registered?.motivo ?? null,
      rule,
      // No sumar de nuevo el descuento inicial: ya es el primer ajuste.
      current: latest && currentVersion ? {
        severity: latest.severidad,
        rule: {
          id: currentVersion.id, ruleId: currentVersion.reglaId,
          number: currentVersion.numero, title: currentVersion.titulo,
          description: currentVersion.descripcion,
          penaltyPercentage: Number(currentVersion.penalizacionPorcentual),
          consequence: currentVersion.consecuencia,
          suspensionType: currentVersion.tipoSuspension as SuspensionType | null,
          suspensionDays: currentVersion.diasSuspension,
          status: currentVersion.estado as RuleStatus,
        },
        nominalPenaltyTotal: latest.nominalObjetivo === null ? null : Number(latest.nominalObjetivo),
        effectivePenaltyTotal: Math.round(adjustments.reduce((sum, a) => sum + Math.round(Number(a.descuentoEfectivo) * 100), 0)) / 100,
        suspensionDays: latest.duracionTotalDias,
        adjustments: adjustments.map(a => ({
          id: a.id, ruleVersionId: a.versionReglaId, severity: a.severidad,
          effect: a.efecto as 'DISCOUNT' | 'SET_ZERO',
          nominalTarget: a.nominalObjetivo === null ? null : Number(a.nominalObjetivo),
          nominalIncrement: a.incrementoNominal === null ? null : Number(a.incrementoNominal),
          effectiveDiscount: Number(a.descuentoEfectivo), previousTrust: Number(a.saldoAnterior),
          resultingTrust: Number(a.saldoPosterior), suspensionDays: a.duracionTotalDias,
          effectiveAt: instantToDate(a.fechaEfectiva), recordedAt: instantToDate(a.createdAt),
        })),
      } : null,
      violation: violation
        ? {
            id: violation.id,
            userId: violation.usuarioId,
            ruleId: violation.reglaId,
            ruleVersionId: violation.versionReglaId,
            occurredAt: instantToDate(violation.fecha),
            appliedPenalty: Number(violation.penalizacionAplicada),
          }
        : null,
      appeals: appeals.map((a) => this.mapAppeal(a)),
      history: audit.map((a) => {
        const p = payload(a.datosNuevos);
        return {
          action: a.accion,
          occurredAt: instantToDate(a.fecha),
          actorAccountId:
            typeof p.actorAccountId === 'string' ? p.actorAccountId : null,
          reason: a.motivo,
        };
      }),
    };
  }

  async suspend(data: SuspendUserData): Promise<SanctionDetail> {
    return scopedLoanTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'sanctions.suspend', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      await lockPublishedLoanPolicy(this.prisma, tx);
      const user = await this.lockUser(data.userId, tx);
      await lockCirculationScope(this.prisma, tx, data.userId);
      const requestId = data.requestId.toLowerCase();
      const incidentId = data.incidentId?.toLowerCase() ?? null;
      const fingerprint = JSON.stringify({
        ruleId: data.ruleId,
        reason: data.reason,
        occurredAt: data.occurredAt?.toISOString() ?? null,
        incidentId,
        ruleVersionId: data.ruleVersionId ?? null,
        startsAt: data.startsAt?.toISOString() ?? null,
        endsAt:
          data.endsAt === undefined
            ? 'UNSPECIFIED'
            : (data.endsAt?.toISOString() ?? null),
      });
      const retry = (await this.auditRows(data.userId, tx)).find(
        (a) =>
          a.accion === 'SUSPENSION_REGISTRADA' &&
          typeof payload(a.datosNuevos).requestId === 'string' &&
          (payload(a.datosNuevos).requestId as string).toLowerCase() === requestId,
      );
      if (retry) {
        const p = payload(retry.datosNuevos);
        if (
          canonicalFingerprint(p.fingerprint) !== fingerprint ||
          p.actorAccountId !== data.actor.accountId
        )
          throw new ConflictException(
            'La clave de reintento ya se utilizó con otra solicitud.',
          );
        const existing =
          typeof p.sanctionId === 'string'
            ? await this.detail(p.sanctionId, tx)
            : null;
        if (!existing)
          throw new ConflictException(
            'El antecedente de reintento no tiene una sanción consultable.',
          );
        return existing;
      }
      if (incidentId) {
        // La fila del titular bloqueada serializa otras claves y otras clasificaciones.
        const sameIncident = (await tx.query(this.prisma.sql.public.auditorias_usuario
          .select('datosNuevos').where((r, f) => f.eq(r.usuarioId, data.userId))
          .where((r, f) => f.eq(r.accion, 'SUSPENSION_REGISTRADA')).build()))
          .some(a => typeof payload(a.datosNuevos).incidentId === 'string' &&
            (payload(a.datosNuevos).incidentId as string).toLowerCase() === incidentId);
        if (sameIncident) throw new ConflictException('El incidente ya tiene una sanción registrada para este titular.');
      }
      const rules = await tx.query(
        this.prisma.sql.public.reglas_uso
          .select('id', 'versionVigenteId')
          .where((r, f) => f.eq(r.id, data.ruleId))
          .limit(1)
          .build(),
      );
      const rule = rules[0];
      if (!rule?.versionVigenteId)
        throw new NotFoundException('Regla activa no encontrada.');
      const versions = await tx.query(
        this.prisma.sql.public.versiones_regla
          .select(
            'id', 'descripcion', 'penalizacionPorcentual', 'tipoSuspension', 'diasSuspension',
          )
          .where((r, f) => f.eq(r.id, rule.versionVigenteId!))
          .where((r, f) => f.eq(r.estado, 'ACTIVA'))
          .limit(1)
          .build(),
      );
      const version = versions[0];
      if (!version)
        throw new NotFoundException('Versión activa no encontrada.');
      const policy = readOfficialPolicyEffect(version.descripcion);
      if (policy && policy.kind !== 'DIRECT')
        throw new ConflictException(
          'Esta política no admite suspensión manual sin su contexto específico.',
        );
      if (policy?.kind === 'DIRECT') {
        const publication = await new PrismaTermsRepository(this.prisma).forTransaction(tx).readPublicVersion();
        if (!data.occurredAt || !Number.isFinite(data.occurredAt.getTime()) ||
          data.occurredAt.getTime() > Date.now() || !data.incidentId || !data.ruleVersionId || !data.reason.trim())
          throw new BadRequestException('La sanción oficial requiere fecha del hecho no futura, versión seleccionada, incidente y fundamento.');
        // El modelo no garantiza una secuencia de publicaciones histórica completa:
        // solo puede probarse la pertenencia desde la publicación actual.
        if (!publication || publication.policiesStatus !== 'COMPLETE' || !publication.publishedAt ||
          Date.parse(publication.publishedAt) > data.occurredAt.getTime() ||
          data.ruleVersionId !== version.id ||
          !publication.policies.some((p) => p.id === version.id && p.ruleId === data.ruleId && p.kind === 'DIRECT'))
          throw new ConflictException('El hecho o la versión seleccionada no están acreditados por la publicación vigente; no se aplican versiones retrospectivamente.');
      }
      const penalty = Number(version.penalizacionPorcentual);
      if (!Number.isFinite(penalty) || (policy?.trustEffect === 'SET_ZERO' ? penalty !== 0 : penalty <= 0 || penalty > 100))
        throw new ConflictException(
          'La versión no configura una penalización manual válida.',
        );
      if (
        version.tipoSuspension !== SuspensionType.TEMPORARY &&
        version.tipoSuspension !== SuspensionType.INDEFINITE
      )
        throw new ConflictException('La versión no configura una suspensión.');
      const now = new Date();
      const pending = await tx.query(
        this.sanctions()
          .where((r, f) => f.eq(r.usuarioId, data.userId))
          .build(),
      );
      let schedule;
      try {
        schedule = scheduleSanction(
          version.tipoSuspension as SuspensionType,
          version.diasSuspension,
          now,
          pending
            .filter((r) => {
              const s = this.schedule(r);
              return (
                ['ACTIVA', 'PROGRAMADA'].includes(
                  effectiveSanctionStatus(s, now),
                ) && s.endsAt !== null
              );
            })
            .map((r) => instantToDate(r.fechaFin)),
        );
      } catch (error) {
        if (error instanceof RangeError)
          throw new ConflictException(error.message);
        throw error;
      }
      if (schedule.startsAt > now) schedule.status = 'PROGRAMADA';
      if (
        data.startsAt !== undefined &&
        data.startsAt.getTime() !== schedule.startsAt.getTime()
      )
        throw new BadRequestException(
          'El inicio esperado no coincide con el calendario automático de la política.',
        );
      if (
        data.endsAt !== undefined &&
        (data.endsAt?.getTime() ?? null) !==
          (schedule.endsAt?.getTime() ?? null)
      )
        throw new BadRequestException(
          'El fin solicitado no coincide con la duración de la política versionada.',
        );
      const previousTrust = Number(user.confianza);
      if (policy?.trustEffect === 'SET_ZERO' && (version.tipoSuspension !== SuspensionType.INDEFINITE || version.diasSuspension !== null))
        throw new ConflictException('La política a cero requiere bloqueo indefinido.');
      const { appliedPenalty, resultingTrust } = calculateTrustPenalty(
        previousTrust,
        policy?.trustEffect === 'SET_ZERO' ? previousTrust : penalty,
      );
      const violation = (
        await tx.query(
          this.prisma.sql.public.incumplimientos
            .insert([
              {
                usuarioId: data.userId,
                reglaId: data.ruleId,
                versionReglaId: version.id,
                fecha: this.instant(policy?.kind === 'DIRECT' ? data.occurredAt! : now),
                penalizacionAplicada: appliedPenalty.toFixed(2),
              },
            ])
            .returning('id')
            .build(),
        )
      )[0]!;
      const sanction = (
        await tx.query(
          this.prisma.sql.public.sanciones
            .insert([
              {
                usuarioId: data.userId,
                incumplimientoId: violation.id,
                reglaId: data.ruleId,
                versionReglaId: version.id,
                estado: schedule.status,
                fechaInicio: this.instant(schedule.startsAt),
                fechaFin: schedule.endsAt
                  ? this.instant(schedule.endsAt)
                  : null,
                confianzaAnterior: previousTrust.toFixed(2),
                confianzaPosterior: resultingTrust.toFixed(2),
                updatedAt: this.instant(now),
              },
            ])
            .returning('id')
            .build(),
        )
      )[0]!;
      await tx.query(
        this.prisma.sql.public.usuarios
          .update({ confianza: resultingTrust.toFixed(2) })
          .where((r, f) => f.eq(r.id, data.userId))
          .build(),
      );
      const cancelled = await this.cancelReservations(
        tx,
        data.userId,
        data.reason,
        now,
      );
      await this.audit(
        tx,
        data.userId,
        'SUSPENSION_REGISTRADA',
        data.reason,
        data.actor,
        { confianza: previousTrust },
        {
          sanctionId: sanction.id,
          incumplimientoId: violation.id,
          requestId,
          fingerprint,
          ruleId: data.ruleId,
          ruleVersionId: version.id,
          incidentId: policy?.kind === 'DIRECT' ? incidentId : null,
          occurredAt: policy?.kind === 'DIRECT' ? data.occurredAt!.toISOString() : null,
          schedule,
          confianza: resultingTrust,
          cancelledReservationIds: cancelled,
        },
        now,
      );
      this.prisma.recordDeadline?.(tx, 'user', data.userId);
      return (await this.detail(sanction.id, tx))!;
    });
  }

  /** Compartido por TODO origen. El llamador debe haber bloqueado al usuario. */
  async cancelReservations(
    tx: Runtime,
    userId: string,
    reason: string,
    now: Date,
    reservationId?: string,
    forceEligibleAt?: Date,
  ) {
    await assertLoanSchema(this.prisma, ['copyPhysicalState'], 'reservations.releaseForSanction', tx);
    const suspended = await hasEffectiveUserRestriction(
      this.prisma,
      tx,
      userId,
      now,
    );
    let query = this.prisma.sql.public.reservas
        .select('id', 'ejemplarId', 'fechaRecogida', 'fechaLimiteRecogida')
        .where((r, f) => f.eq(r.usuarioId, userId))
        .where((r, f) => f.eq(r.estado, 'CONFIRMADA'));
    if (reservationId) query = query.where((r, f) => f.eq(r.id, reservationId));
    const candidates = await tx.query(query.build());
    assertCirculationScope(tx, userId, candidates.map(r => r.ejemplarId));
    const reservations = [];
    const categoryCache = new Map<string, boolean | null>();
    // La guardia de publicación la adquiere el dueño de la UoW antes de filas/FK.
    for (const candidate of candidates
      .filter((r) => r.fechaRecogida === null)
      .sort((a, b) => a.id.localeCompare(b.id))) {
      if (forceEligibleAt) {
        if (!candidate.fechaLimiteRecogida ||
          instantToDate(candidate.fechaLimiteRecogida) < forceEligibleAt) continue;
        reservations.push(candidate);
        continue;
      }
      if (!suspended) {
        const allowed = await copyTrustAllowed(this.prisma, tx, userId, candidate.ejemplarId, categoryCache);
        if (allowed === null && reservationId)
          throw new RestrictionPolicyConflict('No es posible comprobar la política vigente de la reserva.');
        if (allowed !== false) continue;
      }
      reservations.push(candidate);
    }
    for (const reservation of reservations) {
      await tx.query(
        this.prisma.sql.public.reservas
          .update({
            estado: 'CANCELADA',
            fechaCancelacion: this.instant(now),
            motivoCancelacion: `Sanción/incumplimiento: ${reason}`,
          })
          .where((r, f) => f.eq(r.id, reservation.id))
          .where((r, f) => f.eq(r.estado, 'CONFIRMADA'))
          .build(),
      );
    }
    for (const copyId of [
      ...new Set(reservations.map((r) => r.ejemplarId)),
    ].sort())
      await releaseReservedCopy(this.prisma, tx, copyId);
    for (const reservation of reservations)
      this.prisma.recordDeadline?.(tx, 'reservation', reservation.id);
    if (reservations.length)
      await tx.query(
        this.prisma.sql.public.auditorias_usuario
          .insert([
            {
              usuarioId: userId,
              accion: 'RESERVAS_CANCELADAS_POR_SANCION',
              motivo: reason,
              datosNuevos: JSON.stringify({
                reservationIds: reservations.map((r) => r.id),
                noShow: false,
              }),
              fecha: this.instant(now),
            },
          ])
          .returning('id')
          .build(),
      );
    return reservations.map((r) => r.id);
  }

  async lift(
    id: string,
    resolution: string,
    actor: AuditActor,
  ): Promise<SanctionDetail> {
    return loanSchemaTransaction(this.prisma, SANCTION_OPERATION_SCHEMA, 'sanctions.lift', async (tx) => {
      await lockLoanAdministration(this.prisma, tx, 'shared');
      const initial = (
        await tx.query(
          this.sanctions()
            .where((r, f) => f.eq(r.id, id))
            .limit(1)
            .build(),
        )
      )[0];
      if (!initial) throw new NotFoundException('Sanción no encontrada.');
      await this.lockUser(initial.usuarioId, tx);
      const row = (
        await tx.query(
          this.sanctions()
            .where((r, f) => f.eq(r.id, id))
            .limit(1)
            .build(),
        )
      )[0]!;
      const history = await this.auditRows(row.usuarioId, tx);
      const retry = history.find(
        (a) =>
          a.accion === 'SUSPENSION_LEVANTADA' &&
          payload(a.datosNuevos).sanctionId === id,
      );
      if (retry) {
        if (row.estado === 'ABSUELTA')
          throw new ConflictException(
            'La sanción fue absuelta después del levantamiento.',
          );
        if (retry.motivo !== resolution)
          throw new ConflictException(
            'La sanción ya se levantó con otra resolución.',
          );
        return (await this.detail(id, tx))!;
      }
      const now = new Date(),
        before = this.schedule(row);
      if (
        !['ACTIVA', 'PROGRAMADA'].includes(effectiveSanctionStatus(before, now))
      )
        throw new ConflictException(
          'Solo puede levantar sanciones activas o programadas.',
        );
      const startsAt = before.startsAt > now ? now : before.startsAt;
      const updated = await tx.query(
        this.prisma.sql.public.sanciones
          .update({
            estado: 'FINALIZADA',
            fechaInicio: this.instant(startsAt),
            fechaFin: this.instant(now),
          })
          .where((r, f) => f.eq(r.id, id))
          .where((r, f) => f.eq(r.estado, row.estado))
          .returning('id')
          .build(),
      );
      if (!updated[0])
        throw new ConflictException(
          'La sanción cambió durante el levantamiento.',
        );
      await this.audit(
        tx,
        row.usuarioId,
        'SUSPENSION_LEVANTADA',
        resolution,
        actor,
        { sanctionId: id, ...before },
        {
          sanctionId: id,
          status: 'FINALIZADA',
          startsAt,
          endsAt: now,
          trustRestored: false,
        },
        now,
      );
      await this.rechain(tx, row.usuarioId, id, now, actor, resolution);
      this.prisma.recordDeadline?.(tx, 'user', row.usuarioId);
      return (await this.detail(id, tx))!;
    });
  }

  private async rechain(
    tx: Runtime,
    userId: string,
    liftedId: string,
    now: Date,
    actor: AuditActor,
    reason: string,
  ) {
    const rows = await tx.query(
      this.sanctions()
        .where((r, f) => f.eq(r.usuarioId, userId))
        .orderBy((r) => r.fechaInicio, { direction: 'asc' })
        .orderBy((r) => r.id, { direction: 'asc' })
        .build(),
    );
    let cursor = now.getTime();
    for (const row of rows) {
      const s = this.schedule(row);
      if (effectiveSanctionStatus(s, now) === 'ACTIVA' && s.endsAt)
        cursor = Math.max(cursor, s.endsAt.getTime());
    }
    for (const row of rows) {
      const s = this.schedule(row);
      if (effectiveSanctionStatus(s, now) !== 'PROGRAMADA' || s.endsAt === null)
        continue;
      const duration = s.endsAt.getTime() - s.startsAt.getTime();
      if (duration <= 0)
        throw new ConflictException('Calendario programado inconsistente.');
      const startsAt = new Date(cursor),
        endsAt = new Date(cursor + duration);
      if (!Number.isFinite(endsAt.getTime()))
        throw new ConflictException('El calendario excede el rango permitido.');
      const status = cursor > now.getTime() ? 'PROGRAMADA' : 'ACTIVA';
      await tx.query(
        this.prisma.sql.public.sanciones
          .update({
            estado: status,
            fechaInicio: this.instant(startsAt),
            fechaFin: this.instant(endsAt),
          })
          .where((r, f) => f.eq(r.id, row.id))
          .build(),
      );
      await this.audit(
        tx,
        userId,
        'SUSPENSION_REPROGRAMADA',
        reason,
        actor,
        { sanctionId: row.id, ...s },
        {
          sanctionId: row.id,
          liftedSanctionId: liftedId,
          status,
          startsAt,
          endsAt,
        },
        now,
      );
      cursor = endsAt.getTime();
    }
  }
}
