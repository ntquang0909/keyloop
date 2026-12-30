import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBookingMetrics } from '../src/metrics.ts';

const STARTED_AT = Date.parse('2027-01-01T00:00:00Z');

function latencyAfter(durations: number[]) {
  const metrics = createBookingMetrics(STARTED_AT);
  for (const duration of durations) metrics.recordBooking('rejected', duration);
  return metrics.snapshot().bookingLatencyMs;
}

test('a new object has zero counts and no p95', () => {
  assert.deepEqual(createBookingMetrics(STARTED_AT).snapshot(), {
    startedAt: '2027-01-01T00:00:00.000Z',
    bookings: { confirmed: 0, conflicts: 0 },
    bookingLatencyMs: { p95: null, sampleCount: 0 },
  });
});

test('one sample is its own p95', () => {
  assert.deepEqual(latencyAfter([12.4]), { p95: 12.4, sampleCount: 1 });
});

test('Known durations', () => {
  // Out of order, so that a missing sort is noticed.
  const durations = Array.from({ length: 100 }, (_, index) => ((index * 37) % 100) + 1);
  assert.deepEqual(latencyAfter(durations), { p95: 95, sampleCount: 100 });
});

test('Old samples are dropped', () => {
  const slow = Array<number>(1000).fill(5000);
  const fast = Array<number>(1000).fill(2);
  assert.deepEqual(latencyAfter([...slow, ...fast]), { p95: 2, sampleCount: 1000 });
  // One sample at a time, oldest first: 51 slow ones are just enough to set p95.
  assert.equal(latencyAfter([...slow, ...fast.slice(0, 949)]).p95, 5000);
  assert.equal(latencyAfter([...slow, ...fast.slice(0, 950)]).p95, 2);
});
