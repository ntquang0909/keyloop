import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { ErrorCode } from '../src/errors.ts';
import { createBookingService, type BookingRequest } from '../src/services/booking-service.ts';
import {
  addDealership,
  addSharedReferences,
  countAppointments,
  openTestDatabase,
  SERVICE,
} from './support/database.ts';

const NOW = Date.parse('2027-01-01T00:00:00Z');

/** One bay and one technician, so a single booking fills the dealership. */
function setUp(t: TestContext) {
  const db = openTestDatabase(t);
  addSharedReferences(db);
  addDealership(db, { id: 1, bays: [1], technicians: { 1: [1] } });
  return { db, service: createBookingService(db, () => NOW) };
}

const VALID: BookingRequest = {
  customerId: 1,
  vehicleId: 1,
  serviceTypeId: SERVICE.oneHour,
  dealershipId: 1,
  startAt: Date.parse('2027-01-15T09:00:00Z'),
};

test('a booking is saved with its end time, resources and creation time', (t) => {
  const { service } = setUp(t);
  const appointment = service.book(VALID);
  assert.deepEqual(appointment, {
    id: appointment.id,
    status: 'CONFIRMED',
    ...VALID,
    serviceBayId: 1,
    technicianId: 1,
    endAt: Date.parse('2027-01-15T10:00:00Z'),
    createdAt: NOW,
  });
  assert.deepEqual({ ...service.getAppointment(appointment.id) }, appointment);
});

/**
 * Each step fixes only the problem that was just reported, so every rejected
 * request still has all of the later problems too.
 */
test('problems are reported in the documented order and leave no row', (t) => {
  const { db, service } = setUp(t);
  service.book(VALID); // Fills the only bay and technician, and books vehicle 1.

  const request: BookingRequest = {
    customerId: 99,
    vehicleId: 99,
    serviceTypeId: 99,
    dealershipId: 99,
    startAt: NOW, // Not in the future, and midnight is outside opening hours.
  };
  const steps: [ErrorCode, Partial<BookingRequest>][] = [
    ['CUSTOMER_NOT_FOUND', { customerId: 2 }],
    ['VEHICLE_NOT_FOUND', { vehicleId: 1 }],
    ['SERVICE_TYPE_NOT_FOUND', { serviceTypeId: SERVICE.electricOneHour }],
    ['DEALERSHIP_NOT_FOUND', { dealershipId: 1 }],
    ['VEHICLE_NOT_OWNED_BY_CUSTOMER', { customerId: 1 }],
    ['START_TIME_NOT_IN_FUTURE', { startAt: Date.parse('2027-01-15T07:30:00Z') }],
    ['OUTSIDE_OPENING_HOURS', { startAt: VALID.startAt }],
    ['VEHICLE_ALREADY_BOOKED', { vehicleId: 2 }],
    ['NO_BAY_AVAILABLE', {}],
  ];
  for (const [code, fix] of steps) {
    assert.throws(() => service.book(request), { code });
    assert.equal(countAppointments(db), 1);
    Object.assign(request, fix);
  }

  db.exec("INSERT INTO service_bays VALUES (2, 1, 'Bay 2')");
  assert.throws(() => service.book(request), { code: 'NO_TECHNICIAN_AVAILABLE' });
  assert.equal(countAppointments(db), 1);
});
