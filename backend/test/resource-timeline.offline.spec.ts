import 'reflect-metadata';
import { DatabaseSync } from 'node:sqlite';
import { ForbiddenException, NotFoundException, ServiceUnavailableException, type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AccessRole } from '../src/modules/auth/domain/entities/access-account.js';
import { AuthGuard } from '../src/modules/auth/presentation/guards/auth.guard.js';
import { RolesGuard } from '../src/modules/auth/presentation/guards/roles.guard.js';
import { TimelineType, timelineConditions, timelineCopyStates, type TimelineQuery } from '../src/modules/loans/domain/repositories/resource-timeline.js';
import { PrismaResourceTimeline, resourceTimelineStatement } from '../src/modules/loans/infrastructure/persistence/prisma/prisma-resource-timeline.js';
import { ResourceTimelineController } from '../src/modules/loans/presentation/controllers/resource-timeline.controller.js';
import { ResourceTimelineQueryDto } from '../src/modules/loans/presentation/dto/resource-timeline.dto.js';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { SCHEMA_COLUMNS } from '../src/shared/infrastructure/prisma/schema-capability-bundles.js';
import contract from '../prisma/contract.json' with { type: 'json' };

const resource = 'c0000000-0000-4000-8000-000000000001';
const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (day: number) => `2026-01-${String(day).padStart(2, '0')}T16:00:00.000Z`;

function capture() {
  const query = vi.fn();
  const prisma = { client: {
    raw: { sql: (parts: TemplateStringsArray, ...values: unknown[]) => ({
      returnsRow: () => ({ build: () => ({
        text: parts.reduce((sql, part, i) => i ? `${sql}$${i}${part}` : part, ''),
        values: values.map(v => v && typeof v === 'object' && 'value' in v ? v.value : v),
      }) }),
    }) },
    runtime: () => ({ query }),
  } } as unknown as PrismaService;
  const statement = (q: TimelineQuery) => resourceTimelineStatement(prisma.client, resource, q) as unknown as { text: string; values: unknown[] };
  return { query, statement, repo: new PrismaResourceTimeline(prisma) };
}

