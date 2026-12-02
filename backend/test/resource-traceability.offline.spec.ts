import 'reflect-metadata';
import 'temporal-polyfill/full/global';
import { Temporal } from 'temporal-polyfill/full';
import { NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../src/modules/auth/presentation/decorators/roles.decorator.js';
import { LoansController } from '../src/modules/loans/presentation/controllers/loans.controller.js';
import { CopyHistoryQueryDto, ResourceHistoryQueryDto } from '../src/modules/loans/presentation/dto/loan-contracts.dto.js';
import { PrismaLoanRepository } from '../src/modules/loans/infrastructure/persistence/prisma/prisma-loan.repository.js';
import type { PrismaService } from '../src/shared/infrastructure/prisma/prisma.service.js';
import { inMemoryPrisma } from './helpers/in-memory-prisma.js';

const time = Temporal.Instant.from('2026-01-01T00:00:00Z');
function setup() {
  const db = inMemoryPrisma({
    recursos: [{ id: 'resource' }, { id: 'other' }],
    ejemplares: [
      { id: 'copy-a', recursoId: 'resource', codigoInventario: 'A', condicionFisica: 'DANADO' },
      { id: 'copy-b', recursoId: 'resource', codigoInventario: 'B', condicionFisica: 'APTO' },
      { id: 'foreign', recursoId: 'other', codigoInventario: 'X' },
    ],
    usuarios: [{ id: 'holder', nombre: 'Titular', identificadorInstitucional: 'CUI-01' }, { id: 'operator', nombre: 'Operador' }],
    prestamos: [
      { id: 'loan-a', usuarioId: 'holder', ejemplarId: 'copy-a', fechaInicio: time, fechaFin: time, estado: 'FINALIZADO' },
      { id: 'loan-b', usuarioId: 'holder', ejemplarId: 'copy-b', fechaInicio: time, fechaFin: time, estado: 'ACTIVO' },
    ],
    devoluciones: [{ id: 'return-a', prestamoId: 'loan-a', fecha: time, observacion: 'Sin inspección histórica' }],
    cierres_prestamo: [],
    auditorias_usuario: [{ id: 'audit-a', fecha: time, accion: 'INVENTARIO_ESTADO_EDITADO', datosNuevos: JSON.stringify({
      actor: { userId: 'operator' }, copyTransitions: [
        { copyId: 'copy-a', before: { estado: 'NO_DISPONIBLE', condicionFisica: 'DANADO' }, after: { estado: 'DISPONIBLE', condicionFisica: 'APTO' }, verification: { reason: 'Aptitud verificada' } },
        { copyId: 'foreign', before: { estado: 'PRESTADO' }, after: { estado: 'DISPONIBLE' } },
      ],
    }) }, { id: 'audit-note', fecha: time, accion: 'INVENTARIO_OBSERVACION_CREADA',
      datosNuevos: JSON.stringify({ actor: { userId: 'operator' }, result: { id: 'note-a' } }) }],
    observaciones_ejemplar: [{ id: 'note-a', ejemplarId: 'copy-b', descripcion: 'Revisión pendiente', fecha: time }],
  });
  for (const loan of db.rows('prestamos')) { loan.fechaInicio = time; loan.fechaFin = time; }
  db.rows('devoluciones')[0].fecha = time;
  for (const audit of db.rows('auditorias_usuario')) audit.fecha = time;
  db.rows('observaciones_ejemplar')[0].fecha = time;
  const runtime = db.client.runtime();
  const query = runtime.query.bind(runtime);
  runtime.query = async (plan: any): Promise<any> => {
    if (plan.text?.includes('SELECT id::text AS id, nombre FROM public.usuarios')) {
      db.calls.push(plan);
      const ids = JSON.parse(plan.values[0]);
      return db.rows('usuarios').filter(user => ids.includes(user.id)).map(user => ({ id: user.id, nombre: user.nombre }));
    }
    if (plan.text?.includes('FROM public.auditorias_usuario a') && plan.text.includes('strpos(')) {
      db.calls.push(plan);
      const [resourceId, copyId] = plan.values;
      const copies = db.rows('ejemplares').filter(c => c.recursoId === resourceId && (!copyId || c.id === copyId));
      const ids = copies.flatMap(c => [c.id, ...db.rows('observaciones_ejemplar').filter(o => o.ejemplarId === c.id).map(o => o.id)]);
      return db.rows('auditorias_usuario').filter(a => ids.some(id => String(a.datosNuevos).includes(id)))
        .map(a => ({ ...a, fecha: a.fecha.toString(), payload: a.datosNuevos }));
    }
    if (plan.text?.includes('WITH scoped AS') && plan.text.includes('jsonb_to_recordset')) {
      db.calls.push(plan);
      const [resourceId, copyId, , encoded, limit, offset] = plan.values;
      const copies = db.rows('ejemplares').filter(c => c.recursoId === resourceId && (!copyId || c.id === copyId));
      const audits = JSON.parse(encoded);
      const events = audits.flatMap((a: any) => Array.isArray(a.payload.copyTransitions) ? a.payload.copyTransitions.flatMap((t: any, ordinal: number) => {
        const copy = copies.find(c => c.id === t?.copyId);
        return copy ? [{ id: a.id, at: a.fecha, copyId: copy.id, copyCode: copy.codigoInventario,
          action: a.accion, beforeStatus: t.before?.estado ?? null, beforeCondition: t.before?.condicionFisica ?? null,
          afterStatus: t.after?.estado ?? null, afterCondition: t.after?.condicionFisica ?? null,
          actorId: a.payload.actor?.userId ?? null, observation: t.verification?.reason ?? a.motivo ?? null, ordinal }] : [];
      }) : []);
      for (const note of db.rows('observaciones_ejemplar')) {
        const copy = copies.find(c => c.id === note.ejemplarId);
        if (copy) events.push({ id: note.id, at: note.fecha.toString(), copyId: copy.id, copyCode: copy.codigoInventario,
          action: 'INVENTARIO_OBSERVACION_CREADA', beforeStatus: null, beforeCondition: null,
          afterStatus: null, afterCondition: null, actorId: audits.find((a: any) => a.accion === 'INVENTARIO_OBSERVACION_CREADA' && a.payload.result?.id === note.id)?.payload.actor?.userId ?? null,
          observation: note.descripcion, ordinal: 0 });
      }
      events.sort((a: any, b: any) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id) || a.copyId.localeCompare(b.copyId) || a.ordinal - b.ordinal);
      return [{ total: String(events.length), items: JSON.stringify(events.slice(offset, offset + limit)) }];
    }
    return query(plan);
  };
  const repo = new PrismaLoanRepository(db as unknown as PrismaService);
  return { db, repo };
}

