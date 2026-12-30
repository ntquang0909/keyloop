# Proposal

## Why

The booking service works, but it is hard to run and hard to build against. Operators cannot trace a caller's request through the logs or see conflict rates, and frontend developers have only README examples. The no-double-booking guarantee also needs tougher tests than one race for one identical slot.

## What Changes

- Accept a caller's `X-Request-ID`, or generate one, then return it on every response and include it in every log line for that request.
- Add an explicit booking outcome to the existing JSON request log, and specify what the log contains and leaves out.
- Add `GET /metrics`, which returns JSON with confirmed bookings, conflicts and p95 booking latency for the current process.
- Add `openapi.yaml`, an OpenAPI 3.0 description of every endpoint, with tests that compare it to the real API.
- Add `scripts/demo.sh`, a cURL walkthrough that starts its own server and temporary database, or targets a running server through `BASE_URL`.
- Add property-based tests over random booking sequences, and a multi-process load test with partly overlapping bookings.

Existing endpoints keep their request and response bodies, so there are no breaking changes.

**Out of scope**: Prometheus format, metrics combined across processes or kept after a restart, distributed tracing, log shipping, a mock server, generated client code, and authentication.

## Capabilities

### New Capabilities

- `service-observability`: Request correlation, structured request logs and process metrics for operating the service.
- `api-contract`: A machine-readable API description that matches the service, and a runnable demonstration of it.

### Modified Capabilities

- `appointment-booking`: "Stay correct under concurrent requests" gains scenarios for sustained, partly overlapping load and for conflicts that must be genuine. The booking rules do not change.

## Impact

- **Code**: Request logging middleware, app setup, a new metrics module and route, tests and test helpers. The booking service, repositories and database schema do not change.
- **APIs**: One new endpoint, `GET /metrics`, and one new response header, `X-Request-ID`.
- **Dependencies**: No new runtime dependencies. For tests only: `fast-check`, a YAML parser, a JSON Schema validator and an OpenAPI validator.
- **Security**: `/metrics` has no authentication, like the rest of the API, and reveals booking volume. The README warning will cover it.
