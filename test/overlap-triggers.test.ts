import assert from 'node:assert/strict';
import { suite, test, type TestContext } from 'node:test';
import {
  addDealership,
  addSharedReferences,
  countAppointments,
  insertAppointment,
  openTestDatabase,
} from './support/database.ts';

const at = (time: string): string => `2027-01-15T${time}:00Z`;

const EXISTING = {
  vehicleId: 1,
  serviceBayId: 1,
  technicianId: 1,
  start: at('10:00'),
  end: at('11:00'),
};

// Each case shares only the named resource with the existing appointment.
const RESOURCES = [
  { resource: 'bay', vehicleId: 2, serviceBayId: 1, technicianId: 2 },
  { resource: 'technician', vehicleId: 2, serviceBayId: 2, technicianId: 1 },
  { resource: 'vehicle', vehicleId: 1, serviceBayId: 2, technicianId: 2 },
];

const OVERLAPS = [
  { name: 'identical', start: at('10:00'), end: at('11:00') },
  { name: 'partial at the start', start: at('09:30'), end: at('10:01') },
  { name: 'partial at the end', start: at('10:59'), end: at('11:30') },
  { name: 'enclosing', start: at('09:00'), end: at('12:00') },
  { name: 'enclosed', start: at('10:15'), end: at('10:45') },
];

function setUp(t: TestContext) {
  const db = openTestDatabase(t);
  addSharedReferences(db);
  addDealership(db, { id: 1, bays: [1, 2], technicians: { 1: [1], 2: [1] } });
  insertAppointment(db, EXISTING);
  return db;
}

for (const { resource, ...ids } of RESOURCES) {
  suite(`${resource} overlap triggers`, () => {
    const aborted = { message: `overlapping appointment for ${resource}` };

    for (const { name, start, end } of OVERLAPS) {
      test(`abort an insert with ${name} overlap`, (t) => {
        const db = setUp(t);
        assert.throws(() => insertAppointment(db, { ...ids, start, end }), aborted);
        assert.equal(countAppointments(db), 1);
      });

      test(`abort an update to ${name} overlap`, (t) => {
        const db = setUp(t);
        const id = insertAppointment(db, { ...ids, start: at('14:00'), end: at('15:00') });
        const move = db.prepare('UPDATE appointments SET start_at = ?, end_at = ? WHERE id = ?');
        assert.throws(() => move.run(Date.parse(start), Date.parse(end), id), aborted);
      });
    }

    test('allow back-to-back rows on insert and update', (t) => {
      const db = setUp(t);
      insertAppointment(db, { ...ids, start: at('09:00'), end: at('10:00') });
      const id = insertAppointment(db, { ...ids, start: at('14:00'), end: at('15:00') });
      db.prepare('UPDATE appointments SET start_at = ?, end_at = ? WHERE id = ?').run(
        Date.parse(at('11:00')),
        Date.parse(at('12:00')),
        id,
      );
      assert.equal(countAppointments(db), 3);
    });
  });
}

test('an update may overlap the row it replaces', (t) => {
  const db = setUp(t);
  db.prepare('UPDATE appointments SET end_at = ?').run(Date.parse(at('11:30')));
});

test('appointments that share no resource may overlap', (t) => {
  const db = setUp(t);
  insertAppointment(db, { ...EXISTING, vehicleId: 2, serviceBayId: 2, technicianId: 2 });
  assert.equal(countAppointments(db), 2);
});
