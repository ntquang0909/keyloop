import assert from 'node:assert/strict';
import { suite, test } from 'node:test';
import { DomainError } from '../src/errors.ts';
import { parseBookingRequest } from '../src/routes/booking-request.ts';

const VALID = {
  customerId: 1,
  vehicleId: 2,
  serviceTypeId: 3,
  dealershipId: 4,
  startTime: '2027-01-15T09:00:00Z',
};

function invalidFields(body: unknown): string[] {
  try {
    parseBookingRequest(body);
  } catch (error) {
    assert.ok(error instanceof DomainError);
    assert.equal(error.code, 'VALIDATION_ERROR');
    return (error.details ?? []).map(({ field }) => field);
  }
  return assert.fail('expected the request to be rejected');
}

test('a valid request is parsed', () => {
  const { startTime, ...ids } = VALID;
  assert.deepEqual(parseBookingRequest(VALID), { ...ids, startAt: Date.parse(startTime) });
});

suite('request format', () => {
  test('several invalid fields are all named', () => {
    const { vehicleId: _omitted, ...rest } = VALID;
    assert.deepEqual(invalidFields({ ...rest, customerId: '1' }), ['customerId', 'vehicleId']);
  });

  test('unrecognised fields are named', () => {
    assert.deepEqual(invalidFields({ ...VALID, technicianId: 1 }), ['technicianId']);
    assert.deepEqual(invalidFields(JSON.parse('{"__proto__": 1}')).at(-1), '__proto__');
  });

  for (const id of [0, -1, 1.5, '1', null, true, [1], 2 ** 53]) {
    test(`ID ${JSON.stringify(id)} is rejected`, () => {
      assert.deepEqual(invalidFields({ ...VALID, dealershipId: id }), ['dealershipId']);
    });
  }

  for (const body of [undefined, null, [], 'text', 5]) {
    test(`body ${JSON.stringify(body)} is missing every field`, () => {
      assert.deepEqual(invalidFields(body), Object.keys(VALID));
    });
  }
});

suite('start time format', () => {
  const accepted: Record<string, string> = {
    '2027-01-15T09:07:00+07:00': '2027-01-15T02:07:00Z',
    '2027-01-15T09:00:00-05:30': '2027-01-15T14:30:00Z',
    '2027-01-15T09:00Z': '2027-01-15T09:00:00Z',
    '2027-01-15T09:00:00.000Z': '2027-01-15T09:00:00Z',
    '2028-02-29T09:00:00Z': '2028-02-29T09:00:00Z',
  };
  for (const [startTime, expected] of Object.entries(accepted)) {
    test(`${startTime} is accepted`, () => {
      assert.equal(parseBookingRequest({ ...VALID, startTime }).startAt, Date.parse(expected));
    });
  }

  const rejected = [
    '2027-01-15T09:00:00', // no offset
    '2027-01-15T09:00:30Z', // seconds
    '2027-01-15T09:00:00.001Z', // fraction of a second
    '2027-02-30T09:00:00Z', // no such date
    '2027-02-29T09:00:00Z', // not a leap year
    '2027-01-15T24:00:00Z',
    '2027-01-15T09:60:00Z',
    '2027-01-15T09:00:00+25:00',
    '2027-01-15',
    '2027-01-15 09:00:00Z',
    '20270115T090000Z',
    '2027-01-15T09:00:00+00:00[Europe/London]',
    '2027-01-15T09:00:00Z\n',
    'tomorrow',
    '',
    1_800_000_000_000,
    null,
    undefined,
  ];
  for (const startTime of rejected) {
    test(`${JSON.stringify(startTime)} is rejected`, () => {
      assert.deepEqual(invalidFields({ ...VALID, startTime }), ['startTime']);
    });
  }
});