describe('trazabilidad staff por recurso', () => {
  it('exige rol de personal en ambas rutas y valida filtros y paginación', async () => {
    for (const method of [LoansController.prototype.resourceHistory, LoansController.prototype.copyHistory])
      expect(Reflect.getMetadata(ROLES_KEY, method)).toEqual(['OPERADOR', 'ADMINISTRADOR']);
    for (const dto of [ResourceHistoryQueryDto, CopyHistoryQueryDto]) {
      expect(await validate(plainToInstance(dto, { page: '0', limit: '101', copyId: 'foreign' }))).toHaveLength(3);
      expect(await validate(plainToInstance(dto, { page: '2', limit: '20', copyId: 'a1000000-0000-4000-8000-000000000101' }))).toEqual([]);
    }
  });
  it('proyecta por lote titular/CUI/código, no atribuye el daño actual al préstamo y mantiene consulta constante', async () => {
    const { db, repo } = setup();
    const page = await repo.findResourceHistory('resource', { page: 1, limit: 20 });
    expect(page.total).toBe(2);
    expect(page.items.map((item) => item.staffHistory?.copyCode)).toEqual(['A', 'B']);
    expect(page.items[0].staffHistory).toMatchObject({ holderName: 'Titular', holderCui: 'CUI-01' });
    expect(page.items[0].return?.observation).toBe('Sin inspección histórica');
    expect(page.items[0].closure).toBeNull();
    expect(page.items[0].copy).toBeNull();
    expect(db.calls.filter((call) => call.table === 'usuarios' && call.operation === 'select')).toHaveLength(1);
    const readCount = db.calls.length;
    await repo.findResourceHistory('resource', { page: 1, limit: 1, copyId: 'copy-b' });
    expect(db.calls.length - readCount).toBeLessThanOrEqual(9);
    await expect(repo.findResourceHistory('resource', { page: 1, limit: 20, copyId: 'foreign' })).rejects.toThrow(NotFoundException);
  });

  it('consulta auditoría sin mezclar recursos, filtra ejemplar y no devuelve identidad en lecturas personales', async () => {
    const { repo, db } = setup();
    db.rows('auditorias_usuario').push({ id: 'invalid', fecha: time, accion: 'INVENTARIO_ESTADO_EDITADO', datosNuevos: '{"copyId":"copy-a"' },
      ...Array.from({ length: 2000 }, (_, i) => ({ id: `alien-${i}`, fecha: time, accion: 'INVENTARIO_ESTADO_EDITADO', datosNuevos: '{invalid' })));
    db.rows('observaciones_ejemplar').push({ id: 'alien-note', ejemplarId: 'foreign', descripcion: 'Ajena', fecha: time });
    const page = await repo.findCopyHistory('resource', { page: 1, limit: 20 });
    expect(page.total).toBe(2);
    expect(page.items.map(item => item.id)).toEqual(['audit-a', 'note-a']);
    expect(page.items.find(item => item.copyCode === 'A')).toMatchObject({ copyCode: 'A', actorName: 'Operador', observation: 'Aptitud verificada',
      before: { condition: 'DANADO' }, after: { condition: 'APTO' } });
    expect((await repo.findCopyHistory('resource', { page: 1, limit: 20, copyId: 'copy-b' })).items).toMatchObject([
      { observation: 'Revisión pendiente', actorName: 'Operador', before: { condition: null }, after: { condition: null } },
    ]);
    expect((await repo.findCopyHistory('resource', { page: 8, limit: 1 })).total).toBe(2);
    expect((await repo.findCopyHistory('resource', { page: 8, limit: 1 })).items).toEqual([]);
    expect((await repo.findCopyHistory('resource', { page: 2, limit: 1 })).items.map(item => item.id)).toEqual(['note-a']);
    expect(db.calls.filter(c => c.text?.includes('FROM public.auditorias_usuario a')).every(c =>
      c.text!.includes('strpos(') && !c.text!.includes('LIMIT 2000'))).toBe(true);
    expect(db.calls.filter(c => c.text?.includes('WITH scoped AS')).every(c =>
      c.text!.includes('LIMIT') && c.text!.includes('OFFSET') && c.text!.includes('count(*)') && c.text!.includes('JOIN scoped'))).toBe(true);
    const snapshots = db.calls.filter(c => c.text?.includes('WITH scoped AS'));
    expect(snapshots.every(c => !String(c.values?.[3]).includes('alien-') && !String(c.values?.[3]).includes('invalid'))).toBe(true);
    expect(snapshots.some(c => c.values?.[1] === 'copy-b')).toBe(true);
    expect(snapshots.some(c => c.values?.[4] === 1 && c.values?.[5] === 7)).toBe(true);
    await expect(repo.findCopyHistory('resource', { page: 1, limit: 20, copyId: 'foreign' })).rejects.toThrow(NotFoundException);
    expect((await repo.findById('loan-a'))).not.toHaveProperty('staffHistory');
  });

  it('cierre registrado informa condición de inspección y actor; no infiere reparaciones del inventario actual', async () => {
    const { db, repo } = setup();
    db.rows('cierres_prestamo').push({ prestamoId: 'loan-a', resultado: {
      id: 'loan-a', userId: 'holder', copyId: 'copy-a', startsAt: time.toString(), endsAt: time.toString(),
      status: 'FINALIZADO', return: { id: 'return-a', loanId: 'loan-a', returnedAt: time.toString(), observation: null },
      returnChecklist: null, configurationSnapshot: null, consequences: [], reward: null, copy: null, cancelledReservationIds: [],
      closure: { id: 'closure', reason: 'DEVOLUCION', actorUserId: 'operator', effectiveAt: time.toString(),
        inspection: { id: 'inspection', condition: 'DANADO', description: 'Rayadura', parts: [], evidenceIds: [] } },
    } });
    const loan = (await repo.findResourceHistory('resource', { page: 1, limit: 20 })).items[0];
    expect(loan.closure?.inspection?.condition).toBe('DANADO');
    expect(loan.staffHistory?.actorName).toBe('Operador');
    expect(loan.copy).toBeNull();
  });
  it('preserva CUI del titular cuando también es actor, con y sin filtro de ejemplar', async () => {
    const { db, repo } = setup();
    db.rows('cierres_prestamo').push({ prestamoId: 'loan-a', resultado: {
      id: 'loan-a', userId: 'holder', copyId: 'copy-a', startsAt: time.toString(), endsAt: time.toString(),
      status: 'FINALIZADO', return: null, returnChecklist: null, configurationSnapshot: null,
      consequences: [], reward: null, copy: null, cancelledReservationIds: [],
      closure: { id: 'closure', reason: 'DEVOLUCION', actorUserId: 'holder', effectiveAt: time.toString(), inspection: null },
    } });
    for (const filters of [{ page: 1, limit: 20 }, { page: 1, limit: 20, copyId: 'copy-a' }]) {
      const page = await repo.findResourceHistory('resource', filters);
      expect(page.items.find(item => item.id === 'loan-a')?.staffHistory).toMatchObject({ holderCui: 'CUI-01', actorName: 'Titular' });
    }
  });
});
