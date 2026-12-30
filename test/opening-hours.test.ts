import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitsOpeningHours } from '../src/services/opening-hours.ts';

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

/** `hours` is a local interval such as 08:00-18:00. */
function fits(options: {
  start: string;
  minutes: number;
  timezone: string;
  hours: string;
  days?: number[];
}): boolean {
  const [opensAt = 0, closesAt = 0] = options.hours.split('-').map((time) => {
    const [hour = 0, minute = 0] = time.split(':').map(Number);
    return hour * 60 + minute;
  });
  const startAt = Date.parse(options.start);
  return fitsOpeningHours(
    startAt,
    startAt + options.minutes * 60_000,
    options.timezone,
    (options.days ?? EVERY_DAY).map((dayOfWeek) => ({ dayOfWeek, opensAt, closesAt })),
  );
}

test('the opening and closing times are inside opening hours', () => {
  const utc = { timezone: 'UTC', hours: '08:00-18:00', minutes: 60 };
  assert.equal(fits({ ...utc, start: '2027-01-15T07:59:00Z' }), false);
  assert.equal(fits({ ...utc, start: '2027-01-15T08:00:00Z' }), true);
  assert.equal(fits({ ...utc, start: '2027-01-15T17:00:00Z' }), true);
  assert.equal(fits({ ...utc, start: '2027-01-15T17:01:00Z' }), false);
});

test('a day without opening hours is closed', () => {
  const weekdays = { timezone: 'UTC', hours: '08:00-18:00', minutes: 60, days: [1, 2, 3, 4, 5] };
  assert.equal(fits({ ...weekdays, start: '2027-01-15T09:00:00Z' }), true); // Friday
  assert.equal(fits({ ...weekdays, start: '2027-01-17T09:00:00Z' }), false); // Sunday
});

test('closing at midnight allows an appointment to end at midnight but not later', () => {
  const late = { timezone: 'Europe/London', hours: '12:00-24:00' };
  assert.equal(fits({ ...late, start: '2027-01-15T23:00:00Z', minutes: 60 }), true);
  assert.equal(fits({ ...late, start: '2027-01-15T23:00:00Z', minutes: 61 }), false);
});

test('the weekday comes from the local date, not the UTC date', () => {
  // 23:30 UTC on Sunday is 08:30 on Monday in Tokyo.
  const tokyo = { timezone: 'Asia/Tokyo', hours: '08:00-18:00', minutes: 60 };
  const start = '2027-01-17T23:30:00Z';
  assert.equal(fits({ ...tokyo, start, days: [1] }), true);
  assert.equal(fits({ ...tokyo, start, days: [7] }), false);
});

test('opening and closing times follow the clocks going forward', () => {
  // New York moves from UTC-5 to UTC-4 at 02:00 on 14 March 2027.
  const newYork = { timezone: 'America/New_York', hours: '08:00-18:00', minutes: 60 };
  assert.equal(fits({ ...newYork, start: '2027-03-13T13:00:00Z' }), true);
  assert.equal(fits({ ...newYork, start: '2027-03-13T12:00:00Z' }), false);
  assert.equal(fits({ ...newYork, start: '2027-03-14T12:00:00Z' }), true);
  assert.equal(fits({ ...newYork, start: '2027-03-14T21:00:00Z' }), true);
  assert.equal(fits({ ...newYork, start: '2027-03-14T22:00:00Z' }), false);
});

test('opening and closing times follow the clocks going back', () => {
  // New York moves from UTC-4 to UTC-5 at 02:00 on 7 November 2027.
  const newYork = { timezone: 'America/New_York', hours: '08:00-18:00', minutes: 60 };
  assert.equal(fits({ ...newYork, start: '2027-11-06T12:00:00Z' }), true);
  assert.equal(fits({ ...newYork, start: '2027-11-07T12:00:00Z' }), false);
  assert.equal(fits({ ...newYork, start: '2027-11-07T13:00:00Z' }), true);
  assert.equal(fits({ ...newYork, start: '2027-11-07T22:00:00Z' }), true);
});

test('duration is elapsed time when the clocks change during an appointment', () => {
  const newYork = { timezone: 'America/New_York', hours: '00:00-04:00' };
  // Midnight to 04:00 lasts three hours in March and five in November.
  assert.equal(fits({ ...newYork, start: '2027-03-14T05:00:00Z', minutes: 180 }), true);
  assert.equal(fits({ ...newYork, start: '2027-03-14T05:00:00Z', minutes: 181 }), false);
  assert.equal(fits({ ...newYork, start: '2027-11-07T04:00:00Z', minutes: 300 }), true);
  assert.equal(fits({ ...newYork, start: '2027-11-07T04:00:00Z', minutes: 301 }), false);
});
