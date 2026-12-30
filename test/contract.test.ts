import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { suite, test, type TestContext } from 'node:test';
import { Validator } from '@seriousme/openapi-schema-validator';
import express from 'express';
import { STATUS_BY_CODE } from '../src/routes/error-handler.ts';
import {
  assertMatchesContract,
  exercised,
  openapi,
  operations,
  resolve,
  schemaErrors,
  type Exchange,
} from './support/contract.ts';
import { openTestDatabase, tempDatabasePath } from './support/database.ts';
import { postJson, request, startApi } from './support/http.ts';
import { run } from './support/process.ts';

const SERVICE_STATUSES: Record<string, number> = { ...STATUS_BY_CODE, INTERNAL_ERROR: 500 };

const BOOKING_CONTENT = '/paths/~1appointments/post/requestBody/content/application~1json';
const BOOKING = resolve(`${BOOKING_CONTENT}/example`).value;

/** Starts the API on a database with the demo data. */
async function setUp(t: TestContext) {
  const path = tempDatabasePath(t);
  assert.equal(await run(t, 'src/seed.ts', { DATABASE_PATH: path }).exited, 0);
  const db = openTestDatabase(t, path, 50);
  return { db, path, api: await startApi(t, db) };
}

suite('Publish an OpenAPI description', () => {
  test('Document is valid', async () => {
    const validator = new Validator();
    const result = await validator.validate(structuredClone(openapi));
    assert.deepEqual(result, { valid: true });
    assert.equal(validator.version, '3.0');
  });

  test('Error codes are complete', () => {
    const documented = resolve('/components/schemas/ErrorCode').value.enum;
    assert.deepEqual([...documented].sort(), Object.keys(SERVICE_STATUSES).sort());

    // Every code also appears under its own status, and under no other.
    const pairs = new Set(['ROUTE_NOT_FOUND 404']);
    for (const { pointer, statuses } of operations) {
      for (const status of statuses.filter((candidate) => Number(candidate) >= 400)) {
        const { schema } = resolve(`${pointer}/responses/${status}`).value.content[
          'application/json'
        ];
        for (const code of schema.allOf[1].properties.error.properties.code.enum) {
          pairs.add(`${code} ${status}`);
        }
      }
    }
    const expected = Object.entries(SERVICE_STATUSES).map(([code, status]) => `${code} ${status}`);
    assert.deepEqual([...pairs].sort(), expected.sort());
  });

  test('Booking example works', async (t) => {
    const { api } = await setUp(t);
    const { status, body } = await api.post('/appointments', BOOKING);
    assert.equal(status, 201, JSON.stringify(body));
    const example = resolve('/components/examples/Appointment').value.value;
    assert.deepEqual({ ...body, createdAt: example.createdAt }, example);
  });

  test('every example satisfies its schema', () => {
    const contents = [BOOKING_CONTENT];
    for (const { pointer, statuses } of operations) {
      for (const status of statuses) {
        const response = resolve(`${pointer}/responses/${status}`);
        contents.push(`${response.pointer}/content/application~1json`);
      }
    }
    for (const content of contents) {
      const { example, examples } = resolve(content).value;
      const values =
        example === undefined
          ? Object.keys(examples).map((n) => resolve(`${content}/examples/${n}`).value.value)
          : [example];
      assert.notEqual(values.length, 0, content);
      for (const value of values) {
        assert.deepEqual(schemaErrors(`${content}/schema`, value), [], content);
      }
    }
  });
});

