# Unified Service Scheduler

Keyloop Scenario A (Automotive Ownership)

## Overview

An HTTP API that books dealership service appointments. It assigns a service bay and a qualified technician, and guarantees that no bay, technician or vehicle is double-booked, even when several processes book at once.

**Chosen layer: backend.** The frontend is stubbed by two files:

- [`openapi.yaml`](openapi.yaml) is the contract a frontend would build against. The tests check API responses against it.
- [`scripts/demo.sh`](scripts/demo.sh) plays the client: it calls the API with cURL and checks every response.

**Stack:** strict TypeScript, Express 5 and Node's built-in SQLite. [`SYSTEM_DESIGN.md`](SYSTEM_DESIGN.md) covers the architecture, trade-offs and assumptions.

> **Warning:** the API has no authentication, including on `/metrics`. Do not expose it to untrusted networks.

## Quick start

You need **Node.js v26.15.1** (or a later 26.x), plus Bash and `curl` for the demo.

```bash
npm install
npm run typecheck   # no build step: Node.js runs the TypeScript directly
npm run seed        # loads demo data; safe to run again
npm start           # http://localhost:3000
```

In a second terminal:

```bash
npm run demo        # runs scripts/demo.sh on its own temporary server and database
npm test
```

To run the demo against your running server instead, use `BASE_URL=http://localhost:3000 npm run demo`. This creates a real booking there.

## API examples

