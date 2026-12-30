# System Design: Unified Service Scheduler

Keyloop Scenario A (Automotive Ownership)

The Unified Service Scheduler is a REST API that books dealership service appointments. For each booking it assigns a service bay and a qualified technician, and it guarantees that **no bay, technician or vehicle is ever booked for two overlapping appointments**, even when separate processes book at the same time.

This slice covers booking an appointment and reading it back. Cancellation, rescheduling, availability search and authentication are out of scope. Because there is no authentication, the API must not be exposed to untrusted networks.

Related documents: [`README.md`](README.md) (setup and API usage), [`openapi.yaml`](openapi.yaml) (API contract), [`openspec/specs/`](openspec/specs/) (required behavior), [`openspec/changes/archive/`](openspec/changes/archive/) (design history).

## 1. Architecture

```mermaid
flowchart LR
  subgraph clients["Client / Stub"]
    client["API client"]
    stub["Frontend stub<br/>openapi.yaml + scripts/demo.sh"]
  end

  subgraph process["Node.js 26 process"]
    subgraph api["REST API (Express 5)"]
      logger["Request logger<br/>X-Request-ID, timing"]
      routes["Routes<br/>parsing, responses"]
      errors["Error handler<br/>codes to HTTP statuses"]
    end
    service["Scheduler Service<br/>booking rules, opening hours,<br/>transaction boundary"]
    repos["Repositories<br/>SQL only"]
    metrics["Booking metrics<br/>in memory"]
  end

  db[("SQLite (WAL)<br/>tables + overlap triggers")]
  logs["stdout<br/>JSON lines"]

  client -->|HTTP/JSON| logger
  stub -->|HTTP/JSON| logger
  logger --> routes
  routes --> service
  service --> repos
  repos --> db
  routes -.->|failures| errors
  logger -.->|one line per request| logs
  errors -.->|cause of a 500| logs
  logger -.->|outcome, duration| metrics
  metrics -.->|GET /metrics| routes
```

Solid arrows show the booking path, and dotted arrows show errors and observability. Dependencies point one way: routes call the service, the service calls the repositories, and only the repositories and `src/db/` contain SQL. The seed command is the one exception.

## 2. Component Roles

| Component | Path | Role |
|---|---|---|
| Client stub | `openapi.yaml`, `scripts/demo.sh` | Stands in for a frontend: a contract to build against, and a cURL walkthrough that checks every response |
| Entry point | `src/server.ts`, `src/config.ts` | Validates configuration, applies the schema, starts the server and shuts it down gracefully |
| App factory | `src/app.ts` | Wires the components together from a database and a clock, so tests can run the real app |
| Request logger | `src/routes/request-logger.ts` | Assigns the request ID, writes one log line per request and records booking metrics |
| Routes | `src/routes/` | Parse and validate requests, and turn results into HTTP responses |
| Error handler | `src/routes/error-handler.ts` | Maps error codes to statuses in one table, and hides internal details |
| Scheduler Service | `src/services/booking-service.ts` | Applies the booking rules in a fixed order inside one write transaction |
| Opening hours | `src/services/opening-hours.ts` | Decides whether an appointment fits the dealership's local opening hours |
| Repositories | `src/repositories/` | Look up reference data, find free resources, and save and read appointments |
| Database | `src/db/` | Connection settings, schema, overlap triggers and the transaction helper |
| Metrics | `src/metrics.ts` | Counts outcomes and calculates p95 booking latency |
| Seed command | `src/seed.ts` | Loads demo data on request; the server never runs it |

### Data model

```mermaid
erDiagram
  CUSTOMER ||--o{ VEHICLE : owns
  DEALERSHIP ||--o{ OPENING_HOURS : has
  DEALERSHIP ||--o{ SERVICE_BAY : has
  DEALERSHIP ||--o{ TECHNICIAN : employs
  TECHNICIAN }o--o{ QUALIFICATION : holds
  QUALIFICATION ||--o{ SERVICE_TYPE : "required by"
  CUSTOMER ||--o{ APPOINTMENT : books
  VEHICLE ||--o{ APPOINTMENT : "is serviced in"
  SERVICE_TYPE ||--o{ APPOINTMENT : defines
  DEALERSHIP ||--o{ APPOINTMENT : hosts
  SERVICE_BAY ||--o{ APPOINTMENT : "is reserved for"
  TECHNICIAN ||--o{ APPOINTMENT : performs
```

