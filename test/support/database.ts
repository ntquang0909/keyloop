import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import { openDatabase } from '../../src/db/connection.ts';
import { applySchema } from '../../src/db/schema.ts';

/** Returns a path to a database file that does not exist yet. */
export function tempDatabasePath(t: Pick<TestContext, 'after'>): string {
  const directory = mkdtempSync(join(tmpdir(), 'scheduler-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'test.db');
}

export function openTestDatabase(
  t: Pick<TestContext, 'after'>,
  path = tempDatabasePath(t),
  busyTimeoutMs = 2000,
): DatabaseSync {
  const db = openDatabase(path, busyTimeoutMs);
  t.after(() => {
    if (db.isOpen) db.close();
  });
  applySchema(db);
  return db;
}

export const QUALIFICATION = { general: 1, electric: 2 } as const;

export const SERVICE = {
  thirtyMinutes: 1,
  oneHour: 2,
  ninetyMinutes: 3,
  twoHours: 4,
  electricOneHour: 5,
} as const;

/** Vehicles 1 to 3 belong to customer 1, and vehicle 4 to customer 2. */
export function addSharedReferences(db: DatabaseSync): void {
  db.exec(`
    INSERT INTO qualifications (id, name) VALUES (1, 'General'), (2, 'Electric');
    INSERT INTO service_types (id, name, duration_minutes, required_qualification_id) VALUES
      (1, 'Thirty minutes', 30, 1),
      (2, 'One hour', 60, 1),
      (3, 'Ninety minutes', 90, 1),
      (4, 'Two hours', 120, 1),
      (5, 'Electric one hour', 60, 2);
    INSERT INTO customers (id, name) VALUES (1, 'Customer 1'), (2, 'Customer 2');
    INSERT INTO vehicles (id, customer_id, registration) VALUES
      (1, 1, 'V1'), (2, 1, 'V2'), (3, 1, 'V3'), (4, 2, 'V4');
  `);
}

export interface DealershipOptions {
  id: number;
  timezone?: string;
  /** Minutes from midnight, applied to every day in `openDays`. */
  opensAt?: number;
  closesAt?: number;
  openDays?: number[];
  bays?: number[];
  /** Technician ID to the qualifications that technician holds. */
  technicians?: Record<number, number[]>;
}

/** Adds a dealership; by default it is open 08:00-18:00 UTC every day. */
export function addDealership(db: DatabaseSync, options: DealershipOptions): void {
  const {
    id,
    timezone = 'UTC',
    opensAt = 8 * 60,
    closesAt = 18 * 60,
    openDays = [1, 2, 3, 4, 5, 6, 7],
    bays = [],
    technicians = {},
  } = options;
  db.prepare('INSERT INTO dealerships (id, name, timezone) VALUES (?, ?, ?)').run(
    id,
    `Dealership ${id}`,
    timezone,
  );
  for (const day of openDays) {
    db.prepare('INSERT INTO opening_hours VALUES (?, ?, ?, ?)').run(id, day, opensAt, closesAt);
  }
  for (const bay of bays) {
    db.prepare('INSERT INTO service_bays VALUES (?, ?, ?)').run(bay, id, `Bay ${bay}`);
  }
  for (const [technician, qualifications] of Object.entries(technicians)) {
    db.prepare('INSERT INTO technicians VALUES (?, ?, ?)').run(
      Number(technician),
      id,
      `Technician ${technician}`,
    );
    for (const qualification of qualifications) {
      db.prepare('INSERT INTO technician_qualifications VALUES (?, ?)').run(
        Number(technician),
        qualification,
      );
    }
  }
}

export interface AppointmentRow {
  dealershipId?: number;
  vehicleId: number;
  serviceBayId: number;
  technicianId: number;
  start: string;
  end: string;
}

/** Writes an appointment directly with SQL, bypassing the booking service. */
export function insertAppointment(db: DatabaseSync, row: AppointmentRow): number {
  const result = db
    .prepare(
      `INSERT INTO appointments
         (status, customer_id, vehicle_id, service_type_id, dealership_id,
          service_bay_id, technician_id, start_at, end_at, created_at)
       VALUES ('CONFIRMED', 1, ?, 2, ?, ?, ?, ?, ?, 0)`,
    )
    .run(
      row.vehicleId,
      row.dealershipId ?? 1,
      row.serviceBayId,
      row.technicianId,
      Date.parse(row.start),
      Date.parse(row.end),
    );
  return Number(result.lastInsertRowid);
}

export function countAppointments(db: DatabaseSync): number {
  return Number(db.prepare('SELECT count(*) AS total FROM appointments').get()?.['total']);
}
