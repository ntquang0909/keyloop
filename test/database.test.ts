import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase } from '../src/db/connection.ts';
import { applySchema } from '../src/db/schema.ts';
import { inImmediateTransaction } from '../src/db/transaction.ts';
import {
  addDealership,
  addSharedReferences,
  countAppointments,
  insertAppointment,
  openTestDatabase,
  tempDatabasePath,
} from './support/database.ts';

const NINE_TO_TEN = { start: '2027-01-15T09:00:00Z', end: '2027-01-15T10:00:00Z' };

test('connections use WAL, foreign keys and the configured busy timeout', (t) => {
  const db = openTestDatabase(t, tempDatabasePath(t), 1234);
  assert.equal(db.prepare('PRAGMA journal_mode').get()?.['journal_mode'], 'wal');
  assert.equal(db.prepare('PRAGMA foreign_keys').get()?.['foreign_keys'], 1);
  assert.equal(db.prepare('PRAGMA busy_timeout').get()?.['timeout'], 1234);
});

test('a transaction commits on success and returns the result', (t) => {
  const path = tempDatabasePath(t);
  const db = openTestDatabase(t, path);
  const result = inImmediateTransaction(db, () => {
    db.exec("INSERT INTO customers VALUES (1, 'Ada')");
    return 'done';
  });
  assert.equal(result, 'done');

  const other = openTestDatabase(t, path);
  assert.equal(other.prepare('SELECT name FROM customers').get()?.['name'], 'Ada');
});

test('a transaction rolls back on error and leaves the connection usable', (t) => {
  const db = openTestDatabase(t);
  const failure = new Error('stop');
  assert.throws(
    () =>
      inImmediateTransaction(db, () => {
        db.exec("INSERT INTO customers VALUES (1, 'Ada')");
        throw failure;
      }),
    failure,
  );
  assert.equal(db.prepare('SELECT * FROM customers').get(), undefined);
  inImmediateTransaction(db, () => db.exec("INSERT INTO customers VALUES (2, 'Bo')"));
  assert.equal(db.prepare('SELECT id FROM customers').get()?.['id'], 2);
});

test('a transaction holds the write lock before its first write', (t) => {
  const path = tempDatabasePath(t);
  const db = openTestDatabase(t, path);
  const other = openTestDatabase(t, path, 0);
  inImmediateTransaction(db, () => {
    assert.throws(() => other.exec('BEGIN IMMEDIATE'), /database is locked/);
  });
});

test('the schema applies to a new file and reapplies without losing data', (t) => {
  const path = tempDatabasePath(t);
  const db = openDatabase(path, 2000);
  t.after(() => db.close());
  applySchema(db);
  assert.equal(db.prepare('PRAGMA user_version').get()?.['user_version'], 1);

  db.exec("INSERT INTO customers VALUES (1, 'Ada')");
  applySchema(db);
  assert.equal(db.prepare('SELECT name FROM customers').get()?.['name'], 'Ada');
});

test('an unknown schema version is refused', (t) => {
  const db = openTestDatabase(t);
  db.exec('PRAGMA user_version = 99');
  assert.throws(() => applySchema(db), /version 99 is not supported/);
});

test('appointments cannot use a bay or technician from another dealership', (t) => {
  const db = openTestDatabase(t);
  addSharedReferences(db);
  addDealership(db, { id: 1, bays: [1], technicians: { 1: [1] } });
  addDealership(db, { id: 2, bays: [2], technicians: { 2: [1] } });

  const own = { vehicleId: 1, serviceBayId: 1, technicianId: 1, ...NINE_TO_TEN };
  assert.throws(() => insertAppointment(db, { ...own, serviceBayId: 2 }), /FOREIGN KEY/);
  assert.throws(() => insertAppointment(db, { ...own, technicianId: 2 }), /FOREIGN KEY/);
  assert.equal(countAppointments(db), 0);
  insertAppointment(db, own);
});

test('an appointment must end after it starts', (t) => {
  const db = openTestDatabase(t);
  addSharedReferences(db);
  addDealership(db, { id: 1, bays: [1], technicians: { 1: [1] } });
  assert.throws(
    () =>
      insertAppointment(db, {
        vehicleId: 1,
        serviceBayId: 1,
        technicianId: 1,
        start: NINE_TO_TEN.start,
        end: NINE_TO_TEN.start,
      }),
    /CHECK/,
  );
});