suite('Match the running service', () => {
  test('Responses match', async (t) => {
    const { db, path, api } = await setUp(t);
    const url = `${api.url}/appointments`;
    const book = (changes: object) => api.post('/appointments', { ...BOOKING, ...changes });

    // `request()` checks each response against the document.
    await book({}); // 201
    await book({}); // 409
    await book({ customerId: 'one' }); // 400
    await book({ customerId: 99 }); // 404
    await book({ padding: 'x'.repeat(20_000) }); // 413
    await postJson(url, BOOKING, { 'Content-Type': 'application/json; charset=nope' }); // 415
    await book({ startTime: '2020-06-04T10:00:00Z' }); // 422
    await api.get('/appointments/1'); // 200
    await api.get('/appointments/one'); // 400
    await api.get('/appointments/99'); // 404
    await api.get('/metrics'); // 200

    const holder = openTestDatabase(t, path);
    holder.exec('BEGIN IMMEDIATE');
    await book({}); // 503
    holder.exec('ROLLBACK');
    db.close();
    await book({}); // 500
    await api.get('/appointments/1'); // 500

    const documented = operations.flatMap(({ name, statuses }) =>
      statuses.map((status) => `${name} ${status}`),
    );
    assert.deepEqual([...exercised].sort(), documented.sort());
  });

  test('any other method and path returns 404', async (t) => {
    const { api } = await setUp(t);
    for (const [method, path] of [
      ['GET', '/'],
      ['GET', '/appointments'],
      ['GET', '/appointments/'],
      ['GET', '/appointments/1/'],
      ['GET', '/Metrics'],
      ['GET', '/metrics/'],
      ['PUT', '/appointments/1'],
      ['PATCH', '/appointments/1'],
      ['DELETE', '/appointments/1'],
      ['DELETE', '/metrics'],
    ] as const) {
      const { status, body } = await request(api.url + path, { method });
      assert.deepEqual([status, body.error.code], [404, 'ROUTE_NOT_FOUND'], `${method} ${path}`);
    }
    // A bad body does not hide that the endpoint is missing.
    for (const path of ['/nope', '/appointments/', '/Appointments', '/metrics']) {
      for (const sent of [BOOKING, '{"customerId": ', { padding: 'x'.repeat(20_000) }]) {
        const { status, body } = await api.post(path, sent);
        assert.deepEqual([status, body.error.code], [404, 'ROUTE_NOT_FOUND'], path);
      }
    }
  });

  test('Endpoint is missing from the document', async (t) => {
    const app = express();
    app.get('/secret', (_req, res) => void res.json({}));
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await new Promise((done) => server.once('listening', done));
    const { port } = server.address() as AddressInfo;
    await assert.rejects(request(`http://127.0.0.1:${port}/secret`), {
      name: 'AssertionError',
      message: /GET \/secret returned 200, but openapi\.yaml does not describe this endpoint/,
    });
  });

  test('an undocumented field, status or header is reported', () => {
    const good: Exchange = {
      method: 'GET',
      path: '/appointments/1',
      status: 200,
      headers: new Headers({ 'Content-Type': 'application/json', 'X-Request-ID': 'web-1' }),
      body: resolve('/components/examples/Appointment').value.value,
    };
    assertMatchesContract(good);

    const extraField = { ...good, body: { ...(good.body as object), colour: 'red' } };
    assert.throws(() => assertMatchesContract(extraField), /additional properties.*colour/);

    assert.throws(
      () => assertMatchesContract({ ...good, status: 202 }),
      /returned 202, which openapi\.yaml does not describe/,
    );

    const extraHeader = new Headers([...good.headers, ['X-Extra', '1']]);
    assert.throws(
      () => assertMatchesContract({ ...good, headers: extraHeader }),
      /header x-extra is not documented/,
    );
    const noId = new Headers({ 'Content-Type': 'application/json' });
    assert.throws(
      () => assertMatchesContract({ ...good, headers: noId }),
      /header X-Request-ID is missing/,
    );
  });

  test('Request rules match', async (t) => {
    const { api } = await setUp(t);
    const invalid: [string, unknown][] = [
      ['unrecognised field', { ...BOOKING, technicianId: 1 }],
      ['not an object', [BOOKING]],
      ['null', 'null'],
    ];
    for (const field of Object.keys(BOOKING)) {
      invalid.push([`missing ${field}`, { ...BOOKING, [field]: undefined }]);
      for (const value of [null, true, {}, 'text', 1.5, 0, -1, 2 ** 53]) {
        invalid.push([`${field} is ${JSON.stringify(value)}`, { ...BOOKING, [field]: value }]);
      }
    }
    for (const startTime of [
      '2030-06-04T10:00:00',
      '2030-06-04T10:00:30Z',
      '2030-06-04',
      '2030-06-04 10:00Z',
      '2030-06-04T10:00:00+0100',
    ]) {
      invalid.push([startTime, { ...BOOKING, startTime }]);
    }
    for (const [name, value] of invalid) {
      const sent = typeof value === 'string' ? value : JSON.stringify(value);
      const errors = schemaErrors(`${BOOKING_CONTENT}/schema`, JSON.parse(sent));
      assert.notEqual(errors.length, 0, `the schema accepts: ${name}`);
      assert.equal((await api.post('/appointments', sent)).status, 400, name);
    }

    for (const [day, time] of ['10:00Z', '10:00:00Z', '10:00:00.000Z', '10:00+01:00'].entries()) {
      const booking = { ...BOOKING, startTime: `2030-06-0${day + 3}T${time}` };
      assert.deepEqual(schemaErrors(`${BOOKING_CONTENT}/schema`, booking), [], time);
      assert.equal((await api.post('/appointments', booking)).status, 201, time);
    }
  });
});
