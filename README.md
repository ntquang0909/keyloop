# Unified Service Scheduler

An HTTP API that books dealership service appointments. It assigns a service bay and a qualified technician, and guarantees that no bay, technician or vehicle is double-booked.

> **Warning: the API has no authentication.** Anyone who can reach it can book and read appointments. Do not expose it to untrusted networks.

## Setup

You need Node.js 26 (26.15.1 or later). There is no build step.

```bash
npm install
npm run seed
npm start
```

`npm run seed` loads the demo data below. It is safe to run again: it adds missing demo rows and never changes existing ones. The server never loads demo data itself.

Run the checks with:

```bash
npm run typecheck
npm test
```

## Demo

This walks through the API with cURL and checks every response. It needs Bash and `curl`. It starts its own server on a free port with a temporary database, and removes both at the end.

```bash
npm run demo
```

To use a server that is already running with the demo data, set `BASE_URL`. **This creates a real booking there**, on a random weekday 1 to 5 years ahead.

```bash
BASE_URL=http://localhost:3000 npm run demo
```

## Configuration

Set these as environment variables. An invalid value stops startup with a message that names it.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port; `0` picks a free one |
| `DATABASE_PATH` | `./data/scheduler.db` | SQLite file, created if missing |
| `DB_BUSY_TIMEOUT_MS` | `2000` | How long to wait for the database write lock, up to 60000 |

## Demo data

| Dealership | Timezone | Opening hours (local) | Bays | Technicians |
|---|---|---|---|---|
| 1 London | `Europe/London` | Mon-Fri 08:00-18:00, Sat 09:00-13:00 | 1, 2 | 1 (general), 2 (general, electric) |
| 2 New York | `America/New_York` | Mon-Sat 08:00-17:00 | 3 | 3 (general, electric) |

| Service type | Duration | Required qualification |
|---|---|---|
| 1 Oil change | 30 minutes | General maintenance |
| 2 Full service | 120 minutes | General maintenance |
| 3 Battery health check | 60 minutes | Electric vehicles |

| Customer | Vehicles |
|---|---|
| 1 | 1, 2 |
| 2 | 3 |

## API

[`openapi.yaml`](openapi.yaml) describes every endpoint in OpenAPI 3.0, for client generators, mock servers and API explorers. The tests check every response against it.

### Book an appointment

`startTime` must be an ISO 8601 date and time on a whole minute, with `Z` or a UTC offset. It must be in the future, and the whole service must fit within the dealership's opening hours. All five fields are required.

```bash
curl -i http://localhost:3000/appointments \
  -H 'Content-Type: application/json' \
  -d '{"customerId":1,"vehicleId":1,"serviceTypeId":2,"dealershipId":1,"startTime":"2030-06-04T10:00:00+01:00"}'
```

The API returns 201 with a `Location` header:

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

Sending the same request again returns 409, because the vehicle is already booked.

### Read an appointment

```bash
curl -i http://localhost:3000/appointments/1
```

### Read the metrics

```bash
curl http://localhost:3000/metrics
```

```json
{
  "startedAt": "2026-12-30T10:00:00.000Z",
  "bookings": { "confirmed": 42, "conflicts": 7 },
  "bookingLatencyMs": { "p95": 12.4, "sampleCount": 51 }
}
```

- `confirmed` and `conflicts` count the 201 and 409 responses to `POST /appointments`.
- `p95` is the 95th percentile of the last 1,000 booking requests, whatever their outcome, or `null` if there are none. `sampleCount` says how many it covers.
- The numbers cover only the process that answers, and reset when it restarts. Counts from several processes can be added together, but p95 values cannot be combined.
- `p95` can look better than what clients see. It includes waiting for the database lock, but not time spent queued before the app receives the request.

> **Warning:** like the rest of the API, `/metrics` has no authentication. It reveals booking volume to anyone who can reach it.

### Errors

Every error has the same shape. `details` appears only when specific fields are invalid.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request has invalid fields",
    "details": [{ "field": "vehicleId", "message": "is required" }]
  }
}
```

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

If a booking has several problems, the API reports the first in this order: 400, 404, 422, 409.

## Request IDs and logs

Every response has an `X-Request-ID` header. Send your own to trace a request: 1 to 128 characters, each a letter, digit, `.`, `_` or `-`. If it is missing or unusable, the service generates a UUID and handles the request normally.

```bash
curl -i http://localhost:3000/appointments/1 -H 'X-Request-ID: web-42'
```

The service writes one JSON object per line to stdout, including one for each request when its response ends:

```json
{"time":"2026-12-30T10:00:00.000Z","level":"info","message":"request completed","requestId":"web-44","method":"POST","path":"/appointments","status":201,"durationMs":3.52,"appointmentId":1,"bookingOutcome":"confirmed"}
```

| Field | Present | Meaning |
|---|---|---|
| `requestId` | Always | The value of `X-Request-ID` in the response |
| `method`, `path`, `status` | Always | The path leaves out the query string |
| `durationMs` | Always | Time from receiving the request to the end of the response |
| `appointmentId` | Confirmed bookings | The new appointment |
| `errorCode` | Error responses | The code from the response |
| `bookingOutcome` | `POST /appointments` | `confirmed` (201), `conflict` (409), `busy` (503), `error` (500) or `rejected` (anything else) |

A 500 also writes an `unexpected error` line with the cause and the same `requestId`. Bodies, query strings and customer details are never logged.

## Double-booking tests

`npm test` includes two tests that try to break the no-double-booking guarantee. To run only these:

```bash
node --test test/booking-properties.test.ts test/race.test.ts
```

- `booking-properties.test.ts` sends random booking sequences to the API and compares every result with a simple independent model.
- `race.test.ts` books from six processes that share one database, then checks that nothing overlaps and that every conflict was genuine.

When the random test fails, it prints a `seed`, a `path` and the smallest failing sequence it found. Pass the first two back to replay it:

```bash
FC_SEED=42 FC_PATH=7 node --test test/booking-properties.test.ts
```

Without `FC_PATH`, it replays every sequence of that seed. Races depend on timing, so `race.test.ts` cannot be replayed exactly.
