# Spec Delta

## MODIFIED Requirements

### Requirement: Stay correct under concurrent requests
The system SHALL check availability and persist the appointment as one atomic operation, so concurrent requests cannot reserve the same resource, including requests handled by separate processes that share the database.

#### Scenario: Requests race for the last slot
- **GIVEN** a dealership with exactly one free bay and one free qualified technician
- **WHEN** several requests for different vehicles at the same time are submitted concurrently from separate processes
- **THEN** exactly one request is confirmed
- **AND** every other request is rejected with a 409

#### Scenario: Partly overlapping bookings under load
- **GIVEN** dealerships with several bays, technicians and vehicles
- **WHEN** separate processes concurrently submit many bookings with different start times and durations, some of which overlap
- **THEN** no bay, technician or vehicle has overlapping appointments
- **AND** every request returns 201 or 409, and the persisted appointments are exactly those that returned 201

#### Scenario: Conflicts are genuine
- **WHEN** a booking under concurrent load is rejected with a 409
- **THEN** the vehicle, every bay at the dealership, or every qualified technician there has an overlapping appointment

#### Scenario: Database stays busy
- **WHEN** a booking cannot get write access to the database within the configured wait time
- **THEN** the system returns 503 with code `SERVICE_BUSY` and a `Retry-After` header