These use the seeded [demo data](#demo-data) and a server on port 3000. Run them in order.

### Create an appointment

```bash
curl -i http://localhost:3000/appointments \
  -H 'Content-Type: application/json' \
  -d '{"customerId":1,"vehicleId":1,"serviceTypeId":2,"dealershipId":1,"startTime":"2030-06-04T10:00:00+01:00"}'
```

This returns `201 Created` with a `Location` header:

```json
{
  "id": 1,
  "status": "CONFIRMED",
  "customerId": 1,
  "vehicleId": 1,
  "serviceTypeId": 2,
  "dealershipId": 1,
  "serviceBayId": 1,
  "technicianId": 1,
  "startTime": "2030-06-04T09:00:00.000Z",
  "endTime": "2030-06-04T11:00:00.000Z",
  "createdAt": "2026-12-30T10:00:00.000Z"
}
```

`startTime` needs `Z` or a UTC offset and must be on a whole minute in the future. The whole service must fit within opening hours.

### Trigger a 409 Conflict

Book the same vehicle for an oil change halfway through that service:

```bash
curl -i http://localhost:3000/appointments \
  -H 'Content-Type: application/json' \
  -d '{"customerId":1,"vehicleId":1,"serviceTypeId":1,"dealershipId":1,"startTime":"2030-06-04T10:30:00+01:00"}'
```

```json
{
  "error": {
    "code": "VEHICLE_ALREADY_BOOKED",
    "message": "Vehicle 1 already has an appointment at that time"
  }
}
```

### Check availability and appointments

There is no separate availability endpoint; availability search is out of scope. `POST /appointments` checks availability and books in one atomic step, so a slot cannot be taken in between. If the slot is not free, the 409 code says whether the vehicle, bay or technician is the reason.

Read an appointment by its ID:

```bash
curl -i http://localhost:3000/appointments/1
```

## AI Collaboration Narrative

I built this with **spec-driven AI development**: I directed and reviewed the work through written specs, and Claude Code wrote the code from them.

### High-level strategy

I used two layers, each with its own job:

| Layer | Tool | Job |
|---|---|---|
| Intent harness | OpenSpec | Records *what* to build and why: proposal, specs, design and tasks |
| Execution harness | Claude Code | Does the work: writes code, runs commands and tests |

The work was split into two incremental slices, each taken through **Propose → Apply → Archive**:

| Slice | Propose | Apply | Archive |
|---|---|---|---|
| 1. [Core booking](openspec/changes/archive/2026-12-30-add-appointment-booking/) | `44ce38d` | `3761717` | `9085991` |
| 2. [Observability, API contract, adversarial tests](openspec/changes/archive/2026-12-30-harden-production-readiness/) | `0fc729b` | `fc3e0e7` | `6fc3a7f` |

I committed after each phase and started the next in a fresh session. This avoids **context rot**, where a long conversation fills with stale details and the output gets worse. Each session worked from the committed files, not from chat history. Archiving merged each slice's requirements into [`openspec/specs/`](openspec/specs/), so the second slice started from an accurate description of the first.

### Verification and refinement

AI-generated code can look right and still be wrong. I closed that trust gap with evidence at four points:

1. **Specs as the primary control surface.** I reviewed requirements before any code existed, when a wrong assumption was cheapest to fix. For example, the brief protected only bays and technicians. The spec also protects vehicles, so a double-click cannot use two bays for one car.
2. **Lean, risk-based testing.** Tests check contracts, not implementation details: they use the real HTTP API and a real SQLite database. The most effort went into the costliest failure, double-booking.
3. **Manual reconnaissance.** I explored the running API by hand to look for behavior that the specs and tests had missed.
4. **Concurrency and invariant tests.** [Random booking sequences](test/booking-properties.test.ts) are compared with an independent model, and [six processes](test/race.test.ts) book against one database. Both tests were also run against deliberately broken code, to confirm that they fail when they should.

### Ensuring final quality

- **Strict TypeScript.** `strict` mode and extra checks such as `noUncheckedIndexedAccess` catch mistakes between layers.
- **Atomic transactions.** Each booking checks and inserts under one write lock (`BEGIN IMMEDIATE`). Database triggers reject any overlap that gets past the service.
- **Regenerate, don't patch.** When AI code did not match the intent, I corrected the spec and regenerated the code from it. Patching the code alone would leave the spec wrong, and the next session would repeat the mistake.

## Reference

### Demo data

| Dealership | Opening hours (local) | Bays | Technicians |
|---|---|---|---|
| 1 London | Mon-Fri 08:00-18:00, Sat 09:00-13:00 | 1, 2 | 1 (general), 2 (general, electric) |
| 2 New York | Mon-Sat 08:00-17:00 | 3 | 3 (general, electric) |

- **Service types:** 1 Oil change (30 minutes, general), 2 Full service (120 minutes, general), 3 Battery health check (60 minutes, electric)
- **Customers:** customer 1 owns vehicles 1 and 2; customer 2 owns vehicle 3

### Configuration

Set these as environment variables. An invalid value stops startup with a message that names it.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port; `0` picks a free one |
| `DATABASE_PATH` | `./data/scheduler.db` | SQLite file, created if missing |
| `DB_BUSY_TIMEOUT_MS` | `2000` | How long to wait for the database write lock, up to 60000 |

### Errors

Every error has the shape shown in the 409 example. Validation errors can also include `details`, which lists the invalid fields. If a booking has several problems, the API reports the first in this order: 400, 404, 422, 409.

| Status | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A field or ID is missing, malformed or not recognised |
| 400 | `MALFORMED_JSON` | The body is not valid JSON |
| 404 | `CUSTOMER_NOT_FOUND`, `VEHICLE_NOT_FOUND`, `SERVICE_TYPE_NOT_FOUND`, `DEALERSHIP_NOT_FOUND` | The booking refers to something that does not exist |
| 404 | `APPOINTMENT_NOT_FOUND` | No appointment has that ID |
| 404 | `ROUTE_NOT_FOUND` | No such endpoint |
| 409 | `VEHICLE_ALREADY_BOOKED` | The vehicle has an overlapping appointment |
| 409 | `NO_BAY_AVAILABLE` | No bay is free for the whole service |
| 409 | `NO_TECHNICIAN_AVAILABLE` | No qualified technician is free for the whole service |
| 413 | `PAYLOAD_TOO_LARGE` | The body is larger than 10 kB |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | The body's charset or compression is not supported |
| 422 | `VEHICLE_NOT_OWNED_BY_CUSTOMER` | The vehicle belongs to another customer |
| 422 | `START_TIME_NOT_IN_FUTURE` | The start time has passed |
| 422 | `OUTSIDE_OPENING_HOURS` | The appointment does not fit within opening hours |
| 500 | `INTERNAL_ERROR` | Unexpected failure; the cause is in the logs |
| 503 | `SERVICE_BUSY` | The database stayed locked; retry after the `Retry-After` delay |

### Logs and metrics

The service writes JSON lines to stdout, including one per request. Every response has an `X-Request-ID` header that matches its log line; send your own to trace a request. Bodies, query strings and customer details are never logged.

```json
{"time":"2026-12-30T10:00:00.000Z","level":"info","message":"request completed","requestId":"web-44","method":"POST","path":"/appointments","status":201,"durationMs":3.52,"appointmentId":1,"bookingOutcome":"confirmed"}
```

`GET /metrics` counts 201 and 409 booking responses, and gives p95 latency over the last 1,000 booking requests. It covers one process and resets on restart.

```json
{
  "startedAt": "2026-12-30T10:00:00.000Z",
  "bookings": { "confirmed": 42, "conflicts": 7 },
  "bookingLatencyMs": { "p95": 12.4, "sampleCount": 51 }
}
```

[System Design, section 6](SYSTEM_DESIGN.md#6-observability) has the details.

### Replaying a failed random test

When `booking-properties.test.ts` fails, it prints a `seed` and a `path`. Pass them back to replay the failure:

```bash
FC_SEED=42 FC_PATH=7 node --test test/booking-properties.test.ts
```
