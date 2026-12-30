import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/connection.ts';
import { applySchema } from './db/schema.ts';
import { inImmediateTransaction } from './db/transaction.ts';
import { describeError, log } from './logger.ts';

const hour = (hours: number): number => hours * 60;

/** Demo rows by table, parents first. The README documents these IDs. */
const DEMO_DATA: { table: string; columns: string[]; rows: SQLInputValue[][] }[] = [
  {
    table: 'qualifications',
    columns: ['id', 'name'],
    rows: [
      [1, 'General maintenance'],
      [2, 'Electric vehicles'],
    ],
  },
  {
    table: 'service_types',
    columns: ['id', 'name', 'duration_minutes', 'required_qualification_id'],
    rows: [
      [1, 'Oil change', 30, 1],
      [2, 'Full service', 120, 1],
      [3, 'Battery health check', 60, 2],
    ],
  },
  {
    table: 'dealerships',
    columns: ['id', 'name', 'timezone'],
    rows: [
      [1, 'London', 'Europe/London'],
      [2, 'New York', 'America/New_York'],
    ],
  },
  {
    table: 'opening_hours',
    columns: ['dealership_id', 'day_of_week', 'opens_at', 'closes_at'],
    rows: [
      ...[1, 2, 3, 4, 5].map((day) => [1, day, hour(8), hour(18)]),
      [1, 6, hour(9), hour(13)],
      ...[1, 2, 3, 4, 5, 6].map((day) => [2, day, hour(8), hour(17)]),
    ],
  },
  {
    table: 'service_bays',
    columns: ['id', 'dealership_id', 'name'],
    rows: [
      [1, 1, 'London bay 1'],
      [2, 1, 'London bay 2'],
      [3, 2, 'New York bay 1'],
    ],
  },
  {
    table: 'technicians',
    columns: ['id', 'dealership_id', 'name'],
    rows: [
      [1, 1, 'Demo technician 1'],
      [2, 1, 'Demo technician 2'],
      [3, 2, 'Demo technician 3'],
    ],
  },
  {
    table: 'technician_qualifications',
    columns: ['technician_id', 'qualification_id'],
    rows: [
      [1, 1],
      [2, 1],
      [2, 2],
      [3, 1],
      [3, 2],
    ],
  },
  {
    table: 'customers',
    columns: ['id', 'name'],
    rows: [
      [1, 'Demo customer 1'],
      [2, 'Demo customer 2'],
    ],
  },
  {
    table: 'vehicles',
    columns: ['id', 'customer_id', 'registration'],
    rows: [
      [1, 1, 'DEMO-001'],
      [2, 1, 'DEMO-002'],
      [3, 2, 'DEMO-003'],
    ],
  },
];

/** Adds the demo rows that are missing and returns how many were added. */
function insertDemoData(db: DatabaseSync): number {
  return inImmediateTransaction(db, () => {
    let added = 0;
    for (const { table, columns, rows } of DEMO_DATA) {
      const insert = db.prepare(`
        INSERT INTO ${table} (${columns.join(', ')})
        VALUES (${columns.map(() => '?').join(', ')})
        ON CONFLICT DO NOTHING`);
      for (const row of rows) added += Number(insert.run(...row).changes);
    }
    return added;
  });
}

try {
  const config = loadConfig(process.env);
  const db = openDatabase(config.databasePath, config.busyTimeoutMs);
  try {
    applySchema(db);
    const rowsAdded = insertDemoData(db);
    log('info', 'demo data loaded', { databasePath: config.databasePath, rowsAdded });
  } finally {
    db.close();
  }
} catch (error) {
  log('error', 'seeding failed', describeError(error));
  process.exitCode = 1;
}
