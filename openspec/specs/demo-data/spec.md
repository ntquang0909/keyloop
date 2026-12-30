# demo-data Specification

## Purpose

Provides a known set of reference data on request, so reviewers and developers can try the booking API without entering data by hand.

## Requirements

### Requirement: Load demo data on request
The system SHALL provide a command that loads demo dealerships, opening hours, service bays, technicians, qualifications, service types, customers and vehicles. The set SHALL include two dealerships in different timezones.

#### Scenario: Fresh database
- **GIVEN** a database that does not exist yet
- **WHEN** the seed command runs
- **THEN** the demo data is loaded
- **AND** a booking that uses the documented demo IDs can be confirmed

#### Scenario: Service starts without seeding
- **GIVEN** an empty database
- **WHEN** the service starts
- **THEN** no demo data is loaded

### Requirement: Seed repeatedly without side effects
The seed command SHALL be safe to run more than once. It MUST NOT duplicate, change or delete existing records.

#### Scenario: Command runs twice
- **GIVEN** a seeded database with a confirmed appointment
- **WHEN** the seed command runs again
- **THEN** it succeeds, the reference data is unchanged and the appointment still exists
