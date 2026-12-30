# Tasks

## 1. Request correlation and logs

- [ ] 1.1 Accept a valid `X-Request-ID` or generate a UUID, and return it on every response; verify HTTP tests cover valid, missing, repeated, 129-character and space-containing IDs, and a malformed JSON request
- [ ] 1.2 Mark `POST /appointments` requests before body parsing and add `bookingOutcome` to their log line; verify tests cover all five outcomes and its absence on other requests
- [ ] 1.3 Verify with tests that both log lines of a 500 carry the caller's ID, and that body and query text never appear in logs
- [ ] 1.4 Document `X-Request-ID` and the log fields in `README.md`; verify the documented example matches a real log line

## 2. Metrics

- [ ] 2.1 Add `src/metrics.ts` with counts, a 1,000-entry window and nearest-rank p95; verify unit tests cover no samples, one sample, 1 to 100 ms giving 95, and old samples being dropped
- [ ] 2.2 Record each booking when its response closes, and add `GET /metrics` with `Cache-Control: no-store`; verify HTTP tests cover mixed outcomes, no bookings, ignored reads and a reset after a restart
- [ ] 2.3 Document `/metrics` in `README.md`, including its per-process scope, what p95 leaves out and the no-authentication warning; verify the example has the same fields as a real response

## 3. API contract

- [ ] 3.1 Install `@seriousme/openapi-schema-validator`, `yaml`, `ajv` and `ajv-formats` as development dependencies; verify `npm install` succeeds and Express is still the only runtime dependency
- [ ] 3.2 Write `openapi.yaml` for all three endpoints, with headers, error codes per status and demo-data examples; verify a test finds it valid OpenAPI 3.0 and its error codes identical to the service's
- [ ] 3.3 Add `test/support/contract.ts` and check every response made through `request()`; verify the existing API tests pass, and that a test shows an undocumented field, status and endpoint are each reported
- [ ] 3.4 Add `test/contract.test.ts` for the booking example, request-schema agreement and documented statuses not reached elsewhere; verify every documented endpoint and status is exercised
- [ ] 3.5 Link `openapi.yaml` from `README.md`; verify the README's error table lists the same codes

## 4. Demo script

- [ ] 4.1 Add `scripts/demo.sh` with its own temporary server, and an `npm run demo` script; verify a test runs it twice, gets exit code 0 both times, and finds no leftover process or directory and no change to `./data`
- [ ] 4.2 Add `BASE_URL` support; verify tests cover two runs against one seeded server that keeps running, an unreachable address, and an unexpected status that names the failed step
- [ ] 4.3 Document both modes in `README.md`, including that `BASE_URL` creates a real booking; verify both documented commands run as written

## 5. Adversarial tests

- [ ] 5.1 Install `fast-check` as a development dependency and add shared overlap-check helpers; verify the overlap check reports a conflict inserted with the triggers dropped, and accepts back-to-back rows
- [ ] 5.2 Add the property-based test with an independent model, as described in `design.md`; verify it passes, then temporarily change an overlap comparison in the repository, confirm it fails with a short sequence, and revert
- [ ] 5.3 Extend the race worker to run lists of bookings and add the multi-process load test with all five checks from `design.md`; verify it passes, then temporarily replace `BEGIN IMMEDIATE` with `BEGIN`, confirm it fails, and revert
- [ ] 5.4 Describe in `README.md` how to run these tests and replay a failing seed; verify a replay with a fixed seed generates the same sequences

## 6. Integration checks

- [ ] 6.1 Run `npm run typecheck` and `npm test`; verify both pass and every scenario in this change has a matching test
- [ ] 6.2 Run the full test suite five times in a row; verify there are no intermittent failures
