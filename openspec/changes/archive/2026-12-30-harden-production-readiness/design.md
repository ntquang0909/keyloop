# Design

## Context

See `proposal.md` for motivation and `specs/` for required behavior. The parts of the current code that shape this design:

- `src/routes/request-logger.ts` runs first for every request, generates a UUID and writes one JSON line when the response closes. The error handler reuses that ID for its `unexpected error` line. These are the only log lines tied to a request.
- `node:sqlite` is synchronous, so one process handles bookings one at a time. Only separate processes can race.
- `test/race.test.ts` already races six processes for one identical slot. Each runs the real app through `test/support/race-worker.ts`.
- Tests call the API through `request()` in `test/support/http.ts`.

Checked on Node.js 26.15.1 and Express 5 before writing this design:

- A response's `close` event fires with the final status for malformed JSON and for uploads the client abandons. Both end as 400, so status alone is enough to classify every booking.
- Node.js joins repeated `X-Request-ID` headers with `, `, which fails the format check and leads to a generated ID.

## Goals / Non-Goals

**Goals:**

- Observe requests at the HTTP edge, leaving the booking service and repositories unchanged.
- Use one source for logs and metrics, so that they cannot disagree.
- Make the new tests able to fail: each is checked once against a deliberately broken build.

**Non-Goals:**

- Generating the contract from code, or code from the contract.
- Benchmarks or latency targets. The load test checks correctness, not speed.

## Decisions

### 1. Observe requests in one place

```
request
  |
  v
request logger ---- sets the request ID and X-Request-ID header
  |
booking marker ---- POST /appointments only, before body parsing
  |
JSON parser --> routes --> error handler
  |
  v
response closes --> one log line
                --> metrics.recordBooking(outcome, durationMs)
```

The marker runs before the JSON parser, so malformed and oversized bookings are classified too. When the response closes, the logger derives the outcome from the status: 201 `confirmed`, 409 `conflict`, 503 `busy`, 500 `error`, anything else `rejected`. It passes the same outcome and duration to the metrics.

*Alternative*: record outcomes in the booking service. That would miss requests rejected during parsing and mix monitoring into the booking rules.

### 2. Accept safe caller IDs only

The ID must match `^[A-Za-z0-9._-]{1,128}$`. This covers UUIDs and common trace IDs, and rules out oversized or misleading log values. An unusable ID is replaced instead of rejected, because a tracing header should never stop a booking. The header is set before anything can fail, so error responses carry it.

### 3. Keep metrics in a small in-memory object

`src/metrics.ts` exports `createBookingMetrics(startedAt)` with `recordBooking(outcome, durationMs)` and `snapshot()`. `createApp` creates one per app, so tests do not share counts, and `startedAt` comes from the injected clock. `src/routes/metrics.ts` serves the snapshot with `Cache-Control: no-store`:

```json
{
  "startedAt": "2026-12-30T10:00:00.000Z",
  "bookings": { "confirmed": 42, "conflicts": 7 },
  "bookingLatencyMs": { "p95": 12.4, "sampleCount": 51 }
}
```

Durations go into a ring buffer of 1,000 entries. `snapshot()` sorts a copy and takes the nearest-rank value, `sorted[ceil(0.95 * n) - 1]`. Recording is constant time, and sorting 1,000 numbers per scrape is negligible.

*Alternatives*: a histogram gives only an estimated p95, and a metrics library adds a runtime dependency for three numbers.

### 4. Write the contract by hand and check it with every API test

`openapi.yaml` sits at the repository root. Each error response lists the codes it can carry. Response schemas set `additionalProperties: false`, so an undocumented field fails the tests. `startTime` uses the same pattern as the request parser and no `date-time` format, because that format requires seconds and the API does not.

`test/support/contract.ts` loads the document once and compiles its schemas. `request()` then checks every response:

| Request | Check |
|---|---|
| Documented method and path | Status, headers and body match the document |
| Anything else | The response is 404 `ROUTE_NOT_FOUND` |

This makes every existing API test a contract test. `test/contract.test.ts` adds document validity, the error-code comparison, examples, request-schema checks and any status the other tests do not reach. The code table in `error-handler.ts` is exported for the comparison, and `INTERNAL_ERROR` is added to it by the test.

*Alternative*: response validation inside the server. It would add runtime dependencies and could turn a successful booking into an error.

Development dependencies: `@seriousme/openapi-schema-validator` (document validity), `yaml` (parsing), and `ajv` with `ajv-formats` (schema checks).

### 5. Demo script

`scripts/demo.sh` uses Bash 3.2 features only, because that is what macOS ships. It needs `curl` and Node.js, and reads JSON with `node` so that `jq` is not required.

- **Own server (default)**: creates a temporary directory, seeds a database there, starts `src/server.ts` with `PORT=0` and reads the port from the `server started` log line. An exit trap stops that one process and deletes the directory, including after a failure or Ctrl+C.
- **`BASE_URL` set**: starts nothing. Metrics are checked for shape and not exact counts, because other clients may be booking.

Each run books at 10:00 UTC on a random weekday 1 to 5 years ahead, which is within London opening hours all year. If that slot is taken, it tries another day, up to 10 times. This lets repeated runs against one server succeed.

### 6. Property-based test

`fast-check` generates sequences of bookings, which are sent over HTTP to one app with two dealerships of different sizes. Start times fall on a 15-minute grid within one day, so overlaps, enclosing bookings and back-to-back bookings are all common. Appointments are deleted between runs.

A small model in the test keeps the accepted appointments in an array and predicts each result by brute force: the confirmed bay and technician, or the exact 409 code. After each sequence, an SQL self-join confirms that no bay, technician or vehicle overlaps. The model shares no code with `src/`, because reusing the production queries would hide their bugs. Predicting the exact result also catches a service that wrongly refuses bookings.

A failure prints the seed and the smallest failing sequence.

### 7. Multi-process load test

The race worker is extended to run a list of bookings, and six workers are released together with different, partly overlapping lists. There are several rounds, each on a new day. After each round the test checks that:

1. Every status is 201 or 409. A 500 would mean that a database trigger had to step in because the transaction failed to prevent the conflict.
2. The self-join finds no overlaps.
3. The persisted appointments are exactly those that returned 201.
4. Every 409 is genuine. Appointments are never removed, so a conflict that was real when reported still exists in the final data and can be checked there.
5. Both 201 and 409 occurred, so the round really had contention.

Workers use a 30-second lock wait, as they do now, so a slow machine does not cause 503s. The existing identical-slot test stays.

## Risks / Trade-offs

- **p95 can look better than what clients see** → The timer starts when the app receives a request, so time spent queued behind another synchronous booking is not included. Waiting for the database lock is. The README will say so.
- **A slow upload raises p95** → The duration includes reading the body. Bodies are limited to 10 kB, so this should be rare.
- **p95 values from several processes cannot be combined** → Counts can be added together. A histogram can be added later if this matters.
- **An endpoint that no test calls could go undocumented** → The contract check sees only endpoints that tests call. New endpoints need tests anyway.
- **Requests that Node.js rejects before the app sees them, such as invalid HTTP, get no ID or log line** → Accepted, because there is no parsed request to trace.
- **`/metrics` reveals booking volume without authentication** → Covered by the README warning.
- **Concurrency tests depend on timing and cannot prove that no race exists** → Several rounds, a check that contention occurred, and one run against a deliberately broken transaction. The database triggers remain as a second layer.

## Migration Plan

There is no schema or configuration change. Deploy by restarting the service, and roll back by returning to the previous version. Log consumers will see one new field, `bookingOutcome`, and `requestId` values that are not always UUIDs.