// Ejecuta las CTE relacionales de producción sobre fixtures en memoria, no el
// SQL PostgreSQL/JSONB. Se adapta la sintaxis JSON del inventario y se inyectan
// proyecciones de cierres. No se copia la lógica de hechos o paginación.
function fixtureFacts() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE ejemplares(id, recursoId, codigoInventario);
    CREATE TABLE reservas(id, ejemplarId, usuarioId, createdAt, fechaRecogida, fechaCancelacion, estado);
    CREATE TABLE prestamos(id, ejemplarId, usuarioId, reservaId);
    CREATE TABLE incumplimientos(id, prestamoId, fecha, origen);
    CREATE TABLE outcomes(loan_id, copy_id, return_id, closure_id, audit_id, at, reason, condition, inspection_condition, missing_parts);
    CREATE TABLE audits(id, fecha, accion, payload);
  `);
  const insert = (table: string, rows: (string | number | null)[][]) => {
    for (const row of rows) db.prepare(`INSERT INTO ${table} VALUES (${row.map(() => '?').join(',')})`).run(...row);
  };
  const a = id(2), b = id(3), external = id(4), h = id(5);
  insert('ejemplares', [[a, resource, 'LAB-A'], [b, resource, 'LAB-B'], [external, id(99), 'AJENO']]);
  insert('reservas', [
    [id(11), a, h, at(1), at(2), null, 'RECOGIDA'], [id(12), a, h, at(1), null, at(4), 'CANCELADA'],
    [id(13), b, h, at(1), null, at(5), 'VENCIDA'], [id(14), b, h, at(1), null, null, 'VENCIDA'],
    [id(15), a, h, at(1), null, null, 'CONFIRMADA'], [id(16), b, h, at(1), at(4), null, 'RECOGIDA'],
    [id(17), external, h, at(6), at(8), null, 'RECOGIDA'],
  ]);
  insert('prestamos', [[id(21), a, h, id(11)], [id(22), b, h, null], [id(23), b, h, null], [id(24), external, h, id(17)], [id(25), a, h, null]]);
  insert('outcomes', [
    [id(21), a, id(31), id(41), null, at(6), 'DEVOLUCION', 'DANADO', 'DANADO', 0],
    [id(22), b, null, id(42), null, at(8), 'ROBO', 'ROBADO', null, null],
    [id(23), b, id(33), null, id(43), at(7), 'DEVOLUCION', null, 'SANO', 1],
    [id(24), external, id(34), id(44), null, at(9), 'DEVOLUCION', 'DANADO', 'DANADO', 0],
    [id(25), a, id(35), null, null, at(6), null, null, null, null],
  ]);
  insert('incumplimientos', [[id(51), id(21), at(6), 'DANO'], [id(52), id(22), at(8), 'PERDIDA'], [id(53), id(25), at(6), 'PERDIDA'], [id(54), id(24), at(9), 'DANO'], [id(55), id(22), at(8), 'MORA']]);
  const edit = (copyId: string, before: object, after: object, verification?: object) => ({ copyId, before, after, verification });
  const inventoryAudit = (audit: number, day: number, ...copyTransitions: object[]) => [id(audit), at(day), 'INVENTARIO_ESTADO_EDITADO', JSON.stringify({ copyTransitions })];
  insert('audits', [
    inventoryAudit(61, 6, edit(a, { estado: 'PRESTADO' }, { estado: 'NO_DISPONIBLE' }),
      edit(a, { condicionFisica: 'DANADO' }, { condicionFisica: 'APTO' }), edit(b, { habilitado: true }, { habilitado: true })),
    inventoryAudit(62, 9, edit(a, { condicionFisica: 'DANADO' }, { condicionFisica: 'APTO' }, { fitForLoan: true, componentsComplete: true })),
    inventoryAudit(63, 9, edit(external, { estado: 'PRESTADO' }, { estado: 'DISPONIBLE' })),
  ]);
  const { statement } = capture();
  function read(q: TimelineQuery) {
    const { text } = statement(q);
    const scope = text.slice(0, text.indexOf('audit_candidates AS'));
    const transitions = text.slice(text.indexOf('transitions AS'), text.indexOf('outcomes AS'))
      .replace('CROSS JOIN LATERAL jsonb_array_elements(', 'CROSS JOIN json_each(')
      .replace('WITH ORDINALITY t(value, ordinality)', 't')
      .replace('t.ordinality', '(t.key + 1) AS ordinality')
      .replaceAll('jsonb_typeof(', 'json_type(').replaceAll("'[]'::jsonb", "'[]'")
      .replaceAll(/t\.value #>>? '\{([^}]+)\}'/g, (_, fields: string) => `json_extract(t.value, '$.${fields.replaceAll(',', '.')}')`)
      .replaceAll("'true'::jsonb", '1');
    const facts = text.slice(text.indexOf('episodes AS'), text.indexOf('details AS')).trim().replace(/,$/, '');
    const sql = `${scope}${transitions}
      outcomes AS (SELECT o.* FROM main.outcomes o JOIN loans l ON l.id = o.loan_id),
      ${facts}
      SELECT *, (SELECT count(*) FROM filtered) AS total FROM page ORDER BY at DESC, kind, origin, source_id, ordinal
    `.replaceAll(/::(?:uuid|bigint|text)\b|public\./g, '');
    return db.prepare(sql).all({ $1: resource, $2: q.copyId ?? null, $3: q.type ?? null, $4: q.limit, $5: (q.page - 1) * q.limit });
  }
  return { read, close: () => db.close(), a, b };
}

describe('timeline operativo del recurso', () => {
  it('autentica y autoriza solo al personal y valida los parámetros', async () => {
    const controller = ResourceTimelineController;
    expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toEqual([AuthGuard, RolesGuard]);
    const context = (role: AccessRole | undefined) => ({
      getHandler: () => controller.prototype.list, getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => ({ user: role && { role } }) }),
    }) as unknown as ExecutionContext;
    const guard = new RolesGuard(new Reflector());
    expect(() => guard.canActivate(context(AccessRole.USER))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(context(undefined))).toThrow(ForbiddenException);
    expect(guard.canActivate(context(AccessRole.OPERATOR))).toBe(true);
    expect(guard.canActivate(context(AccessRole.ADMINISTRATOR))).toBe(true);
    expect(await validate(plainToInstance(ResourceTimelineQueryDto, { page: '0', limit: '101', copyId: 'foreign', type: 'ACTIVO' }))).toHaveLength(4);
    expect(await validate(plainToInstance(ResourceTimelineQueryDto, { page: '2', limit: '20', copyId: id(2), type: 'INCIDENCIA' }))).toEqual([]);
  });

  it('separa confirmación y entrega, exige fechas de resultados y deduplica cierres sin absorber ajustes independientes', () => {
    const f = fixtureFacts();
    try {
      const all = f.read({ page: 1, limit: 100 });
      expect(all.filter(e => e.kind === 'RESERVA').map(e => e.source_id)).toEqual([11, 12, 13, 14, 15, 16].map(id));
      expect(all.filter(e => e.kind === 'ENTREGA')).toMatchObject([
        { reservation_id: id(16), loan_id: null, at: at(4) }, { reservation_id: id(11), loan_id: id(21), at: at(2) },
      ]);
      expect(all.filter(e => e.kind === 'VENCIMIENTO')).toMatchObject([{ reservation_id: id(13), at: at(5) }]);
      expect(all.filter(e => e.kind === 'CANCELACION')).toMatchObject([{ reservation_id: id(12), at: at(4) }]);
      expect(all.filter(e => e.kind === 'DEVOLUCION' && e.loan_id === id(21))).toMatchObject([{ return_id: id(31), closure_id: id(41), episode_id: id(51), incident: 'DANO' }]);
      expect(all.filter(e => e.kind === 'INCIDENCIA')).toMatchObject([{ incident: 'ROBO', episode_id: id(52) }, { incident: 'PERDIDA_O_ROBO', episode_id: id(53) }]);
      expect(all.filter(e => e.at === at(6) && e.kind === 'AJUSTE').map(e => e.ordinal)).toEqual([1, 2]);
      expect(all.filter(e => e.kind === 'REHABILITACION')).toHaveLength(1);
      expect(all[0]).toMatchObject({ kind: 'REHABILITACION', copy_id: f.a });
      expect(all.some(e => e.copy_id === id(4))).toBe(false);
    } finally { f.close(); }
  });

  it('filtra antes de paginar, mantiene daños/faltantes como devolución y respeta el desempate global', () => {
    const f = fixtureFacts();
    try {
      const events = f.read({ page: 1, limit: 20, type: TimelineType.INCIDENCIA });
      expect(events.map(e => [e.kind, e.incident, e.total])).toEqual([
        ['INCIDENCIA', 'ROBO', 4], ['DEVOLUCION', 'FALTANTE', 4], ['DEVOLUCION', 'DANO', 4], ['INCIDENCIA', 'PERDIDA_O_ROBO', 4],
      ]);
      const q = { copyId: f.a, type: TimelineType.INCIDENCIA, limit: 1 };
      expect(f.read({ ...q, page: 1 })).toMatchObject([{ kind: 'DEVOLUCION', incident: 'DANO', total: 2 }]);
      expect(f.read({ ...q, page: 2 })).toMatchObject([{ kind: 'INCIDENCIA', incident: 'PERDIDA_O_ROBO', total: 2 }]);
      expect(f.read({ ...q, page: 3 })).toEqual([]);
      expect(f.read({ copyId: f.b, page: 1, limit: 1 })[0]).toMatchObject({ copy_id: f.b, source_id: id(22) });
      const first = f.read({ page: 1, limit: 4 });
      const next = f.read({ page: 2, limit: 4 });
      expect([...first, ...next]).toEqual(f.read({ page: 1, limit: 8 }));
    } finally { f.close(); }
  });

  it('parametriza, pagina antes de proyectar y no arrastra campos sensibles', async () => {
    const { query, statement, repo } = capture();
    const options = { page: 3, limit: 20, type: TimelineType.INCIDENCIA, copyId: id(2) };
    const sql = statement(options);
    expect(sql.values).toEqual([resource, options.copyId, 'INCIDENCIA', 20, 40]);
    expect(sql.text).not.toContain(options.copyId);
    expect(sql.text).toMatch(/LIMIT \$4 OFFSET \$5[\s\S]*FROM page p JOIN copies/);
    expect(sql.text).toContain('count(*)::text FROM filtered');
    expect(sql.text).toContain('t.value #> \'{verification,fitForLoan}\'');
    expect(sql.text).not.toMatch(/identificadorInstitucional|password|token|telefono|evidencias_prestamo|actorAccountId/i);
    query.mockResolvedValueOnce([{ resourceExists: 'true', copyMatches: 'true', total: '31', items: '[]' }]);
    expect(await repo.list(resource, options)).toEqual({ items: [], total: 31, page: 3, limit: 20 });
    expect(query).toHaveBeenCalledTimes(1);
    query.mockResolvedValueOnce([{ resourceExists: 'true', copyMatches: 'false', total: '0', items: '[]' }]);
    await expect(repo.list(resource, options)).rejects.toThrow(NotFoundException);
    query.mockRejectedValueOnce({ cause: { code: '42883' } });
    await expect(repo.list(resource, options)).rejects.toThrow(ServiceUnavailableException);
  });

  it('tolera snapshots parciales sin atribuir estados o condiciones desconocidos', async () => {
    const { query, repo } = capture();
    const closed = { id: 'e1', type: 'DEVOLUCION', copyId: id(2), copyCode: 'LAB-A', at: '2026-01-06T11:00:00-05:00', references: { returnId: id(31) } };
    const audit = { id: 'e2', type: 'AJUSTE', copyId: id(2), copyCode: 'LAB-A', at: '2026-01-05T16:00:00Z', before: { condition: 'DESCONOCIDA' }, after: { enabled: false }, references: {} };
    query.mockResolvedValue([{ resourceExists: 'true', copyMatches: 'true', total: '2', items: JSON.stringify([closed, audit]) }]);
    const result = await repo.list(resource, { page: 1, limit: 20 });
    expect(result.items[0]).toMatchObject({ at: at(6), condition: undefined, references: closed.references });
    expect(result.items[0]).not.toHaveProperty('responsible');
    expect(result.items[1]).toMatchObject({ before: undefined, after: { enabled: false }, references: undefined });
  });

  it('usa fechas y relaciones del contrato versionado sin ampliar capacidades de arranque', () => {
    const models = contract.domain.namespaces.public.models;
    for (const field of [models.Reserva.fields.createdAt, models.Reserva.fields.fechaRecogida, models.Reserva.fields.fechaCancelacion,
      models.CierrePrestamo.fields.fechaEfectiva, models.Devolucion.fields.fecha, models.AuditoriaUsuario.fields.fecha, models.Incumplimiento.fields.fecha])
      expect(field.type).toMatchObject({ codecId: 'pg/timestamptz-temporal@1' });
    expect(models.Reserva.fields.fechaRecogida.nullable).toBe(true);
    expect(models.CierrePrestamo.fields.inspeccion.nullable).toBe(true);
    expect(SCHEMA_COLUMNS.cierres_prestamo).toHaveProperty('fechaEfectiva');
    expect(SCHEMA_COLUMNS.incumplimientos).toHaveProperty('prestamoId');
    const enums = contract.domain.namespaces.public.enum;
    expect(timelineConditions).toEqual(enums.CondicionFisica.members.map(m => m.value));
    expect(timelineCopyStates).toEqual(enums.EstadoEjemplar.members.map(m => m.value));
  });
});
