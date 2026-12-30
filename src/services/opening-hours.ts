import type { OpeningHours } from '../repositories/reference-repository.ts';

const MINUTES_PER_DAY = 24 * 60;

/**
 * Whether the whole interval fits the opening hours of the local date on which
 * it starts. Compares instants, so changes to the UTC offset need no special case.
 */
export function fitsOpeningHours(
  startAt: number,
  endAt: number,
  timezone: string,
  week: readonly OpeningHours[],
): boolean {
  const date = Temporal.Instant.fromEpochMilliseconds(startAt)
    .toZonedDateTimeISO(timezone)
    .toPlainDate();
  const hours = week.find(({ dayOfWeek }) => dayOfWeek === date.dayOfWeek);
  if (hours === undefined) return false;
  return (
    toInstant(date, hours.opensAt, timezone) <= startAt &&
    endAt <= toInstant(date, hours.closesAt, timezone)
  );
}

/** Converts a wall-clock time on a date to UTC epoch milliseconds. */
function toInstant(date: Temporal.PlainDate, minutes: number, timeZone: string): number {
  if (minutes === MINUTES_PER_DAY) {
    return date.add({ days: 1 }).toZonedDateTime(timeZone).epochMilliseconds;
  }
  const plainTime = new Temporal.PlainTime(Math.floor(minutes / 60), minutes % 60);
  return date.toZonedDateTime({ timeZone, plainTime }).epochMilliseconds;
}
