# Tasks

## 1. Project setup

- [x] 1.1 Add `package.json` (ES modules, Node.js 26 engine, `start`, `seed`, `test` and `typecheck` scripts), a strict `tsconfig.json` and `.gitignore` covering `node_modules/` and `data/`; verify `npm install` succeeds
- [x] 1.2 Install Express 5 as the only runtime dependency, and TypeScript, `@types/node` and `@types/express` for development; verify `npm run typecheck` passes on a minimal source file

## 2. Database

- [x] 2.1 Add the connection module (WAL, foreign keys, busy timeout) and a `BEGIN IMMEDIATE` transaction helper; verify tests show commit on success and rollback on error
- [x] 2.2 Add the schema with tables, checks, composite foreign keys and indexes, tracked by `user_version`; verify tests show it applies to a new file, reapplies safely and rejects a bay or technician from another dealership
- [x] 2.3 Add the insert and update overlap triggers for bay, technician and vehicle; verify direct SQL tests show each one aborts partial, enclosing and identical overlaps and allows back-to-back rows

## 3. HTTP foundation

- [x] 3.1 Add environment configuration and JSON line logging; verify tests show defaults apply and an invalid value stops startup with a clear message
- [x] 3.2 Add the app factory, request logging, domain error types and central error handler; verify HTTP tests cover malformed JSON, an oversized body, an unknown route and a 500 that reveals no internal details
- [x] 3.3 Add the server entry point with graceful shutdown; verify it starts, answers a request and exits cleanly on SIGTERM

## 4. Booking rules

- [x] 4.1 Add the booking request parser, including strict `startTime` handling; verify tests cover every scenario in the two format validation requirements
- [x] 4.2 Add the opening-hours calculation; verify tests cover opening and closing boundaries, a closed day, midnight closing, a local date that differs from the UTC date, and both daylight-saving changes
- [x] 4.3 Add repositories for reference lookups, vehicle overlap, lowest free bay, lowest free qualified technician, and saving and reading appointments; verify tests against a real database cover overlap boundaries, qualification and dealership filtering
- [x] 4.4 Add the booking service, running all checks and the insert in one immediate transaction in the order given in `design.md`; verify tests cover error precedence and that rejected bookings leave no row

## 5. API endpoints

- [x] 5.1 Add `POST /appointments`; verify HTTP tests cover success, the `Location` header, assignment, and every 404, 409 and 422 scenario in the spec
- [x] 5.2 Add `GET /appointments/:id`; verify HTTP tests cover success, unknown and malformed IDs, and reading an appointment after a restart
- [x] 5.3 Return 503 with `Retry-After` when the database stays locked; verify a test that holds the write lock from another connection, using a short busy timeout

## 6. Demo data and documentation

- [x] 6.1 Add the seed command with two dealerships in different timezones; verify tests show a second run changes nothing, keeps existing appointments, and that starting the server alone loads no demo data
- [x] 6.2 Write `README.md` with setup, configuration, demo IDs, example requests, error codes and the no-authentication warning; verify the documented commands run as written on a fresh clone

## 7. Integration checks

- [x] 7.1 Add a race test in which separate processes compete for one slot; verify exactly one booking is confirmed, the rest return 409, and the result holds over 20 rounds
- [x] 7.2 Run `npm run typecheck` and `npm test`; verify both pass and every spec scenario has a matching test
