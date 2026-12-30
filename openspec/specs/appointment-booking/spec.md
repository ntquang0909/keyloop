# appointment-booking Specification

## Purpose

Lets clients book dealership service appointments and read them back, while guaranteeing that a service bay, technician or vehicle is never committed to two appointments at once.

## Requirements

### Requirement: Book an appointment
The system SHALL accept `POST /appointments` with `customerId`, `vehicleId`, `serviceTypeId`, `dealershipId` and `startTime`. On success it SHALL persist the appointment and return 201 with a `Location` header and the appointment.

#### Scenario: Successful booking
- **GIVEN** a dealership with a free bay and a free technician qualified for the service type
- **WHEN** a client submits a valid booking request
- **THEN** the system returns 201 with status `CONFIRMED` and the assigned `serviceBayId` and `technicianId`
- **AND** the `Location` header is `/appointments/<id>` for the new appointment

#### Scenario: Duration comes from the service type
- **GIVEN** a service type that lasts 90 minutes
- **WHEN** a client books it to start at `2027-01-15T09:00:00Z`
- **THEN** the appointment's `endTime` is `2027-01-15T10:30:00.000Z`

#### Scenario: Failed booking leaves no record
- **WHEN** a booking request is rejected for any reason
- **THEN** no appointment is persisted

### Requirement: Read an appointment
The system SHALL return a persisted appointment from `GET /appointments/:id`, with its `id`, `status`, `customerId`, `vehicleId`, `serviceTypeId`, `dealershipId`, `serviceBayId`, `technicianId`, `startTime`, `endTime` and `createdAt`. Times SHALL be in UTC.

#### Scenario: Existing appointment
- **GIVEN** an appointment that was booked successfully
- **WHEN** a client requests it by ID
- **THEN** the system returns 200 with the same representation the booking returned

#### Scenario: Appointment survives a restart
- **GIVEN** a confirmed appointment
- **WHEN** the service restarts and a client requests that appointment
- **THEN** the system returns the same appointment

#### Scenario: Unknown appointment
- **WHEN** a client requests an appointment ID that does not exist
- **THEN** the system returns 404 with code `APPOINTMENT_NOT_FOUND`

#### Scenario: Malformed appointment ID
- **WHEN** a client requests `/appointments/abc`
- **THEN** the system returns 400 with code `VALIDATION_ERROR`

### Requirement: Assign a free bay and a qualified technician
The system SHALL assign a bay and a technician who both belong to the requested dealership and are both free for the entire service duration. The technician MUST hold the qualification the service type requires. When several are free, the system SHALL choose the lowest ID of each.

#### Scenario: Lowest free IDs are chosen
- **GIVEN** bays 1 and 2 and qualified technicians 1 and 2 are all free
- **WHEN** a client books an appointment
- **THEN** bay 1 and technician 1 are assigned

#### Scenario: Busy resources are skipped
- **GIVEN** bay 1 and technician 1 are booked for an overlapping time, and bay 2 and qualified technician 2 are free
- **WHEN** a client books an appointment
- **THEN** bay 2 and technician 2 are assigned

#### Scenario: Unqualified technician is never assigned
- **GIVEN** the only free technician lacks the required qualification
- **WHEN** a client books an appointment
- **THEN** the system returns 409 with code `NO_TECHNICIAN_AVAILABLE`

#### Scenario: Resources at another dealership are not used
- **GIVEN** the requested dealership has no free bay, and another dealership does
- **WHEN** a client books an appointment
- **THEN** the system returns 409 with code `NO_BAY_AVAILABLE`

### Requirement: Prevent overlapping appointments
The system SHALL NOT persist two appointments that overlap in time and share a service bay, a technician or a vehicle. An appointment occupies its start time up to, but not including, its end time.

#### Scenario: Back-to-back appointments
- **GIVEN** a dealership with one bay and one technician, booked from 09:00 to 10:00
- **WHEN** a client books a different vehicle to start at 10:00
- **THEN** the system confirms the appointment

#### Scenario: Partial overlap
- **GIVEN** a dealership with one bay, booked from 09:00 to 10:00
- **WHEN** a client books a different vehicle to start at 09:59
- **THEN** the system returns 409 with code `NO_BAY_AVAILABLE`

#### Scenario: New appointment would enclose an existing one
- **GIVEN** a dealership with one bay, booked from 10:00 to 10:30
- **WHEN** a client books a different vehicle for a two-hour service starting at 09:00
- **THEN** the system returns 409 with code `NO_BAY_AVAILABLE`

#### Scenario: Vehicle is booked elsewhere
- **GIVEN** a vehicle with an appointment at one dealership
- **WHEN** a client books the same vehicle at another dealership for an overlapping time
- **THEN** the system returns 409 with code `VEHICLE_ALREADY_BOOKED`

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

### Requirement: Validate the request format
The system SHALL return 400 with code `VALIDATION_ERROR` when a field is missing, has the wrong type or is not recognised. IDs MUST be positive integers. The error's `details` SHALL name each invalid field.

#### Scenario: Several invalid fields
- **WHEN** a request omits `vehicleId` and sends `customerId` as text
- **THEN** the system returns 400 with code `VALIDATION_ERROR`
- **AND** `details` names both `vehicleId` and `customerId`

