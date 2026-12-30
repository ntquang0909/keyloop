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
