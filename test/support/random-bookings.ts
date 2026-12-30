import type { DatabaseSync } from 'node:sqlite';
import * as fc from 'fast-check';
import { addDealership, addSharedReferences, SERVICE } from './database.ts';

/** Dealership 1 runs out of technicians first, and dealership 2 runs out of bays first. */
export const DEALERSHIPS: {
  id: number;
  bays: number[];
  technicians: Record<number, number[]>;
}[] = [
  { id: 1, bays: [1, 2, 3], technicians: { 1: [1], 2: [1, 2] } },
  { id: 2, bays: [4], technicians: { 3: [2], 4: [1, 2] } },
];

export const VEHICLE_COUNT = 8;
const OPENS_AT_HOUR = 8;
const MINUTES_OPEN = 10 * 60;
const GRID_MINUTES = 15;

// Written out again, rather than read from the database, to stay independent.
export const SERVICES = [
  { id: SERVICE.thirtyMinutes, minutes: 30, qualification: 1 },
  { id: SERVICE.oneHour, minutes: 60, qualification: 1 },
  { id: SERVICE.ninetyMinutes, minutes: 90, qualification: 1 },
  { id: SERVICE.twoHours, minutes: 120, qualification: 1 },
  { id: SERVICE.electricOneHour, minutes: 60, qualification: 2 },
];

export function addRandomBookingReferences(db: DatabaseSync): void {
  addSharedReferences(db);
  for (const dealership of DEALERSHIPS) addDealership(db, dealership);
  for (let id = 5; id <= VEHICLE_COUNT; id++) {
    db.prepare('INSERT INTO vehicles VALUES (?, 1, ?)').run(id, `V${id}`);
  }
}

export interface RandomBooking {
  customerId: number;
  vehicleId: number;
  serviceTypeId: number;
  dealershipId: number;
  startTime: string;
}

/**
 * Bookings that break no rule, so each one is either confirmed or a conflict.
 * They start on a 15-minute grid within one day, which makes overlapping,
 * enclosing and back-to-back bookings all common.
 */
export function randomBooking(date: string): fc.Arbitrary<RandomBooking> {
  return fc
    .record({
      vehicleId: fc.integer({ min: 1, max: VEHICLE_COUNT }),
      service: fc.constantFrom(...SERVICES),
      dealershipId: fc.constantFrom(...DEALERSHIPS.map(({ id }) => id)),
    })
    .chain(({ vehicleId, service, dealershipId }) =>
      fc.integer({ min: 0, max: (MINUTES_OPEN - service.minutes) / GRID_MINUTES }).map((slot) => {
        const minutes = OPENS_AT_HOUR * 60 + slot * GRID_MINUTES;
        const time = [Math.floor(minutes / 60), minutes % 60]
          .map((part) => String(part).padStart(2, '0'))
          .join(':');
        return {
          customerId: vehicleId === 4 ? 2 : 1,
          vehicleId,
          serviceTypeId: service.id,
          dealershipId,
          startTime: `${date}T${time}:00Z`,
        };
      }),
    );
}
