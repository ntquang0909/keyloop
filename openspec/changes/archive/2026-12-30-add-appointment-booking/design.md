# Design

## Context

The repository has no application code yet, so this change also sets the project's structure. See `proposal.md` for motivation and `specs/` for required behavior.

Checked on the target runtime (Node.js 26.15.1, SQLite 3.54.1) before writing this design:

- Node.js runs TypeScript files directly, without a build step.
- `Temporal` is available globally and type-checks with TypeScript 7.1.
- `node:sqlite` is synchronous, enables foreign keys by default and reports `RAISE(ABORT, ...)` messages from triggers.
- With eight worker threads racing on separate connections, `BEGIN IMMEDIATE` let exactly one take a single slot.

## Goals / Non-Goals

**Goals:**

- Enforce the no-overlap rule in the database, not only in application code.
- Keep time handling correct across timezones and daylight-saving changes.
- Test through real HTTP and real SQLite, without mocking internals.

**Non-Goals:**

- Scaling beyond one SQLite file on one host.
- Structure for features that `proposal.md` lists as out of scope.

## Decisions

### 1. Structure

```
HTTP --> routes --> service --> repositories --> SQLite
         parse,     rules,      SQL only
         status     transaction
         codes
```

| Path | Responsibility |
|---|---|
| `src/server.ts` | Entry point: configuration, startup, graceful shutdown |
| `src/app.ts` | Builds the Express app from its dependencies, so tests can start it |
| `src/routes/` | Request parsing, responses, central error handler |
| `src/services/` | Booking rules, opening-hours calculation, transaction boundary |
| `src/repositories/` | SQL and row mapping |
| `src/db/` | Connection, schema, transaction helper |
| `src/seed.ts` | Seed command |
| `test/` | Behavioral tests |

The service receives a clock function, so tests can control the current time. This is the only injected test seam.

### 2. Run TypeScript directly

`node src/server.ts` runs the service, and `tsc --noEmit` checks types with `strict` and `erasableSyntaxOnly`. This avoids a build step and stale output. *Alternative*: compile to `dist/`, which adds a step with no benefit for a service pinned to Node.js 26.

### 3. Data model

All tables are `STRICT` and use integer primary keys, which gives "lowest ID" a clear meaning.

```
customers 1--* vehicles
dealerships 1--* service_bays
dealerships 1--* technicians *--* qualifications
dealerships 1--* opening_hours
service_types *--1 qualifications   (one required qualification)

appointments --> customer, vehicle, service_type,
                 dealership, service_bay, technician
```

- `opening_hours` holds `(dealership_id, day_of_week, opens_at, closes_at)`, with days numbered 1-7 from Monday and times as minutes from midnight. A missing row means closed. There is one interval per day.
- `appointments` stores `start_at`, `end_at` and `created_at` as UTC epoch milliseconds, so comparisons are plain integer comparisons. `CHECK (end_at > start_at)` applies.
- `end_at` is stored, so later changes to a service type's duration do not alter existing appointments.
- `status` allows only `CONFIRMED` for now.
- Composite foreign keys on `(service_bay_id, dealership_id)` and `(technician_id, dealership_id)` stop an appointment from using another dealership's resources.
- Indexes on `(service_bay_id, end_at)`, `(technician_id, end_at)` and `(vehicle_id, end_at)` let overlap checks skip past appointments.

The schema is applied at startup in one transaction and tracked with `PRAGMA user_version`. The database uses WAL mode.

### 4. Two layers against double-booking

**Layer 1: transaction.** The service parses the request, then does everything else inside `BEGIN IMMEDIATE`:

```
BEGIN IMMEDIATE                  <-- takes the write lock first
  1. load references             --> 404
  2. ownership, future, hours    --> 422
  3. vehicle overlap             --> 409
  4. lowest free bay             --> 409
  5. lowest free qualified tech  --> 409
  6. insert appointment
COMMIT                           (any failure: ROLLBACK)
```

A plain `BEGIN` takes the write lock only at the insert, which would let two processes both see the slot as free. References are checked in the order customer, vehicle, service type, dealership.

Two intervals overlap when `existing.start_at < new.end_at AND existing.end_at > new.start_at`.

**Layer 2: triggers.** `BEFORE INSERT` and `BEFORE UPDATE` triggers abort any write that would create an overlap for a bay, technician or vehicle. The update triggers ignore the row being updated. Normal bookings never reach them, so a trigger abort means a bug: it is logged and returned as 500, not disguised as a 409.

*Alternatives*: the transaction alone, which later code could bypass; or a table with one row per resource per minute and a unique index, which writes 360 rows for a two-hour job.

### 5. Opening hours use instants

The start time is converted to the dealership's timezone to find its local date and weekday. That day's opening and closing times are then converted to instants, and the check is `opens <= start && end <= closes`. Comparing instants handles daylight-saving changes and midnight closing without special cases. `Temporal` does the conversions. *Alternative*: a date library, which would add a dependency.

`Temporal` accepts more formats than the spec allows, so a strict pattern check runs before parsing.

### 6. Hand-written validation and typed errors

One small parser covers the only request body, collects every invalid field and rejects unknown fields. Domain errors carry a stable code, and a single table maps codes to HTTP statuses in the central error handler. Express's own client errors, such as an oversized body, keep their 4xx status in the same JSON shape.

### 7. Lock waiting

SQLite's busy timeout defaults to 2 seconds. When it expires, the API returns 503 with `Retry-After: 1`.

### 8. Logging and configuration

Logs are one JSON object per line on stdout. Each request logs a request ID, method, path, status and duration, and booking outcomes add the appointment ID or error code. Request bodies and customer details are not logged.

`PORT` (3000), `DATABASE_PATH` (`./data/scheduler.db`) and `DB_BUSY_TIMEOUT_MS` (2000) are read from the environment and validated at startup.

### 9. Seed command

`npm run seed` applies the schema, then inserts rows with fixed IDs in one transaction, leaving any existing ID untouched. It is never run by the server.

### 10. Test approach

Tests use `node:test`, start the app on a free port with a temporary database file, and call it over HTTP. Two risks need more:

- **Races**: separate processes, each with its own connection, are released together and compete for one slot. Requests to one process would prove little, because its synchronous database calls already run one at a time.
- **Triggers**: overlapping rows are written directly with SQL to bypass the service.

Each test file has its own database, so files can run in parallel.

## Risks / Trade-offs

- **Synchronous database calls block the event loop, including while waiting for a lock** → Transactions are short and indexed, and the busy timeout is capped at 2 seconds by default.
- **SQLite allows one writer at a time** → Enough for this slice. A move to another database would need a new way to enforce the overlap rule, such as exclusion constraints in PostgreSQL.
- **Without authentication, anyone who can reach the API can book or read appointments** → Documented in the README. Do not expose the service to untrusted networks.
- **Lowest-ID assignment concentrates work on some technicians** → Selection is a single query, so the policy can change without affecting the API.
- **A retry after a lost response returns 409, not the original appointment** → No duplicate is created. Idempotency keys can be added later.
- **The overlap rule exists in both queries and triggers** → Tests cover each layer separately.

## Migration Plan

This is a first deployment, so there is no data to migrate. The schema is created at first start. To roll back, stop the service; the database file can be kept.
