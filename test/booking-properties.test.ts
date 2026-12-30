import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { countAppointments, openTestDatabase } from './support/database.ts';
import { startApi } from './support/http.ts';
import { findOverlaps } from './support/overlaps.ts';
import {
  addRandomBookingReferences,
  DEALERSHIPS,
  randomBooking,
  SERVICES,
  type RandomBooking,
} from './support/random-bookings.ts';

const RUNS = 150;
const BOOKING_SEQUENCES = fc.array(randomBooking('2027-01-15'), {
  minLength: 1,
  maxLength: 30,
  size: 'max',
});

/** Replays a reported failure when `FC_SEED`, and optionally `FC_PATH`, are set. */
function replayOptions(env: NodeJS.ProcessEnv): fc.Parameters<[RandomBooking[]]> {
  const { FC_SEED: seed, FC_PATH: path } = env;
  return {
    ...(seed === undefined ? {} : { seed: Number(seed) }),
    ...(path === undefined ? {} : { path }),
  };
}

type Expected = { serviceBayId: number; technicianId: number } | { code: string };

/**
 * Predicts each result by brute force from the bookings accepted so far. It
 * shares no code with `src/`, because reusing the queries would hide their bugs.
 */
function createModel() {
  const accepted: {
    vehicleId: number;
    serviceBayId: number;
    technicianId: number;
    /** Each minute that the appointment occupies. */
    minutes: Set<number>;
  }[] = [];

  return (booking: RandomBooking): Expected => {
    const service = SERVICES.find(({ id }) => id === booking.serviceTypeId)!;
    const dealership = DEALERSHIPS.find(({ id }) => id === booking.dealershipId)!;
    const start = Date.parse(booking.startTime) / 60_000;
    const minutes = new Set(Array.from({ length: service.minutes }, (_, index) => start + index));
    const atSameTime = accepted.filter((other) => !other.minutes.isDisjointFrom(minutes));

    if (atSameTime.some((other) => other.vehicleId === booking.vehicleId)) {
      return { code: 'VEHICLE_ALREADY_BOOKED' };
    }
    const [serviceBayId] = dealership.bays
      .filter((bay) => atSameTime.every((other) => other.serviceBayId !== bay))
      .sort((a, b) => a - b);
    if (serviceBayId === undefined) return { code: 'NO_BAY_AVAILABLE' };
    const [technicianId] = Object.entries(dealership.technicians)
      .filter(([, qualifications]) => qualifications.includes(service.qualification))
      .map(([id]) => Number(id))
      .filter((id) => atSameTime.every((other) => other.technicianId !== id))
      .sort((a, b) => a - b);
    if (technicianId === undefined) return { code: 'NO_TECHNICIAN_AVAILABLE' };

    accepted.push({ vehicleId: booking.vehicleId, serviceBayId, technicianId, minutes });
    return { serviceBayId, technicianId };
  };
}

test('random booking sequences match an independent model', { timeout: 120_000 }, async (t) => {
  const db = openTestDatabase(t);
  addRandomBookingReferences(db);
  const api = await startApi(t, db);
  const seen = new Set<string>();

  const property = fc.asyncProperty(BOOKING_SEQUENCES, async (bookings) => {
    db.exec('DELETE FROM appointments');
    const predict = createModel();
    let confirmed = 0;
    for (const [index, booking] of bookings.entries()) {
      const expected = predict(booking);
      const { status, body } = await api.post('/appointments', booking);
      const actual =
        status === 201
          ? { serviceBayId: body.serviceBayId, technicianId: body.technicianId }
          : { code: body.error.code };
      assert.deepEqual(actual, expected, `booking ${index + 1} of ${bookings.length}`);
      assert.equal(status, 'code' in expected ? 409 : 201);
      if (status === 201) confirmed++;
      seen.add('code' in expected ? expected.code : 'CONFIRMED');
    }
    assert.deepEqual(findOverlaps(db), []);
    assert.equal(countAppointments(db), confirmed);
  });

  const options = replayOptions(process.env);
  await fc.assert(property, { numRuns: RUNS, ...options });

  // A replay may cover a single short sequence, so it need not reach them all.
  if (options.seed === undefined) {
    assert.deepEqual([...seen].sort(), [
      'CONFIRMED',
      'NO_BAY_AVAILABLE',
      'NO_TECHNICIAN_AVAILABLE',
      'VEHICLE_ALREADY_BOOKED',
    ]);
  }
});

test('a fixed seed replays the same sequences', async () => {
  const record = async (env: NodeJS.ProcessEnv) => {
    const sequences: RandomBooking[][] = [];
    const property = fc.asyncProperty(BOOKING_SEQUENCES, async (bookings) => {
      sequences.push(bookings);
    });
    await fc.assert(property, { numRuns: 20, ...replayOptions(env) });
    return sequences;
  };
  const first = await record({ FC_SEED: '42' });
  assert.deepEqual(await record({ FC_SEED: '42' }), first);
  assert.notDeepEqual(await record({ FC_SEED: '43' }), first);
  // A path selects one sequence from those of its seed.
  assert.deepEqual((await record({ FC_SEED: '42', FC_PATH: '7' }))[0], first[7]);
});
