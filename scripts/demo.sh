#!/usr/bin/env bash
# Walks through the API with cURL and checks every response.
#
#   scripts/demo.sh                                  starts its own temporary server
#   BASE_URL=http://localhost:3000 scripts/demo.sh   uses a running server
#
# Works with Bash 3.2, which macOS ships. Needs curl and Node.js.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/scheduler-demo.XXXXXX")
SERVER_PID=
STEP='Set up'

clean_up() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$WORK_DIR"
}
trap clean_up EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  printf '\nFAILED at step "%s": %s\n' "$STEP" "$1" >&2
  exit 1
}

step() {
  STEP=$1
  printf '\n== %s\n' "$STEP"
}

# Sends a request with any extra curl arguments. Sets STATUS, and leaves the
# response in $WORK_DIR/body and $WORK_DIR/headers.
send() {
  local method=$1 path=$2
  shift 2
  printf '%s %s\n' "$method" "$BASE_URL$path"
  STATUS=$(curl -q -sS --max-time 70 -X "$method" "$BASE_URL$path" "$@" \
    -D "$WORK_DIR/headers" -o "$WORK_DIR/body" -w '%{http_code}') ||
    fail "cannot reach the server at $BASE_URL (curl exit code $?)"
  printf '%s %s\n' "$STATUS" "$(cat "$WORK_DIR/body")"
}

book() {
  printf 'Body: %s\n' "$1"
  send POST /appointments -H 'Content-Type: application/json' -d "$1"
}

expect_status() {
  [ "$STATUS" = "$1" ] || fail "expected status $1, but got $STATUS"
}

# Checks the JSON body with a JavaScript expression. `body` is the parsed body,
# and `arg` is the optional second argument.
expect_body() {
  node -e '
    const [file, expression, arg] = process.argv.slice(1);
    const body = JSON.parse(require("node:fs").readFileSync(file, "utf8"));
    process.exit(new Function("body", "arg", `return ${expression}`)(body, arg) ? 0 : 1);
  ' "$WORK_DIR/body" "$1" "${2:-}" 2>/dev/null || fail "expected a body where $1"
}

start_server() {
  export DATABASE_PATH="$WORK_DIR/demo.db"
  export PORT=0
  export no_proxy=127.0.0.1
  local log="$WORK_DIR/server.log" port= attempt=0
  node "$ROOT/src/seed.ts" >"$log" || fail "could not load the demo data: $(cat "$log")"
  node "$ROOT/src/server.ts" >"$log" &
  SERVER_PID=$!
  while [ -z "$port" ]; do
    port=$(sed -n 's/.*"message":"server started","port":\([0-9]*\).*/\1/p' "$log")
    [ -n "$port" ] && break
    attempt=$((attempt + 1))
    if [ "$attempt" -gt 100 ] || ! kill -0 "$SERVER_PID" 2>/dev/null; then
      fail "the server did not start: $(cat "$log")"
    fi
    sleep 0.1
  done
  BASE_URL="http://127.0.0.1:$port"
  printf 'Started a temporary server at %s\n' "$BASE_URL"
}

# 10:00 UTC on a random weekday 1 to 5 years ahead, which is within London's
# opening hours all year.
random_start_time() {
  node -e '
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + 366 + Math.floor(Math.random() * 1455));
    while (date.getUTCDay() % 6 === 0) date.setUTCDate(date.getUTCDate() + 1);
    console.log(`${date.toISOString().slice(0, 10)}T10:00:00Z`);
  '
}

BASE_URL=${BASE_URL:-}
BASE_URL=${BASE_URL%/}
if [ -z "$BASE_URL" ]; then
  OWN_SERVER=yes
  start_server
else
  OWN_SERVER=no
  printf 'Using the server at %s, which needs the demo data.\n' "$BASE_URL"
  printf 'This creates a real booking there.\n'
fi

step 'Book an appointment'
attempt=1
while :; do
  START_TIME=$(random_start_time)
  BOOKING='{"customerId":1,"vehicleId":1,"serviceTypeId":2,"dealershipId":1,"startTime":"'$START_TIME'"}'
  book "$BOOKING"
  if [ "$STATUS" != 409 ] || [ "$attempt" -ge 10 ]; then break; fi
  printf 'That slot is taken; trying another day.\n'
  attempt=$((attempt + 1))
done
expect_status 201
expect_body 'body.status === "CONFIRMED" && Number.isInteger(body.id)'
# Not `node -p`, which adds colour codes to numbers when it runs in a terminal.
APPOINTMENT_ID=$(node -e '
  const body = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  process.stdout.write(String(body.id));
' "$WORK_DIR/body")

step 'Read it back'
send GET "/appointments/$APPOINTMENT_ID"
expect_status 200
expect_body 'String(body.id) === arg' "$APPOINTMENT_ID"
expect_body 'Date.parse(body.startTime) === Date.parse(arg)' "$START_TIME"

step 'Book the same slot again'
book "$BOOKING"
expect_status 409
expect_body 'body.error.code === "VEHICLE_ALREADY_BOOKED"'

step 'Send an invalid booking'
book '{"customerId":"one"}'
expect_status 400
expect_body 'body.error.code === "VALIDATION_ERROR" && body.error.details.length === 5'

step 'Read an unknown appointment'
send GET /appointments/9007199254740991
expect_status 404
expect_body 'body.error.code === "APPOINTMENT_NOT_FOUND"'

step 'Trace a request by its ID'
REQUEST_ID="demo-$$-$RANDOM"
printf 'X-Request-ID: %s\n' "$REQUEST_ID"
send GET "/appointments/$APPOINTMENT_ID" -H "X-Request-ID: $REQUEST_ID"
expect_status 200
RETURNED_ID=$(tr -d '\r' <"$WORK_DIR/headers" | sed -n 's/^[Xx]-[Rr]equest-[Ii][Dd]: //p')
[ "$RETURNED_ID" = "$REQUEST_ID" ] ||
  fail "expected the header X-Request-ID: $REQUEST_ID, but got \"$RETURNED_ID\""
printf 'The response has the same X-Request-ID.\n'

step 'Read the metrics'
send GET /metrics
expect_status 200
expect_body '!Number.isNaN(Date.parse(body.startedAt))'
if [ "$OWN_SERVER" = yes ]; then
  expect_body 'body.bookings.confirmed === 1 && body.bookings.conflicts === 1'
  expect_body 'body.bookingLatencyMs.p95 >= 0 && body.bookingLatencyMs.sampleCount === 3'
else
  # Other clients may be booking too, so the exact numbers are unknown.
  expect_body 'Number.isInteger(body.bookings.confirmed) && Number.isInteger(body.bookings.conflicts)'
  expect_body 'typeof body.bookingLatencyMs.p95 === "number" && body.bookingLatencyMs.sampleCount > 0'
fi

printf '\nEvery step succeeded.\n'
