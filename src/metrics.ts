export type BookingOutcome = 'confirmed' | 'conflict' | 'busy' | 'error' | 'rejected';

export interface BookingMetricsSnapshot {
  startedAt: string;
  bookings: { confirmed: number; conflicts: number };
  bookingLatencyMs: { p95: number | null; sampleCount: number };
}

export interface BookingMetrics {
  recordBooking(outcome: BookingOutcome, durationMs: number): void;
  snapshot(): BookingMetricsSnapshot;
}

const MAX_SAMPLES = 1000;

/** Counts bookings in memory from `startedAt`, in UTC epoch milliseconds. */
export function createBookingMetrics(startedAt: number): BookingMetrics {
  let confirmed = 0;
  let conflicts = 0;
  // A ring buffer: once it is full, each new duration replaces the oldest.
  const durations: number[] = [];
  let nextIndex = 0;

  return {
    recordBooking(outcome, durationMs) {
      if (outcome === 'confirmed') confirmed++;
      if (outcome === 'conflict') conflicts++;
      durations[nextIndex] = durationMs;
      nextIndex = (nextIndex + 1) % MAX_SAMPLES;
    },
    snapshot: () => ({
      startedAt: new Date(startedAt).toISOString(),
      bookings: { confirmed, conflicts },
      bookingLatencyMs: { p95: p95(durations), sampleCount: durations.length },
    }),
  };
}

/** Nearest-rank 95th percentile, or null if there are no values. */
function p95(values: readonly number[]): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.ceil(0.95 * sorted.length) - 1] ?? null;
}
