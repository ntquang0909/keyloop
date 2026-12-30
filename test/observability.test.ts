import assert from 'node:assert/strict';
import { suite, test, type TestContext } from 'node:test';
import {
  addDealership,
  addSharedReferences,
  openTestDatabase,
  tempDatabasePath,
  SERVICE,
} from './support/database.ts';
import { postJson, request, startApi } from './support/http.ts';
import { runServer } from './support/process.ts';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const VALID = {
  customerId: 1,
  vehicleId: 1,
  serviceTypeId: SERVICE.oneHour,
  dealershipId: 1,
  startTime: '2027-01-15T09:00:00Z',
};

/** Starts the API with one bay and one technician, and a short database lock wait. */
async function setUp(t: TestContext) {
  const path = tempDatabasePath(t);
  const db = openTestDatabase(t, path, 50);
  addSharedReferences(db);
  addDealership(db, { id: 1, bays: [1], technicians: { 1: [1] } });
  const api = await startApi(t, db);
  return {
    db,
    path,
    api,
    book: (requestId: string, body: unknown = VALID) =>
      postJson(`${api.url}/appointments`, body, { 'X-Request-ID': requestId }),
    /** The request's own log line, without the lines that describe a failure. */
    lineFor(requestId: string) {
      const lines = api
        .logs()
        .filter((line) => line.requestId === requestId && line.message === 'request completed');
      assert.equal(lines.length, 1);
      return lines[0];
    },
  };
}

suite('Correlate requests by ID', () => {
  test('Caller supplies a valid ID', async (t) => {
    const { api } = await setUp(t);
    for (const id of ['web-42.a_b', 'x', 'a'.repeat(128)]) {
      const { headers } = await request(`${api.url}/metrics`, { headers: { 'X-Request-ID': id } });
      assert.equal(headers.get('X-Request-ID'), id);
    }
  });

  test('Caller supplies no ID', async (t) => {
    const { api } = await setUp(t);
    const first = (await api.get('/metrics')).headers.get('X-Request-ID');
    const second = (await api.get('/metrics')).headers.get('X-Request-ID');
    assert.match(first!, UUID);
    assert.match(second!, UUID);
    assert.notEqual(first, second);
  });

  for (const [name, id] of [
    ['contains a space', 'web 42'],
    ['is 129 characters long', 'a'.repeat(129)],
  ] as const) {
    test(`Caller supplies an unusable ID that ${name}`, async (t) => {
      const { api, book } = await setUp(t);
      const { status, headers } = await book(id);
      assert.equal(status, 201);
      assert.match(headers.get('X-Request-ID')!, UUID);
      assert.equal(api.logs()[0].requestId, headers.get('X-Request-ID'));
    });
  }

  test('a repeated header is unusable', async (t) => {
    const { api } = await setUp(t);
    const headers = new Headers([
      ['X-Request-ID', 'web-1'],
      ['X-Request-ID', 'web-2'],
    ]);
    const response = await request(`${api.url}/metrics`, { headers });
    assert.match(response.headers.get('X-Request-ID')!, UUID);
  });

  test('Request fails before reaching an endpoint', async (t) => {
    const { book } = await setUp(t);
    const { status, headers } = await book('web-43', '{"customerId": ');
    assert.equal(status, 400);
    assert.equal(headers.get('X-Request-ID'), 'web-43');
  });
});

suite('Log each request as structured JSON', () => {
  test('Successful request', async (t) => {
    const { book, lineFor } = await setUp(t);
    const { body } = await book('web-44');
    const { time, durationMs, ...line } = lineFor('web-44');
    assert.equal(new Date(time).toISOString(), time);
    assert.equal(typeof durationMs, 'number');
    assert.deepEqual(line, {
      level: 'info',
      message: 'request completed',
      requestId: 'web-44',
      method: 'POST',
      path: '/appointments',
      status: 201,
      appointmentId: body.id,
      bookingOutcome: 'confirmed',
    });
  });

  test('Unexpected failure can be traced', async (t) => {
    const { db, api, book, lineFor } = await setUp(t);
    db.close();
    assert.equal((await book('web-45')).status, 500);
    assert.deepEqual(
      api.logs().map(({ requestId, message }) => [requestId, message]),
      [
        ['web-45', 'unexpected error'],
        ['web-45', 'request completed'],
      ],
    );
    assert.equal(lineFor('web-45').bookingOutcome, 'error');
  });
});

