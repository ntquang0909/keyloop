import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openTestDatabase } from './support/database.ts';
import { startApi } from './support/http.ts';

test('Body is not valid JSON', async (t) => {
  const api = await startApi(t, openTestDatabase(t));
  const { status, body } = await api.post('/appointments', '{"customerId": ');
  assert.equal(status, 400);
  assert.deepEqual(body, {
    error: { code: 'MALFORMED_JSON', message: 'Request body is not valid JSON' },
  });
});

test('an oversized body keeps its 413 status in the common error shape', async (t) => {
  const api = await startApi(t, openTestDatabase(t));
  const { status, body } = await api.post('/appointments', { padding: 'x'.repeat(20_000) });
  assert.equal(status, 413);
  assert.deepEqual(body, {
    error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' },
  });
});

test('an unknown route returns 404 in the common error shape', async (t) => {
  const api = await startApi(t, openTestDatabase(t));
  const { status, body } = await api.get('/nope');
  assert.equal(status, 404);
  assert.deepEqual(body, { error: { code: 'ROUTE_NOT_FOUND', message: 'No such endpoint' } });
});

test('Unexpected failure', async (t) => {
  const db = openTestDatabase(t);
  const api = await startApi(t, db);
  db.close();
  const { status, body } = await api.get('/appointments/1');
  assert.equal(status, 500);
  assert.deepEqual(body, {
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
  });

  // The cause is logged for operators instead.
  const failure = api.logs().find((entry) => entry.message === 'unexpected error');
  assert.equal(failure.level, 'error');
  assert.equal(typeof failure.requestId, 'string');
  assert.match(failure.stack, /database is not open|finalized/);
});

test('each request logs its ID, method, path, status, duration and error code', async (t) => {
  const api = await startApi(t, openTestDatabase(t));
  await api.get('/appointments/7?debug=1');
  const { requestId, durationMs, time, ...entry } = api.logs()[0];
  assert.match(requestId, /^[0-9a-f-]{36}$/);
  assert.equal(typeof durationMs, 'number');
  assert.equal(typeof time, 'string');
  assert.deepEqual(entry, {
    level: 'info',
    message: 'request completed',
    method: 'GET',
    path: '/appointments/7',
    status: 404,
    errorCode: 'APPOINTMENT_NOT_FOUND',
  });
});
