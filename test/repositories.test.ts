import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  createAppointmentRepository,
  type Slot,
} from '../src/repositories/appointment-repository.ts';
import { createReferenceRepository } from '../src/repositories/reference-repository.ts';
import {
  addDealership,
  addSharedReferences,
  insertAppointment,
  openTestDatabase,
  QUALIFICATION,
} from './support/database.ts';

const at = (time: string): string => `2027-01-15T${time}:00Z`;
const slot = (start: string, end: string): Slot => ({
  startAt: Date.parse(at(start)),
  endAt: Date.parse(at(end)),
});

const BOOKED = slot('10:00', '11:00');
const OVERLAPPING = {
  identical: BOOKED,
  'partial at the start': slot('09:30', '10:01'),
  'partial at the end': slot('10:59', '11:30'),
  enclosing: slot('09:00', '12:00'),
  enclosed: slot('10:15', '10:45'),
};
const ADJACENT = { before: slot('09:00', '10:00'), after: slot('11:00', '12:00') };

/** Vehicle 1, bay 1 and technician 1 at dealership 1 are booked 10:00-11:00. */
function setUp(t: TestContext) {
  const db = openTestDatabase(t);
  addSharedReferences(db);
  addDealership(db, {
    id: 1,
    timezone: 'Europe/London',
    openDays: [1, 6],
    bays: [2, 1],
    technicians: { 1: [QUALIFICATION.general], 2: [QUALIFICATION.general] },
  });
  addDealership(db, {
    id: 2,
    bays: [3],
    technicians: { 3: [QUALIFICATION.general, QUALIFICATION.electric] },
  });
  insertAppointment(db, {
    vehicleId: 1,
    serviceBayId: 1,
    technicianId: 1,
    start: at('10:00'),
    end: at('11:00'),
  });
  return db;
}

test('references are found by ID', (t) => {
  const references = createReferenceRepository(setUp(t));
  assert.equal(references.customerExists(1), true);
  assert.equal(references.customerExists(9), false);
  assert.deepEqual({ ...references.findVehicle(4) }, { id: 4, customerId: 2 });
  assert.equal(references.findVehicle(9), undefined);
  assert.deepEqual(
    { ...references.findServiceType(5) },
    { id: 5, durationMinutes: 60, requiredQualificationId: QUALIFICATION.electric },
  );
  assert.equal(references.findServiceType(9), undefined);
  const dealership = references.findDealership(1);
  assert.equal(dealership?.timezone, 'Europe/London');
  assert.deepEqual(
    dealership.openingHours.map((hours) => ({ ...hours })),
    [
      { dayOfWeek: 1, opensAt: 480, closesAt: 1080 },
      { dayOfWeek: 6, opensAt: 480, closesAt: 1080 },
    ],
  );
  assert.equal(references.findDealership(9), undefined);
});

for (const [name, overlapping] of Object.entries(OVERLAPPING)) {
  test(`booked resources are not free for ${name} overlap`, (t) => {
    const appointments = createAppointmentRepository(setUp(t));
    assert.equal(appointments.isVehicleBooked(1, overlapping), true);
    assert.equal(appointments.findFreeBay(1, overlapping), 2);
    assert.equal(appointments.findFreeTechnician(1, QUALIFICATION.general, overlapping), 2);
  });
}

for (const [name, adjacent] of Object.entries(ADJACENT)) {
  test(`booked resources are free immediately ${name} their appointment`, (t) => {
    const appointments = createAppointmentRepository(setUp(t));
    assert.equal(appointments.isVehicleBooked(1, adjacent), false);
    assert.equal(appointments.findFreeBay(1, adjacent), 1);
    assert.equal(appointments.findFreeTechnician(1, QUALIFICATION.general, adjacent), 1);
  });
}

test('only technicians with the qualification at the dealership are found', (t) => {
  const appointments = createAppointmentRepository(setUp(t));
  assert.equal(appointments.findFreeTechnician(1, QUALIFICATION.electric, BOOKED), undefined);
  assert.equal(appointments.findFreeTechnician(2, QUALIFICATION.electric, BOOKED), 3);
});

test("another dealership's free bay is not offered", (t) => {
  const db = setUp(t);
  insertAppointment(db, {
    vehicleId: 2,
    serviceBayId: 2,
    technicianId: 2,
    start: at('10:00'),
    end: at('11:00'),
  });
  const appointments = createAppointmentRepository(db);
  assert.equal(appointments.findFreeBay(1, BOOKED), undefined);
  assert.equal(appointments.findFreeBay(2, BOOKED), 3);
});

test('a saved appointment can be read back', (t) => {
  const appointments = createAppointmentRepository(setUp(t));
  const saved = appointments.insert({
    status: 'CONFIRMED',
    customerId: 1,
    vehicleId: 2,
    serviceTypeId: 2,
    dealershipId: 1,
    serviceBayId: 2,
    technicianId: 2,
    ...BOOKED,
    createdAt: 5,
  });
  assert.deepEqual({ ...appointments.findById(saved.id) }, saved);
  assert.equal(appointments.findById(saved.id + 1), undefined);
});