suite('Log the booking outcome', () => {
  test('Slot is taken', async (t) => {
    const { book, lineFor } = await setUp(t);
    await book('first');
    assert.equal((await book('second', { ...VALID, vehicleId: 2 })).status, 409);
    const { bookingOutcome, errorCode } = lineFor('second');
    assert.deepEqual([bookingOutcome, errorCode], ['conflict', 'NO_BAY_AVAILABLE']);
  });

  test('Booking body is malformed', async (t) => {
    const { book, lineFor } = await setUp(t);
    await book('malformed', '{"customerId": ');
    const { bookingOutcome, errorCode } = lineFor('malformed');
    assert.deepEqual([bookingOutcome, errorCode], ['rejected', 'MALFORMED_JSON']);
  });

  test('other refused bookings are rejected too', async (t) => {
    const { book, lineFor } = await setUp(t);
    for (const [id, status, body] of [
      ['invalid', 400, {}],
      ['unknown', 404, { ...VALID, customerId: 99 }],
      ['oversized', 413, { padding: 'x'.repeat(20_000) }],
      ['too-late', 422, { ...VALID, startTime: '2027-01-15T20:00:00Z' }],
    ] as const) {
      assert.equal((await book(id, body)).status, status);
      assert.equal(lineFor(id).bookingOutcome, 'rejected');
    }
  });

  test('Database stays locked', async (t) => {
    const { path, book, lineFor } = await setUp(t);
    openTestDatabase(t, path).exec('BEGIN IMMEDIATE');
    assert.equal((await book('locked')).status, 503);
    assert.equal(lineFor('locked').bookingOutcome, 'busy');
  });

  test('Request is not a booking', async (t) => {
    const { api, book } = await setUp(t);
    const { headers } = await book('booking');
    await api.get(headers.get('Location')!);
    await api.post('/nope', VALID);
    await api.post('/metrics', VALID);
    const [, ...others] = api.logs();
    assert.equal(others.length, 3);
    for (const line of others) assert.equal('bookingOutcome' in line, false);
  });
});

suite('Keep request content out of logs', () => {
  test('Request contains private text', async (t) => {
    const { db, api } = await setUp(t);
    const url = `${api.url}/appointments?q=private-query`;
    const bodies = [
      { ...VALID, note: 'private-note' },
      { ...VALID, 'private-note': 1 },
      '{"note": "private-note',
      VALID,
    ];
    for (const body of bodies) await postJson(url, body);
    db.close();
    assert.equal((await postJson(url, VALID)).status, 500);
    assert.equal(api.logs().length, bodies.length + 2);
    assert.doesNotMatch(JSON.stringify(api.logs()), /private-note|private-query/);
  });
});

suite('Report booking metrics', () => {
  test('Mixed outcomes', async (t) => {
    const { api, path, book } = await setUp(t);
    const statuses = [
      (await book('1')).status,
      (await book('2', { ...VALID, startTime: '2027-01-15T10:00:00Z' })).status,
      (await book('3')).status,
      (await book('4', {})).status,
    ];
    openTestDatabase(t, path).exec('BEGIN IMMEDIATE');
    statuses.push((await book('5')).status);
    assert.deepEqual(statuses, [201, 201, 409, 400, 503]);

    const { status, headers, body } = await api.get('/metrics');
    assert.equal(status, 200);
    assert.equal(headers.get('Cache-Control'), 'no-store');
    assert.equal(body.startedAt, '2027-01-01T00:00:00.000Z');
    assert.deepEqual(body.bookings, { confirmed: 2, conflicts: 1 });
    assert.equal(body.bookingLatencyMs.sampleCount, 5);
    // The slowest of five samples, which is the one that waited for the lock.
    assert.equal(body.bookingLatencyMs.p95, Math.max(...api.logs().map((l) => l.durationMs)));
  });

  test('No bookings yet', async (t) => {
    const { api } = await setUp(t);
    const { body } = await api.get('/metrics');
    assert.deepEqual(body.bookings, { confirmed: 0, conflicts: 0 });
    assert.deepEqual(body.bookingLatencyMs, { p95: null, sampleCount: 0 });
  });

  test('Other traffic is ignored', async (t) => {
    const { api, book } = await setUp(t);
    await book('booking');
    const before = (await api.get('/metrics')).body;
    await api.get('/appointments/1');
    await api.get('/appointments/99');
    assert.deepEqual((await api.get('/metrics')).body, before);
  });
});

suite('Limit metrics to the current process', () => {
  test('Service restarts', async (t) => {
    const path = tempDatabasePath(t);
    const db = openTestDatabase(t, path);
    addSharedReferences(db);
    addDealership(db, { id: 1, bays: [1], technicians: { 1: [1] } });
    db.close();

    // These processes use the real clock, so the start must be ahead of it.
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const first = await runServer(t, path);
    const booking = { ...VALID, startTime: `${tomorrow}T09:00:00Z` };
    assert.equal((await postJson(`${first.url}/appointments`, booking)).status, 201);
    const before = (await request(`${first.url}/metrics`)).body;
    assert.equal(before.bookings.confirmed, 1);
    first.child.kill('SIGTERM');
    assert.equal(await first.exited, 0);

    const second = await runServer(t, path);
    const after = (await request(`${second.url}/metrics`)).body;
    assert.equal(after.bookings.confirmed, 0);
    assert.ok(Date.parse(after.startedAt) > Date.parse(before.startedAt));
  });
});