Composite foreign keys ensure that an appointment's bay and technician belong to its dealership. The end time is stored with the appointment, so changing a service type's duration later does not alter existing bookings.

## 3. Data Flow: `POST /appointments`

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant A as REST API
  participant S as Scheduler Service
  participant D as SQLite

  C->>A: POST /appointments
  A->>A: Set request ID, parse and validate body
  Note over A: Invalid request: 400
  A->>S: book(request)
  S->>D: BEGIN IMMEDIATE (takes the write lock)
  Note over S,D: Lock not free within 2 s: 503 + Retry-After
  rect rgba(120, 160, 220, 0.18)
    Note over S,D: Atomic: no other process can write until this ends
    S->>D: Load customer, vehicle, service type, dealership
    Note over S: Any missing: 404
    S->>S: Check ownership, future start, opening hours
    Note over S: Rule broken: 422
    S->>D: Does the vehicle have an overlapping appointment?
    S->>D: Find the lowest-ID bay free for the whole service
    S->>D: Find the lowest-ID qualified technician free for the whole service
    Note over S: Vehicle busy, no bay or no technician: 409
    S->>D: INSERT appointment
    Note over D: Triggers abort any overlapping row
    S->>D: COMMIT
  end
  S-->>A: Appointment
  A-->>C: 201 Created + Location + X-Request-ID
  A->>A: Write log line, record metrics
```

Any failure inside the transaction rolls it back, so a rejected booking leaves no record. If a request has several problems, the first in the order 400, 404, 422, 409 is reported.

### How double-booking is prevented

Two appointments overlap when `existing.start < new.end AND existing.end > new.start`. An appointment includes its start but not its end, so back-to-back bookings are allowed.

1. **Transaction.** `BEGIN IMMEDIATE` takes SQLite's write lock *before* checking availability. A plain `BEGIN` takes it only at the first write, so two processes could both see the same slot as free.
2. **Triggers.** Insert and update triggers reject any overlapping row for a bay, technician or vehicle, even if later code bypasses the service. Normal bookings never reach them. If one fires, the check above it has a bug, so the API returns 500 and logs the cause instead of reporting an ordinary conflict.

Two adversarial tests target this guarantee: random booking sequences are compared with an independent model, and six processes book against one shared database. Both were also run against deliberately broken code to confirm that they fail when they should.

## 4. Technology Choices

| Choice | Why | Trade-off |
|---|---|---|
| **Node.js 26** | Runs TypeScript directly, and includes SQLite, a test runner and `Temporal` for timezone-safe dates. Express is the only runtime dependency. | The service is pinned to one major version |
| **TypeScript** (strict) | Catches mistakes between layers, and makes the error-code table complete by construction. There is no build step; `tsc` only checks types. | Limited to syntax that Node.js can strip |
| **Express 5** | Familiar routing, body parsing and central error handling | One runtime dependency, compared with none for native `http` |
| **`node:sqlite`** | Real ACID transactions with no server to install, so reviewers can run the service and tests immediately | One writer at a time, on one host. Calls are synchronous and block the event loop, including while waiting for the lock |
| **OpenSpec** | Keeps requirements, decisions and tasks in the repository, reviewed before code is written (see [section 7](#7-genai-in-the-design-phase)) | Artifacts must be maintained alongside the code |

### Scaling out with PostgreSQL

SQLite's single write lock makes bookings simple to reason about, but every booking waits for every other, even at unrelated dealerships. To run on several hosts, the service would move to PostgreSQL. **This is a planned evolution and is not implemented.**

| Today (SQLite) | Later (PostgreSQL) |
|---|---|
| `BEGIN IMMEDIATE` locks the whole database | Transaction-level advisory locks cover only the dealership and vehicle being booked |
| Overlap triggers | Exclusion constraints |
| Synchronous calls on one connection | Connection pool and `async` repositories |
| Busy timeout, then 503 | `lock_timeout`, then the same 503 |

**Advisory locks** replace the write lock. They must be taken before availability is read:

```sql
BEGIN;  -- READ COMMITTED, so each later query sees the latest committed bookings
SET LOCAL lock_timeout = '2s';
SELECT pg_advisory_xact_lock(1, :dealership_id);  -- 1 = dealership locks
SELECT pg_advisory_xact_lock(2, :vehicle_id);     -- 2 = vehicle locks
-- same checks and INSERT as today
COMMIT; -- releases both locks
```

The vehicle needs its own lock because it can be booked at any dealership. Always locking the dealership first prevents deadlocks between bookings. Different dealerships can then book in parallel.

**Exclusion constraints** replace the triggers. They are necessary because a trigger cannot see another transaction's uncommitted rows, whereas a constraint is enforced across concurrent transactions:

```sql
CREATE EXTENSION btree_gist;

