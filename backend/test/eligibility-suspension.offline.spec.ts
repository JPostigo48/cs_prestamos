import { afterEach, describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill/full';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { inMemoryPrisma } from './helpers/in-memory-prisma.js';
import { PrismaUserRepository } from '../src/modules/users/infrastructure/persistence/prisma/prisma-user.repository.js';
import { projectEligibilitySuspension } from '../src/modules/users/domain/eligibility-suspension.js';
import type { Sanction } from '../src/modules/users/domain/entities/user.js';
import { SuspensionType } from '../src/modules/rules/domain/entities/usage-rule.js';

const at = new Date('2026-01-01T00:00:00.000Z');
const date = (hours: number) => new Date(at.getTime() + hours * 3600000);
const id = (n: number) =>
  `123e4567-e89b-42d3-a456-${String(n).padStart(12, '0')}`;
const userId = id(1);
const temporary = id(2);
const indefinite = id(3);
const legacy = id(4);
function sanction(
  n: number,
  start: number,
  end: number | null,
  version: string | null = temporary,
  status: Sanction['status'] = 'ACTIVA',
): Sanction {
  return {
    id: id(n),
    userId,
    violationId: null,
    ruleId: null,
    ruleVersionId: version,
    status,
    startsAt: date(start),
    endsAt: end === null ? null : date(end),
    previousTrust: 75,
    resultingTrust: 65,
  };
}
const versions = new Map([
  [temporary, SuspensionType.TEMPORARY],
  [indefinite, SuspensionType.INDEFINITE],
]);
const project = (...rows: Sanction[]) =>
  projectEligibilitySuspension(rows, versions, at);

describe('proyección de suspensión efectiva [inicio, fin) sin BD', () => {
  it('ausencia y filas no relevantes, incluso al límite exacto', () => {
    expect(project().type).toBe('NINGUNA');
    expect(
      project(
        sanction(10, -2, 0),
        sanction(11, -2, 5, temporary, 'ABSUELTA'),
        sanction(12, -2, 5, temporary, 'FINALIZADA'),
        sanction(13, 1, 5),
      ).sanctions,
    ).toEqual([]);
  });
  it('temporal aislada y programada concatenada: fin continuo, no primer fin', () => {
    expect(project(sanction(10, -1, 2))).toMatchObject({
      type: 'TEMPORAL',
      endsAt: date(2),
      sanctions: [{ id: id(10), status: 'ACTIVA', suspensionType: 'TEMPORAL' }],
    });
    expect(
      project(
        sanction(12, 2, 5, temporary, 'PROGRAMADA'),
        sanction(10, -1, 2),
        sanction(11, 1, 3),
      ),
    ).toMatchObject({
      type: 'TEMPORAL',
      endsAt: date(5),
      sanctions: [
        { id: id(10), status: 'ACTIVA' },
        { id: id(11), status: 'PROGRAMADA' },
        { id: id(12), status: 'PROGRAMADA' },
      ],
    });
  });
  it('brecha real excluye lo posterior; programada sin activa no restringe', () => {
    expect(
      project(sanction(10, -1, 2), sanction(11, 3, 5, temporary, 'PROGRAMADA')),
    ).toMatchObject({
      type: 'TEMPORAL',
      endsAt: date(2),
      sanctions: [{ id: id(10) }],
    });
    expect(project(sanction(11, 3, 5, temporary, 'PROGRAMADA')).type).toBe(
      'NINGUNA',
    );
  });
  it('indefinida vigente con temporales no promete fin; indefinida programada contigua tampoco', () => {
    expect(
      project(sanction(10, -2, null, indefinite), sanction(11, -1, 3)),
    ).toMatchObject({
      type: 'INDEFINIDA',
      endsAt: null,
      sanctions: [
        { id: id(10), suspensionType: 'INDEFINIDA' },
        { id: id(11), suspensionType: 'TEMPORAL' },
      ],
    });
    expect(
      project(
        sanction(10, -1, 2),
        sanction(11, 2, null, indefinite, 'PROGRAMADA'),
      ),
    ).toMatchObject({
      type: 'INDEFINIDA',
      endsAt: null,
      sanctions: [{ id: id(10) }, { id: id(11), status: 'PROGRAMADA' }],
    });
  });
  it('legado sin versión, tipo incompatible, intervalo inconsistente: no afirma clase ni fin', () => {
    for (const unknown of [
      sanction(10, -1, 2, legacy),
      sanction(10, -1, null, temporary),
      sanction(10, -1, 2, indefinite),
    ]) {
      const result = project(
        unknown,
        sanction(11, 2, 5, temporary, 'PROGRAMADA'),
      );
      expect(result).toMatchObject({
        type: 'NO_CONFIRMADA',
        endsAt: null,
        sanctions: unknown.endsAt
          ? [{ id: id(10), suspensionType: null }, { id: id(11) }]
          : [{ id: id(10), suspensionType: null }],
      });
    }
  });
  it('devuelta/aplicable: sólo el estado efectivo determina si una fila bloquea', () => {
    expect(project(sanction(10, -2, 1, temporary, 'PROGRAMADA')).type).toBe(
      'TEMPORAL',
    );
    expect(project(sanction(10, -2, 1, temporary, 'ABSUELTA')).type).toBe(
      'NINGUNA',
    );
    expect(project(sanction(10, -2, 1, temporary, 'FINALIZADA')).type).toBe(
      'NINGUNA',
    );
    expect(
      project(
        sanction(10, -1, 1),
        sanction(11, 1, null, indefinite, 'ABSUELTA'),
      ),
    ).toMatchObject({ type: 'TEMPORAL', endsAt: date(1) });
  });
});

describe('lectura real de elegibilidad con repositorio offline', () => {
  afterEach(() => vi.useRealTimers());
  it('conserva motivos coexistentes y activeSanctions; recupera tipo histórico por lote, no el vigente', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(at);
    const rows = [
      sanction(10, -1, 2),
      sanction(11, 2, 5, temporary, 'PROGRAMADA'),
      sanction(12, -5, -1, temporary, 'ACTIVA'),
      sanction(13, -2, 8, temporary, 'ABSUELTA'),
    ];
    const db = inMemoryPrisma({
      usuarios: [
        {
          id: userId,
          nombre: 'Titular',
          tipoUsuario: 'ESTUDIANTE',
          identificadorInstitucional: null,
          telefono: null,
          vinculacionVigente: false,
          confianza: '10.00',
        },
      ],
      sanciones: rows.map((s) => ({
        id: s.id,
        usuarioId: s.userId,
        incumplimientoId: s.violationId,
        reglaId: s.ruleId,
        versionReglaId: s.ruleVersionId,
        estado: s.status,
        fechaInicio: s.startsAt,
        fechaFin: s.endsAt,
        confianzaAnterior: '75.00',
        confianzaPosterior: '65.00',
      })),
      versiones_regla: [
        { id: temporary, tipoSuspension: 'TEMPORAL' },
        { id: indefinite, tipoSuspension: 'INDEFINIDA' },
      ],
    });
    for (const row of db.rows('sanciones')) {
      row.fechaInicio = Temporal.Instant.from(row.fechaInicio.toISOString());
      if (row.fechaFin)
        row.fechaFin = Temporal.Instant.from(row.fechaFin.toISOString());
    }
    const eligibility = await new PrismaUserRepository(
      db as unknown as PrismaService,
    ).getLoanEligibility(userId);
    expect(eligibility).toMatchObject({
      userId,
      enabled: false,
      eligible: false,
      reasons: [
        'VINCULACION_NO_VIGENTE',
        'SANCION_ACTIVA',
        'CONFIANZA_INSUFICIENTE',
      ],
      trustLevel: 'CRITICO',
      suspension: {
        type: 'TEMPORAL',
        endsAt: date(5),
        sanctions: [{ id: id(10) }, { id: id(11) }],
      },
    });
    expect(eligibility.activeSanctions?.map((s) => s.id)).toEqual([id(10)]);
    expect(db.rows('sanciones')).toHaveLength(4);
    expect(db.calls.map((call) => call.table)).toEqual([
      'usuarios', 'auditorias_usuario', 'sanciones', 'versiones_regla',
    ]);
    db.rows('usuarios')[0]!.vinculacionVigente = true;
    db.rows('usuarios')[0]!.confianza = '75.00';
    db.rows('sanciones')[0]!.estado = 'ABSUELTA';
    const withoutSanction = await new PrismaUserRepository(
      db as unknown as PrismaService,
    ).getLoanEligibility(userId);
    expect(withoutSanction).toMatchObject({
      enabled: true,
      eligible: true,
      reasons: [],
      activeSanctions: [],
      suspension: { type: 'NINGUNA', endsAt: null, sanctions: [] },
    });
    expect(db.calls.map((call) => call.table).slice(4)).toEqual([
      'usuarios', 'auditorias_usuario', 'sanciones',
    ]);
  });
});
