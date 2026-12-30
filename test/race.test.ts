import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { suite, test, type TestContext } from 'node:test';
import * as fc from 'fast-check';
import {
  addDealership,
  countAppointments,
  openTestDatabase,
  tempDatabasePath,
} from './support/database.ts';
import { findOverlaps } from './support/overlaps.ts';
import type { RaceJob, RaceResult } from './support/race-worker.ts';
import {
  addRandomBookingReferences,
  DEALERSHIPS,
  randomBooking,
  SERVICES,
  type RandomBooking,
} from './support/random-bookings.ts';

const WORKERS = 6;
const RELEASE_DELAY_MS = 20;

/** Rejects if the worker ends instead, so that a crash is reported and not waited for. */
function nextMessage(worker: ChildProcess): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const onMessage = (message: unknown): void => {
      worker.off('exit', onExit);
      resolve(message);
    };
    const onExit = (code: number | null): void => {
      worker.off('message', onMessage);
      reject(new Error(`A race worker ended with exit code ${code}`));
    };
    worker.once('message', onMessage).once('exit', onExit);
  });
}

/** Starts the workers. The returned function gives each one a list of bookings to race with. */
async function startWorkers(t: TestContext, path: string) {
  const workers: ChildProcess[] = [];
  t.after(() => workers.forEach((worker) => worker.kill('SIGKILL')));
  for (let index = 0; index < WORKERS; index++) {
    workers.push(fork(join(import.meta.dirname, 'support/race-worker.ts'), [path]));
  }
  await Promise.all(workers.map(nextMessage));

  return (lists: object[][]): Promise<RaceResult[][]> => {
    const releaseAt = Date.now() + RELEASE_DELAY_MS;
    return Promise.all(
      workers.map((worker, index) => {
        const reply = nextMessage(worker);
        worker.send({ releaseAt, bookings: lists[index]! } satisfies RaceJob);
        return reply as Promise<RaceResult[]>;
      }),
    );
  };
}

suite('Stay correct under concurrent requests', () => {
  test('Requests race for the last slot', { timeout: 60_000 }, async (t) => {
    const path = tempDatabasePath(t);
    const db = openTestDatabase(t, path);
    db.exec(`
      INSERT INTO qualifications VALUES (1, 'General');
      INSERT INTO service_types VALUES (1, 'One hour', 60, 1);
      INSERT INTO customers VALUES (1, 'Customer');
    `);
    addDealership(db, { id: 1, bays: [1], technicians: { 1: [1] } });
    for (let vehicle = 1; vehicle <= WORKERS; vehicle++) {
      db.prepare('INSERT INTO vehicles VALUES (?, 1, ?)').run(vehicle, `V${vehicle}`);
    }
    const race = await startWorkers(t, path);

    for (let round = 0; round < 20; round++) {
      // Each round competes for the same time on a different day.
      const startTime = new Date(Date.UTC(2027, 1, 1 + round, 9)).toISOString();
      const results = await race(
        Array.from({ length: WORKERS }, (_, index) => [
          { customerId: 1, vehicleId: index + 1, serviceTypeId: 1, dealershipId: 1, startTime },
        ]),
      );
      assert.deepEqual(
        results.map(([result]) => result!.status).sort(),
        [201, ...Array<number>(WORKERS - 1).fill(409)],
        `round ${round + 1}: ${JSON.stringify(results)}`,
      );
      assert.equal(countAppointments(db), round + 1);
    }
  });

  test('Partly overlapping bookings under load; Conflicts are genuine', {
    timeout: 120_000,
  }, async (t) => {
    const path = tempDatabasePath(t);
    const db = openTestDatabase(t, path);
    addRandomBookingReferences(db);
    const race = await startWorkers(t, path);
    const confirmed: any[] = [];

    for (let round = 0; round < 10; round++) {
      const date = new Date(Date.UTC(2027, 1, 1 + round)).toISOString().slice(0, 10);
      // The lists are the same in every run. Only the timing differs.
      const lists = await fc.sample(
        fc.array(randomBooking(date), { minLength: 20, maxLength: 20 }),
        { seed: round, numRuns: WORKERS },
      );
      const outcomes = (await race(lists)).flatMap((results, worker) =>
        results.map((result, index) => ({ booking: lists[worker]![index]!, ...result })),
      );
      const label = `round ${round + 1}`;
      assert.equal(outcomes.length, WORKERS * 20);

      // A 500 would mean that a trigger or a stale read stopped the booking.
      const unexpected = outcomes.filter(({ status }) => status !== 201 && status !== 409);
      assert.deepEqual(unexpected, [], label);
      assert.deepEqual(findOverlaps(db), [], label);

      const accepted = outcomes.filter(({ status }) => status === 201);
      const refused = outcomes.filter(({ status }) => status === 409);
      assert.ok(accepted.length > 0 && refused.length > 0, `${label} had no contention`);

      confirmed.push(...accepted.map(({ body }) => body));
      confirmed.sort((a, b) => a.id - b.id);
      assert.deepEqual(readAppointments(db), confirmed, label);

      for (const { booking, body } of refused) {
        assert.ok(
          isGenuineConflict(confirmed, booking, body.error.code),
          `${label}: ${body.error.code} for ${JSON.stringify(booking)}`,
        );
      }
    }
  });
});

/** Reads every appointment in the shape that the API returns. */
function readAppointments(db: DatabaseSync): unknown[] {
  return db
    .prepare('SELECT * FROM appointments ORDER BY id')
    .all()
    .map((row) => ({
      id: row['id'],
      status: row['status'],
      customerId: row['customer_id'],
      vehicleId: row['vehicle_id'],
      serviceTypeId: row['service_type_id'],
      dealershipId: row['dealership_id'],
      serviceBayId: row['service_bay_id'],
      technicianId: row['technician_id'],
      startTime: new Date(Number(row['start_at'])).toISOString(),
      endTime: new Date(Number(row['end_at'])).toISOString(),
      createdAt: new Date(Number(row['created_at'])).toISOString(),
    }));
}

/**
 * Whether the appointments justify the refusal. Appointments are never removed,
 * so a conflict that was real when it was reported can still be found.
 */
function isGenuineConflict(appointments: any[], booking: RandomBooking, code: string): boolean {
  const service = SERVICES.find(({ id }) => id === booking.serviceTypeId)!;
  const dealership = DEALERSHIPS.find(({ id }) => id === booking.dealershipId)!;
  const start = Date.parse(booking.startTime);
  const end = start + service.minutes * 60_000;
  const atSameTime = appointments.filter(
    ({ startTime, endTime }) => Date.parse(startTime) < end && Date.parse(endTime) > start,
  );
  switch (code) {
    case 'VEHICLE_ALREADY_BOOKED':
      return atSameTime.some(({ vehicleId }) => vehicleId === booking.vehicleId);
    case 'NO_BAY_AVAILABLE':
      return dealership.bays.every((bay) =>
        atSameTime.some(({ serviceBayId }) => serviceBayId === bay),
      );
    case 'NO_TECHNICIAN_AVAILABLE':
      return Object.entries(dealership.technicians)
        .filter(([, qualifications]) => qualifications.includes(service.qualification))
        .every(([id]) => atSameTime.some(({ technicianId }) => technicianId === Number(id)));
    default:
      return false;
  }
}
