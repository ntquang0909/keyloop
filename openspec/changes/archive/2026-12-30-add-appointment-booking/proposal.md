# Proposal

## Why

Dealerships book service appointments by hand, which lets two jobs claim the same service bay or technician. A booking API that checks and reserves both resources in one atomic step removes that failure and leaves a reliable record of each confirmed appointment.

## What Changes

- Add `POST /appointments` to book a service for a customer, vehicle, service type and dealership at a desired start time. The system assigns the bay and technician.
- Add `GET /appointments/:id` to read a confirmed appointment.
- Guarantee that no service bay, technician or vehicle has overlapping appointments. Back-to-back appointments are allowed.
- Accept only bookings that fit within the dealership's opening hours, in its own timezone.
- Return errors in one JSON shape with stable codes, using 400, 404, 409 and 422 to separate the kinds of failure.
- Add a repeatable seed command that loads demo reference data.

**Out of scope**: cancelling or rescheduling, availability search, choosing a specific technician or bay, technician shifts, holidays, buffers between appointments, idempotency keys, managing reference data through the API, and authentication.

## Capabilities

### New Capabilities

- `appointment-booking`: Booking and reading service appointments, including resource assignment, conflict prevention, opening-hours rules and the error contract.
- `demo-data`: Loading a known set of reference data so the API can be tried without manual setup.

### Modified Capabilities

None.

## Impact

- **Code**: First application code in the repository: HTTP routes, booking service, repositories, SQLite schema, seed command and tests.
- **APIs**: Two new HTTP endpoints. There are no existing consumers.
- **Dependencies**: Express 5 at runtime; TypeScript and type definitions for development. Persistence and testing use modules built into Node.js.
- **Security**: The API has no authentication, so it must not be exposed to untrusted networks until a later change adds it.
