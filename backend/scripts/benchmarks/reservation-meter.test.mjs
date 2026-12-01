import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import postgresDriver from '@prisma/orm-postgres/driver/runtime';
import { createReservationMeter } from './reservation-meter.mjs';

function fakePool(meter) {
  const pool = new EventEmitter();
  const client = new EventEmitter();
  pool.connect = async () => client;
  pool.end = async () => {};
  client.release = () => {};
  client.query = meter.wrapPgQuery(function (query) {
    assert.equal(this, client);
    if (typeof query.read === 'function') {
      // Simulate the cursor transport only. The installed driver still issues
      // control commands and creates the query/cursor objects itself.
      query.read = (_size, done) => done(null, []);
      query.close = done => done();
      return query;
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  return pool;
}

test('medición simulada por HTTP con driver real: cursor, commit y rollback', async t => {
  const meter = createReservationMeter();
  const driver = postgresDriver.create({});
  await driver.connect({ kind: 'pgPool', pool: fakePool(meter) });
  t.after(() => driver.close());

  const read = async () => {
    for await (const _row of driver.query({ sql: 'SELECT $1', params: ['fixture-only'] })) {
      assert.fail('El transporte simulado no devuelve filas');
    }
  };
  // Fuera de la ventana: no debe incrementar el conteo de la petición.
  await read();

  let handlerError;
  const server = createServer(async (req, res) => {
    try {
      await read();
      const connection = await driver.acquireConnection();
      try {
        const tx = await connection.beginTransaction();
        await tx.execute({ sql: 'LOCK TABLE fixture IN SHARE MODE' });
        await tx.execute({ sql: 'UPDATE fixture SET value = $1', params: ['fixture-only'] });
        if (req.url === '/commit') {
          await tx.commit();
          res.statusCode = 201;
        } else {
          await tx.rollback();
          res.statusCode = 409;
        }
      } finally {
        await connection.release();
      }
      res.end('synthetic response body');
    } catch (error) {
      handlerError = error; // Only tests with synthetic data, never a real driver connection.
      res.statusCode = 500;
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));

  const base = `http://127.0.0.1:${server.address().port}`;
  for (const [path, status, commit, rollback] of [['commit', 201, 2, 0], ['rollback', 409, 1, 1]]) {
    const { httpMs, ...result } = await meter.measureHttp(() => fetch(`${base}/${path}`, { method: 'POST' }));
    if (handlerError) throw handlerError;
    assert.ok(Number.isFinite(httpMs) && httpMs >= 0);
    assert.deepEqual(result, {
      status, driverCalls: 7, begin: 2, commit, rollback, otherSql: 2, lock: 1,
      rollbackTo: 0, savepoint: 0, releaseSavepoint: 0, setTransaction: 0, unclassified: 0,
    });
  }
});

test('ventana cubre consumo del cuerpo, no permite solapamiento ni expone datos', async () => {
  const meter = createReservationMeter();
  const query = meter.wrapPgQuery(() => null);
  await assert.rejects(meter.measureHttp(async () => {
    query('BEGIN');
    throw new Error('synthetic private data');
  }), { message: 'Reservation benchmark HTTP request or body read failed' });
  await assert.rejects(meter.measureHttp(async () => ({ status: 'synthetic private data' })), {
    message: 'Reservation benchmark HTTP request or body read failed',
  });

  const result = await meter.measureHttp(async () => ({
    status: 201,
    async arrayBuffer() {
      await assert.rejects(meter.measureHttp(() => assert.fail()), /serial samples/);
      query({ text: ' SAVEPOINT private_name', values: ['private'] });
      query('ROLLBACK TO SAVEPOINT private_name');
      query('RELEASE SAVEPOINT private_name');
      query('SET TRANSACTION READ ONLY');
      query({});
    },
  }));
  const { httpMs, ...counts } = result;
  assert.ok(Number.isFinite(httpMs));
  assert.deepEqual(counts, {
    status: 201, driverCalls: 5, begin: 0, commit: 0, rollback: 0, otherSql: 0, lock: 0,
    rollbackTo: 1, savepoint: 1, releaseSavepoint: 1, setTransaction: 1, unclassified: 1,
  });
});
