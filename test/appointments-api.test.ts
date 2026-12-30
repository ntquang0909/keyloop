import assert from 'node:assert/strict';
import { suite, test, type TestContext } from 'node:test';
import {
  addDealership,
  addSharedReferences,
  countAppointments,
  openTestDatabase,
  tempDatabasePath,
  SERVICE,
  type DealershipOptions,
} from './support/database.ts';
import { postJson, request, startApi, type ApiResponse } from './support/http.ts';
import { runServer } from './support/process.ts';

const VALID = {
  customerId: 1,
  vehicleId: 1,
  serviceTypeId: SERVICE.oneHour,
  dealershipId: 1,
  startTime: '2027-01-15T09:00:00Z',
};

const SMALL_DEALERSHIP: DealershipOptions = { id: 1, bays: [1], technicians: { 1: [1] } };

async function setUp(
  t: TestContext,
  dealerships: DealershipOptions[] = [SMALL_DEALERSHIP],
  now?: string,
) {
  const db = openTestDatabase(t);
  addSharedReferences(db);
  for (const dealership of dealerships) addDealership(db, dealership);
  const api = await startApi(t, db, now);
  return {
    db,
    api,
    book: (changes: Record<string, unknown> = {}) =>
      api.post('/appointments', { ...VALID, ...changes }),
  };
}

function assertConfirmed(response: ApiResponse): void {
  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.equal(response.body.status, 'CONFIRMED');
}

function assertRejected(response: ApiResponse, status: number, code: string): void {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(response.body.error.code, code);
  assert.equal(typeof response.body.error.message, 'string');
}

const detailFields = (response: ApiResponse): string[] =>
  response.body.error.details.map(({ field }: { field: string }) => field);

suite('Book an appointment', () => {
  test('Successful booking', async (t) => {
    const { api, book } = await setUp(t);
    const response = await book();
    assertConfirmed(response);
    const { id } = response.body;
    assert.equal(response.headers.get('Location'), `/appointments/${id}`);
    assert.deepEqual(response.body, {
      id,
      status: 'CONFIRMED',
      customerId: 1,
      vehicleId: 1,
      serviceTypeId: SERVICE.oneHour,
      dealershipId: 1,
      serviceBayId: 1,
      technicianId: 1,
      startTime: '2027-01-15T09:00:00.000Z',
      endTime: '2027-01-15T10:00:00.000Z',
      createdAt: '2027-01-01T00:00:00.000Z',
    });
    assert.equal(api.logs()[0].appointmentId, id);
  });

  test('Duration comes from the service type', async (t) => {
    const { book } = await setUp(t);
    const { body } = await book({ serviceTypeId: SERVICE.ninetyMinutes });
    assert.equal(body.endTime, '2027-01-15T10:30:00.000Z');
  });

  test('Failed booking leaves no record', async (t) => {
    const { db, book } = await setUp(t);
    assertRejected(await book({ customerId: 'x' }), 400, 'VALIDATION_ERROR');
    assertRejected(await book({ customerId: 99 }), 404, 'CUSTOMER_NOT_FOUND');
    assertRejected(await book({ customerId: 2 }), 422, 'VEHICLE_NOT_OWNED_BY_CUSTOMER');
    assertRejected(
      await book({ serviceTypeId: SERVICE.electricOneHour }),
      409,
      'NO_TECHNICIAN_AVAILABLE',
    );
    assert.equal(countAppointments(db), 0);
  });
});

suite('Read an appointment', () => {
  test('Existing appointment', async (t) => {
    const { api, book } = await setUp(t);
    const booked = await book();
    const read = await api.get(booked.headers.get('Location')!);
    assert.equal(read.status, 200);
    assert.deepEqual(read.body, booked.body);
  });

  test('Appointment survives a restart', async (t) => {
    const path = tempDatabasePath(t);
    const db = openTestDatabase(t, path);
    addSharedReferences(db);
    addDealership(db, SMALL_DEALERSHIP);
    db.close();

    // These processes use the real clock, so the start must be ahead of it.
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const first = await runServer(t, path);
    const booked = await postJson(`${first.url}/appointments`, {
      ...VALID,
      startTime: `${tomorrow}T09:00:00Z`,
    });
    assertConfirmed(booked);
    first.child.kill('SIGTERM');
    assert.equal(await first.exited, 0);

    const second = await runServer(t, path);
    const read = await request(`${second.url}/appointments/${booked.body.id}`);
    assert.equal(read.status, 200);
    assert.deepEqual(read.body, booked.body);
  });

  test('Unknown appointment', async (t) => {
    const { api } = await setUp(t);
    assertRejected(await api.get('/appointments/1'), 404, 'APPOINTMENT_NOT_FOUND');
  });

  test('Malformed appointment ID', async (t) => {
    const { api } = await setUp(t);
    for (const id of ['abc', '0', '-1', '1.5', '1e3', '01', '9'.repeat(20), '%zz']) {
      assertRejected(await api.get(`/appointments/${id}`), 400, 'VALIDATION_ERROR');
    }
  });
});