#### Scenario: Client tries to choose a technician
- **WHEN** a request includes `technicianId`
- **THEN** the system returns 400 with code `VALIDATION_ERROR` and `details` names `technicianId`

#### Scenario: Body is not valid JSON
- **WHEN** a request body cannot be parsed as JSON
- **THEN** the system returns 400 with code `MALFORMED_JSON`

### Requirement: Validate the start time format
The system SHALL accept `startTime` only as an ISO 8601 date and time on a whole minute, with an explicit UTC offset or `Z`. Any other value SHALL be rejected with 400 and code `VALIDATION_ERROR`.

#### Scenario: Offset is converted to UTC
- **WHEN** a client books `2027-01-15T09:07:00+07:00`
- **THEN** the appointment's `startTime` is `2027-01-15T02:07:00.000Z`

#### Scenario: Missing offset
- **WHEN** a client sends `2027-01-15T09:00:00`
- **THEN** the system returns 400 with code `VALIDATION_ERROR`

#### Scenario: Non-zero seconds
- **WHEN** a client sends `2027-01-15T09:00:30Z`
- **THEN** the system returns 400 with code `VALIDATION_ERROR`

#### Scenario: Date that does not exist
- **WHEN** a client sends `2027-02-30T09:00:00Z`
- **THEN** the system returns 400 with code `VALIDATION_ERROR`

### Requirement: Require existing references
The system SHALL return 404 when a booking refers to a customer, vehicle, service type or dealership that does not exist, using code `CUSTOMER_NOT_FOUND`, `VEHICLE_NOT_FOUND`, `SERVICE_TYPE_NOT_FOUND` or `DEALERSHIP_NOT_FOUND`.

#### Scenario: Unknown dealership
- **WHEN** a client books with a `dealershipId` that does not exist
- **THEN** the system returns 404 with code `DEALERSHIP_NOT_FOUND`

#### Scenario: Unknown vehicle
- **WHEN** a client books with a `vehicleId` that does not exist
- **THEN** the system returns 404 with code `VEHICLE_NOT_FOUND`

### Requirement: Require the vehicle to belong to the customer
The system SHALL return 422 with code `VEHICLE_NOT_OWNED_BY_CUSTOMER` when the vehicle does not belong to the customer in the request.

#### Scenario: Vehicle belongs to someone else
- **GIVEN** a vehicle that belongs to customer 2
- **WHEN** a client books that vehicle for customer 1
- **THEN** the system returns 422 with code `VEHICLE_NOT_OWNED_BY_CUSTOMER`

### Requirement: Require a future start time
The system SHALL return 422 with code `START_TIME_NOT_IN_FUTURE` unless the start time is later than the current time.

#### Scenario: Start time equals the current time
- **GIVEN** the current time is `2027-01-15T09:00:00Z`
- **WHEN** a client books an appointment starting at `2027-01-15T09:00:00Z`
- **THEN** the system returns 422 with code `START_TIME_NOT_IN_FUTURE`

### Requirement: Stay within opening hours
The system SHALL accept an appointment only if its full duration fits within the dealership's opening hours on the start date, in the dealership's timezone. Otherwise it SHALL return 422 with code `OUTSIDE_OPENING_HOURS`.

#### Scenario: Ends exactly at closing
- **GIVEN** a dealership that closes at 18:00 local time
- **WHEN** a client books a one-hour service starting at 17:00 local time
- **THEN** the system confirms the appointment

#### Scenario: Runs past closing
- **GIVEN** a dealership that closes at 18:00 local time
- **WHEN** a client books a one-hour service starting at 17:01 local time
- **THEN** the system returns 422 with code `OUTSIDE_OPENING_HOURS`

#### Scenario: Closed day
- **GIVEN** a dealership with no opening hours on Sunday
- **WHEN** a client books an appointment on a Sunday in the dealership's timezone
- **THEN** the system returns 422 with code `OUTSIDE_OPENING_HOURS`

#### Scenario: Daylight saving changes the UTC offset
- **GIVEN** a dealership in `America/New_York` that opens at 08:00 every day
- **WHEN** clients book `2027-03-13T13:00:00Z` and `2027-03-14T12:00:00Z`, which are both 08:00 local time
- **THEN** the system confirms both appointments

### Requirement: Report errors consistently
The system SHALL return every error as `{ "error": { "code", "message", "details"? } }`. When a booking has several problems, the system SHALL report the first applicable group in this order: 400, 404, 422, 409. Unexpected failures SHALL return 500 with code `INTERNAL_ERROR` and reveal no internal details.

#### Scenario: Broken rule and conflict together
- **GIVEN** a dealership with no free bays
- **WHEN** a client books a time outside opening hours
- **THEN** the system returns 422 with code `OUTSIDE_OPENING_HOURS`

#### Scenario: Several conflicts together
- **GIVEN** the vehicle is already booked and no bay or technician is free
- **WHEN** a client books an overlapping time
- **THEN** the system returns 409 with code `VEHICLE_ALREADY_BOOKED`

#### Scenario: No bay and no technician
- **GIVEN** the vehicle is free, but no bay and no qualified technician is
- **WHEN** a client books that time
- **THEN** the system returns 409 with code `NO_BAY_AVAILABLE`

#### Scenario: Unexpected failure
- **WHEN** an unexpected error occurs while handling a request
- **THEN** the system returns 500 with code `INTERNAL_ERROR` and no stack trace or database message
