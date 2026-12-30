# api-contract Specification

## Purpose

Gives frontend and other client developers a dependable, machine-readable description of the API, and a quick way to see it working.

## Requirements

### Requirement: Publish an OpenAPI description
The repository SHALL contain `openapi.yaml`, a valid OpenAPI 3.0 document. It SHALL describe every endpoint with its request, response bodies, response headers, statuses and error codes, and include examples that work with the demo data.

#### Scenario: Document is valid
- **WHEN** `openapi.yaml` is checked by an OpenAPI 3.0 validator
- **THEN** it reports no errors

#### Scenario: Error codes are complete
- **WHEN** the error codes in the document are compared with those the service can return
- **THEN** the two sets are identical

#### Scenario: Booking example works
- **GIVEN** a server with demo data
- **WHEN** the document's booking request example is sent to `POST /appointments`
- **THEN** the system returns 201

### Requirement: Match the running service
Every response from a documented endpoint SHALL have a documented status and headers, and a body that satisfies its documented schema with no undocumented fields. Any other method and path SHALL return 404 with code `ROUTE_NOT_FOUND`, except `HEAD` and `OPTIONS`, which follow standard HTTP behavior.

#### Scenario: Responses match
- **WHEN** the automated tests exercise each documented endpoint and status
- **THEN** every response satisfies the document

#### Scenario: Endpoint is missing from the document
- **WHEN** a test calls an endpoint that works but is not documented
- **THEN** the test fails

#### Scenario: Request rules match
- **WHEN** a booking body has a missing field, a wrong type, an unrecognised field or a `startTime` without an offset
- **THEN** the documented request schema rejects it and the system returns 400

### Requirement: Demonstrate the API with one command
`scripts/demo.sh` SHALL use cURL to show a confirmed booking, reading it back, a conflict, a validation error, an unknown appointment, request correlation and metrics. It SHALL exit with 0 only if every response is as expected, and otherwise name the step that failed.

#### Scenario: Run without configuration
- **WHEN** a developer runs the script with no server running
- **THEN** it starts its own server on a free port with a temporary seeded database, completes every step and exits with 0
- **AND** it stops that server, deletes the temporary database and leaves `./data` untouched

#### Scenario: Run repeatedly
- **WHEN** the script runs twice in a row
- **THEN** both runs exit with 0

#### Scenario: Unexpected response
- **WHEN** a step receives a status it does not expect
- **THEN** the script names the step, shows the expected and actual status, and exits with a non-zero code

### Requirement: Demonstrate against a running server
When `BASE_URL` is set, the demo script SHALL send its requests to that server, which needs the demo data, and SHALL NOT start or stop any server. It SHALL state that it creates a real booking there.

#### Scenario: Existing server
- **GIVEN** a running server with demo data
- **WHEN** a developer runs the script twice with `BASE_URL` set to it
- **THEN** both runs exit with 0 and the server is still running

#### Scenario: Server cannot be reached
- **WHEN** `BASE_URL` points to an address that refuses connections
- **THEN** the script says that it cannot reach the server and exits with a non-zero code
