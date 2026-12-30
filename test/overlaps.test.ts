import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  addDealership,
  addSharedReferences,
  insertAppointment,
  openTestDatabase,
} from './support/database.ts';
import { findOverlaps } from './support/overlaps.ts';

const at = (time: string): string => `2027-01-15T${time}:00Z`;

/** Drops the triggers, which would otherwise refuse the conflicts. */
function setUp(t: TestContext) {
  const db = openTestDatabase(t);
  addSharedReferences(db);
  addDealership(db, { id: 1, bays: [1, 2], technicians: { 1: [1], 2: [1] } });
  for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger'").all()) {
    db.exec(`DROP TRIGGER ${String(name)}`);
  }
  const ids = { vehicleId: 1, serviceBayId: 1, technicianId: 1 };
  insertAppointment(db, { ...ids, start: at('10:00'), end: at('11:00') });
  return db;
}

for (const { resource, ...ids } of [
  { resource: 'bay', vehicleId: 2, serviceBayId: 1, technicianId: 2 },
  { resource: 'technician', vehicleId: 2, serviceBayId: 2, technicianId: 1 },
  { resource: 'vehicle', vehicleId: 1, serviceBayId: 2, technicianId: 2 },
]) {
  test(`the overlap check reports a ${resource} conflict`, (t) => {
    for (const [start, end] of [
      ['10:00', '11:00'],
      ['10:59', '11:30'],
      ['09:00', '12:00'],
      ['10:15', '10:45'],
    ] as const) {
      const db = setUp(t);
      insertAppointment(db, { ...ids, start: at(start), end: at(end) });
      assert.deepEqual(findOverlaps(db), [{ resource, resourceId: 1, firstId: 1, secondId: 2 }]);
    }
  });

  test(`the overlap check accepts back-to-back rows for one ${resource}`, (t) => {
    const db = setUp(t);
    insertAppointment(db, { ...ids, start: at('09:00'), end: at('10:00') });
    insertAppointment(db, { ...ids, start: at('11:00'), end: at('12:00') });
    assert.deepEqual(findOverlaps(db), []);
  });
}
