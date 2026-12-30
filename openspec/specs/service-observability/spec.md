# service-observability Specification

## Purpose

Lets operators trace a single request through the logs, and see booking volume, conflicts and latency, without exposing customer data.

## Requirements

### Requirement: Correlate requests by ID
The system SHALL give every request an ID and return it in the `X-Request-ID` header of every response, including errors. It SHALL use the caller's `X-Request-ID` when that is 1 to 128 characters, each a letter, digit, `.`, `_` or `-`. Otherwise it SHALL generate a UUID and process the request normally.

#### Scenario: Caller supplies a valid ID
- **WHEN** a client sends a request with `X-Request-ID: web-42.a_b`
- **THEN** the response has the header `X-Request-ID: web-42.a_b`

#### Scenario: Caller supplies no ID
- **WHEN** a client sends a request without `X-Request-ID`
- **THEN** the response has an `X-Request-ID` header that contains a UUID

#### Scenario: Caller supplies an unusable ID
- **WHEN** a client sends a valid booking whose `X-Request-ID` contains a space or is 129 characters long
- **THEN** the system returns 201 with a generated UUID in `X-Request-ID`

#### Scenario: Request fails before reaching an endpoint
- **WHEN** a client sends malformed JSON with `X-Request-ID: web-43`
- **THEN** the system returns 400 with the header `X-Request-ID: web-43`

### Requirement: Log each request as structured JSON
The system SHALL write one JSON object on one line for each request once its response ends. It SHALL contain `time`, `level`, `message`, `requestId`, `method`, `path`, `status` and `durationMs`, plus `appointmentId` for a confirmed booking and `errorCode` for an error response.

#### Scenario: Successful request
- **WHEN** a booking sent with `X-Request-ID: web-44` is confirmed
- **THEN** its log line has `requestId` `web-44`, `method` `POST`, `path` `/appointments`, `status` 201 and the new `appointmentId`

#### Scenario: Unexpected failure can be traced
- **WHEN** a request with `X-Request-ID: web-45` fails with a 500
- **THEN** both the line that describes the cause and the request's own line have `requestId` `web-45`

### Requirement: Log the booking outcome
The log line for every `POST /appointments` request SHALL include `bookingOutcome`: `confirmed` for 201, `conflict` for 409, `busy` for 503, `error` for 500 and `rejected` for any other response. Other requests SHALL NOT include it.

#### Scenario: Slot is taken
- **WHEN** a booking is refused with 409 and code `NO_BAY_AVAILABLE`
- **THEN** its log line has `bookingOutcome` `conflict` and `errorCode` `NO_BAY_AVAILABLE`

#### Scenario: Booking body is malformed
- **WHEN** a booking request body is not valid JSON
- **THEN** its log line has `bookingOutcome` `rejected` and `errorCode` `MALFORMED_JSON`

#### Scenario: Database stays locked
- **WHEN** a booking is refused with 503
- **THEN** its log line has `bookingOutcome` `busy`

#### Scenario: Request is not a booking
- **WHEN** a client reads an appointment
- **THEN** its log line has no `bookingOutcome`

### Requirement: Keep request content out of logs
The system MUST NOT log request bodies, response bodies, query strings or customer details.

#### Scenario: Request contains private text
- **WHEN** a client sends a booking with an unrecognised field containing `private-note`, and a query string containing `private-query`
- **THEN** no log line contains `private-note` or `private-query`

### Requirement: Report booking metrics
The system SHALL return 200 from `GET /metrics` with JSON containing `startedAt`, `bookings.confirmed`, `bookings.conflicts`, `bookingLatencyMs.p95` and `bookingLatencyMs.sampleCount`. Confirmed bookings SHALL count 201 responses to `POST /appointments`, and conflicts SHALL count its 409 responses. The response SHALL NOT be cacheable.

#### Scenario: Mixed outcomes
- **GIVEN** a process that has answered bookings with two 201s, one 409, one 400 and one 503
- **WHEN** a client requests `/metrics`
- **THEN** `bookings` is `{ "confirmed": 2, "conflicts": 1 }`
- **AND** `bookingLatencyMs.sampleCount` is 5

#### Scenario: No bookings yet
- **WHEN** a client requests `/metrics` before any booking request
- **THEN** both counts and `sampleCount` are 0, and `p95` is `null`

### Requirement: Limit metrics to the current process
Metrics SHALL cover only the process that answers, counted from its `startedAt` time. They SHALL reset when it restarts.

#### Scenario: Service restarts
- **GIVEN** a process that has confirmed one booking
- **WHEN** the service restarts on the same database and a client requests `/metrics`
- **THEN** `bookings.confirmed` is 0 and `startedAt` is later than before

### Requirement: Measure booking latency
`bookingLatencyMs.p95` SHALL be the nearest-rank 95th percentile, in milliseconds, of the most recent 1,000 `POST /appointments` requests, whatever their outcome. `sampleCount` SHALL be the number of requests it covers. Other requests SHALL NOT affect it.

#### Scenario: Known durations
- **GIVEN** 100 booking requests that took 1, 2, 3 and so on up to 100 milliseconds
- **WHEN** p95 is calculated
- **THEN** it is 95

#### Scenario: Old samples are dropped
- **GIVEN** 1,000 slow booking requests followed by 1,000 fast ones
- **WHEN** p95 is calculated
- **THEN** it reflects only the fast requests and `sampleCount` is 1,000

#### Scenario: Other traffic is ignored
- **WHEN** clients read appointments and request `/metrics`
- **THEN** `sampleCount` does not change
