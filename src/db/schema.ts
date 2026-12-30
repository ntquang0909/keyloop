import type { DatabaseSync } from 'node:sqlite';
import { inImmediateTransaction } from './transaction.ts';

const SCHEMA_VERSION = 1;

const TABLES = `
  CREATE TABLE customers (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL
  ) STRICT;

  CREATE TABLE vehicles (
    id           INTEGER PRIMARY KEY,
    customer_id  INTEGER NOT NULL REFERENCES customers (id),
    registration TEXT NOT NULL
  ) STRICT;

  CREATE TABLE qualifications (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL
  ) STRICT;

  CREATE TABLE service_types (
    id                        INTEGER PRIMARY KEY,
    name                      TEXT NOT NULL,
    duration_minutes          INTEGER NOT NULL CHECK (duration_minutes > 0),
    required_qualification_id INTEGER NOT NULL REFERENCES qualifications (id)
  ) STRICT;

  CREATE TABLE dealerships (
    id       INTEGER PRIMARY KEY,
    name     TEXT NOT NULL,
    timezone TEXT NOT NULL
  ) STRICT;

  -- Days run from 1 (Monday) to 7; times are minutes from local midnight.
  -- A missing row means the dealership is closed that day.
  CREATE TABLE opening_hours (
    dealership_id INTEGER NOT NULL REFERENCES dealerships (id),
    day_of_week   INTEGER NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
    opens_at      INTEGER NOT NULL CHECK (opens_at >= 0),
    closes_at     INTEGER NOT NULL CHECK (closes_at <= 1440),
    PRIMARY KEY (dealership_id, day_of_week),
    CHECK (closes_at > opens_at)
  ) STRICT;

  CREATE TABLE service_bays (
    id            INTEGER PRIMARY KEY,
    dealership_id INTEGER NOT NULL REFERENCES dealerships (id),
    name          TEXT NOT NULL,
    UNIQUE (id, dealership_id)
  ) STRICT;

  CREATE TABLE technicians (
    id            INTEGER PRIMARY KEY,
    dealership_id INTEGER NOT NULL REFERENCES dealerships (id),
    name          TEXT NOT NULL,
    UNIQUE (id, dealership_id)
  ) STRICT;

  CREATE TABLE technician_qualifications (
    technician_id    INTEGER NOT NULL REFERENCES technicians (id),
    qualification_id INTEGER NOT NULL REFERENCES qualifications (id),
    PRIMARY KEY (technician_id, qualification_id)
  ) STRICT;

  -- Times are UTC epoch milliseconds.
  CREATE TABLE appointments (
    id              INTEGER PRIMARY KEY,
    status          TEXT NOT NULL CHECK (status IN ('CONFIRMED')),
    customer_id     INTEGER NOT NULL REFERENCES customers (id),
    vehicle_id      INTEGER NOT NULL REFERENCES vehicles (id),
    service_type_id INTEGER NOT NULL REFERENCES service_types (id),
    dealership_id   INTEGER NOT NULL REFERENCES dealerships (id),
    service_bay_id  INTEGER NOT NULL,
    technician_id   INTEGER NOT NULL,
    start_at        INTEGER NOT NULL,
    end_at          INTEGER NOT NULL,
    created_at      INTEGER NOT NULL,
    CHECK (end_at > start_at),
    FOREIGN KEY (service_bay_id, dealership_id) REFERENCES service_bays (id, dealership_id),
    FOREIGN KEY (technician_id, dealership_id) REFERENCES technicians (id, dealership_id)
  ) STRICT;

  CREATE INDEX service_bays_by_dealership ON service_bays (dealership_id);
  CREATE INDEX technicians_by_dealership ON technicians (dealership_id);
  CREATE INDEX appointments_by_bay ON appointments (service_bay_id, end_at);
  CREATE INDEX appointments_by_technician ON appointments (technician_id, end_at);
  CREATE INDEX appointments_by_vehicle ON appointments (vehicle_id, end_at);
`;

/**
 * Last line of defence against double-booking. The booking service checks for
 * conflicts first, so an abort here means that check has a bug.
 */
function overlapTriggers(resource: string, column: string): string {
  const overlaps = `
    SELECT 1 FROM appointments
    WHERE ${column} = NEW.${column} AND start_at < NEW.end_at AND end_at > NEW.start_at`;
  return `
    CREATE TRIGGER no_${resource}_overlap_on_insert BEFORE INSERT ON appointments
    WHEN EXISTS (${overlaps})
    BEGIN SELECT RAISE(ABORT, 'overlapping appointment for ${resource}'); END;

    CREATE TRIGGER no_${resource}_overlap_on_update BEFORE UPDATE ON appointments
    WHEN EXISTS (${overlaps} AND id <> OLD.id)
    BEGIN SELECT RAISE(ABORT, 'overlapping appointment for ${resource}'); END;
  `;
}

const TRIGGERS = [
  overlapTriggers('bay', 'service_bay_id'),
  overlapTriggers('technician', 'technician_id'),
  overlapTriggers('vehicle', 'vehicle_id'),
].join('');

/** Applies the schema to a new database and leaves an up-to-date one alone. */
export function applySchema(db: DatabaseSync): void {
  inImmediateTransaction(db, () => {
    const version = db.prepare('PRAGMA user_version').get()?.['user_version'];
    if (version === SCHEMA_VERSION) return;
    if (version !== 0) {
      throw new Error(
        `Database schema version ${String(version)} is not supported; expected ${SCHEMA_VERSION}`,
      );
    }
    db.exec(TABLES);
    db.exec(TRIGGERS);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
}