suite('Assign a free bay and a qualified technician', () => {
  const LARGE_DEALERSHIP = { id: 1, bays: [2, 1], technicians: { 1: [1], 2: [1] } };

  test('Lowest free IDs are chosen', async (t) => {
    const { book } = await setUp(t, [LARGE_DEALERSHIP]);
    const { body } = await book();
    assert.deepEqual([body.serviceBayId, body.technicianId], [1, 1]);
  });

  test('Busy resources are skipped', async (t) => {
    const { book } = await setUp(t, [LARGE_DEALERSHIP]);
    assertConfirmed(await book());
    const { body } = await book({ vehicleId: 2, startTime: '2027-01-15T09:30:00Z' });
    assert.deepEqual([body.serviceBayId, body.technicianId], [2, 2]);
  });

  test('Unqualified technician is never assigned', async (t) => {
    const { book } = await setUp(t, [{ id: 1, bays: [1], technicians: { 1: [1] } }]);
    const response = await book({ serviceTypeId: SERVICE.electricOneHour });
    assertRejected(response, 409, 'NO_TECHNICIAN_AVAILABLE');
  });

  test('Resources at another dealership are not used', async (t) => {
    const { book } = await setUp(t, [
      { id: 1, technicians: { 1: [1] } },
      { id: 2, bays: [2], technicians: { 2: [1] } },
    ]);
    assertRejected(await book(), 409, 'NO_BAY_AVAILABLE');
  });
});

suite('Prevent overlapping appointments', () => {
  test('Back-to-back appointments', async (t) => {
    const { book } = await setUp(t);
    assertConfirmed(await book());
    assertConfirmed(await book({ vehicleId: 2, startTime: '2027-01-15T10:00:00Z' }));
  });

  test('Partial overlap', async (t) => {
    const { book } = await setUp(t);
    assertConfirmed(await book());
    const response = await book({ vehicleId: 2, startTime: '2027-01-15T09:59:00Z' });
    assertRejected(response, 409, 'NO_BAY_AVAILABLE');
  });

  test('New appointment would enclose an existing one', async (t) => {
    const { book } = await setUp(t);
    assertConfirmed(
      await book({ serviceTypeId: SERVICE.thirtyMinutes, startTime: '2027-01-15T10:00:00Z' }),
    );
    const response = await book({ vehicleId: 2, serviceTypeId: SERVICE.twoHours });
    assertRejected(response, 409, 'NO_BAY_AVAILABLE');
  });

  test('Vehicle is booked elsewhere', async (t) => {
    const { book } = await setUp(t, [
      SMALL_DEALERSHIP,
      { id: 2, bays: [2], technicians: { 2: [1] } },
    ]);
    assertConfirmed(await book());
    const response = await book({ dealershipId: 2, startTime: '2027-01-15T09:30:00Z' });
    assertRejected(response, 409, 'VEHICLE_ALREADY_BOOKED');
  });
});

suite('Stay correct under concurrent requests', () => {
  // The race between processes is covered in race.test.ts.
  test('Database stays busy', async (t) => {
    const path = tempDatabasePath(t);
    const holder = openTestDatabase(t, path);
    addSharedReferences(holder);
    addDealership(holder, SMALL_DEALERSHIP);
    const api = await startApi(t, openTestDatabase(t, path, 50));

    holder.exec('BEGIN IMMEDIATE');
    const response = await api.post('/appointments', VALID);
    assertRejected(response, 503, 'SERVICE_BUSY');
    assert.equal(response.headers.get('Retry-After'), '1');

    holder.exec('ROLLBACK');
    assertConfirmed(await api.post('/appointments', VALID));
  });
});

suite('Validate the request format', () => {
  // "Body is not valid JSON" is covered in http-foundation.test.ts.
  test('Several invalid fields', async (t) => {
    const { book } = await setUp(t);
    const response = await book({ vehicleId: undefined, customerId: 'one' });
    assertRejected(response, 400, 'VALIDATION_ERROR');
    assert.deepEqual(detailFields(response), ['customerId', 'vehicleId']);
  });

  test('Client tries to choose a technician', async (t) => {
    const { book } = await setUp(t);
    const response = await book({ technicianId: 1 });
    assertRejected(response, 400, 'VALIDATION_ERROR');
    assert.deepEqual(detailFields(response), ['technicianId']);
  });
});

