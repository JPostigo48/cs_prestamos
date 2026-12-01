import { performance } from 'node:perf_hooks';

function classify(query) {
  // pg accepts text, query config objects and pg-cursor objects (also .text).
  const text = typeof query === 'string' ? query : query?.text;
  if (typeof text !== 'string' || !text.trim()) return 'unclassified';
  const command = text.trimStart();
  if (/^(BEGIN|START\s+TRANSACTION)\b/i.test(command)) return 'begin';
  if (/^(COMMIT|END)\b/i.test(command)) return 'commit';
  if (/^(ROLLBACK|ABORT)(?:\s+WORK|\s+TRANSACTION)?\s+TO\b/i.test(command)) return 'rollbackTo';
  if (/^(ROLLBACK|ABORT)\b/i.test(command)) return 'rollback';
  if (/^SAVEPOINT\b/i.test(command)) return 'savepoint';
  if (/^RELEASE\b/i.test(command)) return 'releaseSavepoint';
  if (/^SET\s+TRANSACTION\b/i.test(command)) return 'setTransaction';
  if (/^LOCK\b/i.test(command)) return 'lock';
  return 'otherSql';
}

/** One serial HTTP window, with a dedicated pg pool and no other DB callers. */
export function createReservationMeter() {
  let active;

  return {
    // Install exclusively at physical Client.query, NOT at Pool.query as well.
    wrapPgQuery(query) {
      return function (...args) {
        if (active) active[classify(args[0])] += 1;
        return Reflect.apply(query, this, args);
      };
    },

    async measureHttp(send) {
      if (active) throw new Error('Reservation benchmark requires serial samples');
      const counts = {
        begin: 0, commit: 0, rollback: 0, rollbackTo: 0, savepoint: 0,
        releaseSavepoint: 0, setTransaction: 0, lock: 0, otherSql: 0, unclassified: 0,
      };
      active = counts;
      const startedAt = performance.now();
      try {
        const response = await send();
        const { status } = response;
        if (!Number.isInteger(status) || status < 100 || status > 599) {
          throw new Error('Invalid HTTP status');
        }
        await response.arrayBuffer();
        return {
          status,
          httpMs: performance.now() - startedAt,
          driverCalls: Object.values(counts).reduce((sum, count) => sum + count, 0),
          ...counts,
        };
      } catch {
        // Only this benchmark boundary redacts transport errors: never emit the
        // raw exception, cause, SQL, params, headers, or response body.
        throw new Error('Reservation benchmark HTTP request or body read failed');
      } finally {
        active = undefined;
      }
    },
  };
}
