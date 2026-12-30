import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { tempDatabasePath } from './support/database.ts';
import { postJson, request } from './support/http.ts';
import { run, runServer } from './support/process.ts';

const TABLES = [
  'qualifications',
  'service_types',
  'dealerships',
  'opening_hours',
  'service_bays',
  'technicians',
  'technician_qualifications',
  'customers',
  'vehicles',
  'appointments',
];

function readAll(path: string): Record<string, unknown[]> {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return Object.fromEntries(
      TABLES.map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all()]),
    );
  } finally {
    db.close();
  }
}

async function seed(t: TestContext, path: string): Promise<any> {
  const command = run(t, 'src/seed.ts', { DATABASE_PATH: path });
  assert.equal(await command.exited, 0, JSON.stringify(command.logs));
  return command.logs[0];
}

/** 14:00 UTC on a future Tuesday, which is inside both dealerships' opening hours. */
function futureTuesday(): string {
  const date = Temporal.Now.plainDateISO('UTC').add({ days: 7 });
  return `${date.add({ days: (9 - date.dayOfWeek) % 7 })}T14:00:00Z`;
}

const BOOKING = {
  customerId: 1,
  vehicleId: 1,
  serviceTypeId: 1,
  dealershipId: 1,
  startTime: futureTuesday(),
};

test('Fresh database', async (t) => {
  const path = tempDatabasePath(t);
  await seed(t, path);

  const data = readAll(path);
  for (const table of TABLES.filter((name) => name !== 'appointments')) {
    assert.notEqual(data[table]?.length, 0, `${table} is empty`);
  }
  const timezones = data['dealerships']?.map((row) => (row as { timezone: string }).timezone);
  assert.equal(new Set(timezones).size, 2);

  const { url } = await runServer(t, path);
  const london = await postJson(`${url}/appointments`, BOOKING);
  assert.equal(london.status, 201, JSON.stringify(london.body));
  const newYork = await postJson(`${url}/appointments`, {
    ...BOOKING,
    customerId: 2,
    vehicleId: 3,
    serviceTypeId: 3,
    dealershipId: 2,
  });
  assert.equal(newYork.status, 201, JSON.stringify(newYork.body));
});

test('Command runs twice', async (t) => {
  const path = tempDatabasePath(t);
  assert.notEqual((await seed(t, path)).rowsAdded, 0);
  const { url } = await runServer(t, path);
  const booked = await postJson(`${url}/appointments`, BOOKING);
  assert.equal(booked.status, 201, JSON.stringify(booked.body));

  // A record that was edited after seeding must keep its edit.
  const db = new DatabaseSync(path);
  db.exec("UPDATE customers SET name = 'Renamed' WHERE id = 1");
  db.close();

  const before = readAll(path);
  assert.equal((await seed(t, path)).rowsAdded, 0);
  assert.deepEqual(readAll(path), before);
  const read = await request(`${url}/appointments/${booked.body.id}`);
  assert.deepEqual(read.body, booked.body);
});

test('Service starts without seeding', async (t) => {
  const path = tempDatabasePath(t);
  const server = await runServer(t, path);
  server.child.kill('SIGTERM');
  assert.equal(await server.exited, 0);
  for (const [table, rows] of Object.entries(readAll(path))) {
    assert.deepEqual(rows, [], `${table} is not empty`);
  }
});