suite('Validate the start time format', () => {
  test('Offset is converted to UTC', async (t) => {
    const { book } = await setUp(t, [{ ...SMALL_DEALERSHIP, timezone: 'Asia/Ho_Chi_Minh' }]);
    const response = await book({ startTime: '2027-01-15T09:07:00+07:00' });
    assertConfirmed(response);
    assert.equal(response.body.startTime, '2027-01-15T02:07:00.000Z');
  });

  for (const [name, startTime] of [
    ['Missing offset', '2027-01-15T09:00:00'],
    ['Non-zero seconds', '2027-01-15T09:00:30Z'],
    ['Date that does not exist', '2027-02-30T09:00:00Z'],
  ]) {
    test(`${name}`, async (t) => {
      const { book } = await setUp(t);
      const response = await book({ startTime });
      assertRejected(response, 400, 'VALIDATION_ERROR');
      assert.deepEqual(detailFields(response), ['startTime']);
    });
  }
});

suite('Require existing references', () => {
  for (const [name, field, code] of [
    ['Unknown customer', 'customerId', 'CUSTOMER_NOT_FOUND'],
    ['Unknown vehicle', 'vehicleId', 'VEHICLE_NOT_FOUND'],
    ['Unknown service type', 'serviceTypeId', 'SERVICE_TYPE_NOT_FOUND'],
    ['Unknown dealership', 'dealershipId', 'DEALERSHIP_NOT_FOUND'],
  ] as const) {
    test(`${name}`, async (t) => {
      const { book } = await setUp(t);
      assertRejected(await book({ [field]: 99 }), 404, code);
    });
  }
});

suite('Require the vehicle to belong to the customer', () => {
  test('Vehicle belongs to someone else', async (t) => {
    const { book } = await setUp(t);
    assertRejected(await book({ vehicleId: 4 }), 422, 'VEHICLE_NOT_OWNED_BY_CUSTOMER');
  });
});

suite('Require a future start time', () => {
  test('Start time equals the current time', async (t) => {
    const { book } = await setUp(t, undefined, '2027-01-15T09:00:00Z');
    assertRejected(await book(), 422, 'START_TIME_NOT_IN_FUTURE');
    assertConfirmed(await book({ startTime: '2027-01-15T09:01:00Z' }));
  });
});

suite('Stay within opening hours', () => {
  const LONDON = { ...SMALL_DEALERSHIP, timezone: 'Europe/London' };

  // London is an hour ahead of UTC in July.
  test('Ends exactly at closing', async (t) => {
    const { book } = await setUp(t, [LONDON]);
    assertConfirmed(await book({ startTime: '2027-07-15T16:00:00Z' }));
  });

  test('Runs past closing', async (t) => {
    const { book } = await setUp(t, [LONDON]);
    const response = await book({ startTime: '2027-07-15T16:01:00Z' });
    assertRejected(response, 422, 'OUTSIDE_OPENING_HOURS');
  });

  test('Closed day', async (t) => {
    const { book } = await setUp(t, [
      { ...SMALL_DEALERSHIP, timezone: 'Asia/Tokyo', openDays: [1, 2, 3, 4, 5, 6] },
    ]);
    // Still Saturday in UTC, but 08:30 on Sunday in Tokyo.
    const response = await book({ startTime: '2027-01-16T23:30:00Z' });
    assertRejected(response, 422, 'OUTSIDE_OPENING_HOURS');
  });

  test('Daylight saving changes the UTC offset', async (t) => {
    const { book } = await setUp(t, [{ ...SMALL_DEALERSHIP, timezone: 'America/New_York' }]);
    assertConfirmed(await book({ startTime: '2027-03-13T13:00:00Z' }));
    assertConfirmed(await book({ startTime: '2027-03-14T12:00:00Z' }));
  });
});

suite('Report errors consistently', () => {
  // "Unexpected failure" is covered in http-foundation.test.ts.
  test('Broken rule and conflict together', async (t) => {
    const { book } = await setUp(t, [{ id: 1, technicians: { 1: [1] } }]);
    const response = await book({ startTime: '2027-01-15T20:00:00Z' });
    assertRejected(response, 422, 'OUTSIDE_OPENING_HOURS');
  });

  test('Several conflicts together', async (t) => {
    const { book } = await setUp(t);
    assertConfirmed(await book());
    const response = await book({ startTime: '2027-01-15T09:30:00Z' });
    assertRejected(response, 409, 'VEHICLE_ALREADY_BOOKED');
  });

  test('No bay and no technician', async (t) => {
    const { book } = await setUp(t);
    assertConfirmed(await book());
    assertRejected(await book({ vehicleId: 2 }), 409, 'NO_BAY_AVAILABLE');
  });
});