ALTER TABLE appointments
  ADD CONSTRAINT no_bay_overlap EXCLUDE USING gist (
    service_bay_id WITH =,
    int8range(start_at, end_at) WITH &&   -- includes the start, not the end
  );
-- Repeat for technician_id and vehicle_id.
```

As today, the lock gives clean 409 responses and the constraint is the final guarantee. The API contract, booking rules and most behavioral tests would carry over. The repositories, `src/db/` and the service's transaction calls would change.

## 5. Assumptions

These fill gaps in the scenario. Each could be revisited with the business.

**Working hours**
- Each dealership has one opening interval per weekday, with no lunch closures. A day without hours is closed.
- The whole service must fit within one day's hours. Ending exactly at closing time is allowed.
- Holidays and individual technician shifts are not modeled: a technician is available whenever the dealership is open and they have no other appointment.

**Time slots**
- An appointment can start at any whole minute in the future. There is no fixed slot grid.
- The service type sets the duration, and any cleanup or handover time is assumed to be included.
- The bay and technician are both reserved for the full duration.

**Qualifications and assignment**
- Each service type requires exactly one qualification. A technician can hold several and works at one dealership.
- The system picks the lowest-ID free bay and technician, and clients cannot choose. This is predictable, but gives more work to technicians with low IDs.
- Any bay can host any service type.

**Timezones**
- `startTime` must include `Z` or a UTC offset, so it is never ambiguous.
- Times are stored as UTC epoch milliseconds and returned in UTC.
- Opening hours are local to the dealership's IANA timezone. They are converted to exact instants before comparison, which handles daylight-saving changes.

**Customers, vehicles and clients**
- Customers, vehicles and other reference data already exist. Requests refer to them by ID.
- A vehicle must belong to the customer, and cannot have overlapping appointments at any dealership.
- Retrying a booking that succeeded returns 409, not the original appointment. No duplicate is created.

## 6. Observability

The request logger observes every request at the HTTP edge. Logs and metrics use the same outcome and duration, so they cannot disagree, and the booking rules contain no monitoring code.

### Today

**Structured logs.** Each request writes one JSON line to stdout when its response ends:

```json
{"time":"2026-12-30T10:00:00.000Z","level":"info","message":"request completed","requestId":"web-44","method":"POST","path":"/appointments","status":201,"durationMs":3.52,"appointmentId":1,"bookingOutcome":"confirmed"}
```

`bookingOutcome` is `confirmed` (201), `conflict` (409), `busy` (503), `error` (500) or `rejected` (anything else). Request bodies, query strings and customer details are never logged.

**Request tracing.** The service reuses the caller's `X-Request-ID` if it is 1 to 128 letters, digits, `.`, `_` or `-`. Otherwise it generates a UUID, because a bad tracing header should not stop a booking. Every response returns the ID, and a 500 logs its cause under the same ID.

**Metrics.** `GET /metrics` returns JSON with confirmed bookings, conflicts, and p95 latency over the last 1,000 booking requests. These cover one process and reset when it restarts.

| Signal | What it suggests |
|---|---|
| Conflicts rising against confirmed bookings | Dealerships are short of bays or technicians |
| p95 rising, or `busy` outcomes in the logs | Bookings are waiting for the write lock |
| Any `error` outcome | A defect, possibly a trigger catching an overlap |

p95 includes time spent waiting for the database lock, but not time queued before the app receives the request, so clients may see higher latency.

### At scale (not implemented)

| Area | Next step |
|---|---|
| **Prometheus** | Expose a counter such as `booking_requests_total{outcome}` and a `booking_duration_seconds` histogram. Histograms can be combined across instances; today's p95 values cannot. IDs stay out of labels to limit the number of time series. |
| **OpenTelemetry** | Accept the W3C `traceparent` header, and add spans for the request, lock wait and transaction. Keep `X-Request-ID` for callers, and add `trace_id` to each log line. |
| **Logs** | Collect stdout with an agent. The lines are already JSON, so the application does not need to change. |
| **Alerting** | Alert on the `error` and `busy` rates and on p95 latency. Track event-loop delay to cover the queueing that p95 misses. |

The change would be small, because the request logger is the only place that records booking outcomes and durations.

## 7. GenAI in the Design Phase

We used Claude Code with OpenSpec to settle the design before writing code. An AI assistant asked for "a booking API" will fill gaps with plausible guesses, and those guesses are hard to find once they are buried in code. OpenSpec makes them visible while they are still cheap to change.

### Discover → Design → Tasks

| Stage | What happened | Result |
|---|---|---|
| **Discover** (`/openspec-explore`) | Claude Code read the project, then asked questions one at a time. Each came with options, trade-offs and a recommendation, and a person made the choice. | 10 decisions for the booking change, 5 for production readiness |
| **Design** (`/openspec-propose`) | The decisions became a proposal, testable Given/When/Then specs, and a design that records alternatives and risks. | `proposal.md`, `specs/`, `design.md` |
| **Tasks** | The design became small, ordered tasks, each stating how to verify it. | `tasks.md`: 19 tasks, then 18 |

Only then was the code written (`/openspec-apply-change`). Git history shows this order: for both changes, the specs were committed before the implementation.

### Assumptions the dialogue surfaced

| Question | Decision | What it avoided |
|---|---|---|
| Can the same vehicle be booked twice at once? | No, at any dealership | The brief protected only bays and technicians, so a double-click could have used two bays for one car |
| Can a bay be booked again at the exact minute it becomes free? | Yes; the end time is exclusive | An undefined boundary in the central rule |
| Are bookings limited to working hours? | Yes, per dealership and in its own timezone | Accepting a booking at 3 a.m. |
| Where is the guarantee enforced? | In a transaction and in database triggers | Relying on every future code path to use the service |
| Does `/metrics` cover one process or all of them? | One process | Extra writes competing for the booking lock |

Claude Code also listed the smaller choices it had made *without* asking, such as one qualification per service type and one opening interval per day, so that they could be reviewed too.

### Checking the design against reality

Risky assumptions were tested on the target runtime before the design relied on them. For example, eight threads raced for one slot under `BEGIN IMMEDIATE` and exactly one won, and `Temporal` was shown to handle daylight-saving changes.

### Preventing context debt

Context debt builds up when the reasons for a design exist only in a chat history or someone's memory. Four habits kept it low:

- **Shared context.** `openspec/config.yaml` records the domain, stack and conventions, so they do not need to be explained again in each session.
- **Decisions in the repository.** Implementation ran in a new session, working from the written artifacts instead of the earlier conversation. If a decision was missing from them, it was missing from the plan.
- **Living specs.** Finished changes are archived, and their requirements are merged into `openspec/specs/`. The second change started from those specs.
- **Traceable tests.** The tasks required every spec scenario to have a matching test, linking each requirement to evidence.

The person stayed responsible for scope, trade-offs and approval. The AI's role was to ask, draft and check.
