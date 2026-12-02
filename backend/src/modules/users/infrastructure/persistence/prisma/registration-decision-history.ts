/** Solo auditorías de decisión confirmada, sin inferir identidades ni fechas del estado actual. */
export function registrationDecisionHistory(
  rows: { id: string; estado: string }[],
  audits: { id: string; solicitudRegistroId: string | null; fecha: unknown; datosNuevos: string | null }[],
) {
  const statuses = new Map(rows.map(row => [row.id, row.estado]));
  const decisions = new Map<string, { at: Date; actorId: string | null }>();
  for (const audit of audits) {
    if (!audit.solicitudRegistroId) continue;
    let payload: any;
    try { payload = JSON.parse(audit.datosNuevos ?? 'null'); } catch { continue; }
    if (!payload || !['APROBADA', 'RECHAZADA'].includes(payload.estado)
      || statuses.get(audit.solicitudRegistroId) !== payload.estado) continue;
    const at = new Date(String(audit.fecha));
    if (Number.isNaN(at.getTime())) continue;
    const current = decisions.get(audit.solicitudRegistroId);
    if (!current || at > current.at) decisions.set(audit.solicitudRegistroId, {
      at, actorId: typeof payload.actor?.userId === 'string' ? payload.actor.userId : null,
    });
  }
  return decisions;
}
