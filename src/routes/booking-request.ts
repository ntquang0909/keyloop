import { DomainError, type ErrorDetail } from '../errors.ts';
import type { BookingRequest } from '../services/booking-service.ts';

const ID_FIELDS = ['customerId', 'vehicleId', 'serviceTypeId', 'dealershipId'] as const;
const KNOWN_FIELDS: ReadonlySet<string> = new Set([...ID_FIELDS, 'startTime']);

// Seconds may be left out or zero. Temporal alone would accept looser formats.
const WHOLE_MINUTE_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::00(?:\.0{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Checks the request body and reports every invalid field at once. */
export function parseBookingRequest(body: unknown): BookingRequest {
  const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
  const fields: Record<string, unknown> = isObject ? { ...body } : {};
  const details: ErrorDetail[] = [];

  const readId = (field: (typeof ID_FIELDS)[number]): number => {
    const value = fields[field];
    if (isId(value)) return value;
    details.push({
      field,
      message: value === undefined ? 'is required' : 'must be a positive integer',
    });
    return 0;
  };

  const readStartTime = (): number => {
    const value = fields['startTime'];
    const startAt = parseStartTime(value);
    if (startAt !== undefined) return startAt;
    details.push({
      field: 'startTime',
      message:
        value === undefined
          ? 'is required'
          : 'must be an ISO 8601 date and time on a whole minute with a UTC offset, such as 2027-01-15T09:00:00Z',
    });
    return 0;
  };

  // Placeholder zeros never escape: any recorded detail throws below.
  const request = {
    customerId: readId('customerId'),
    vehicleId: readId('vehicleId'),
    serviceTypeId: readId('serviceTypeId'),
    dealershipId: readId('dealershipId'),
    startAt: readStartTime(),
  };
  for (const field of Object.keys(fields)) {
    if (!KNOWN_FIELDS.has(field)) details.push({ field, message: 'is not a recognised field' });
  }

  if (details.length > 0) {
    throw new DomainError(
      'VALIDATION_ERROR',
      isObject
        ? 'Request has invalid fields'
        : 'Request body must be a JSON object sent as application/json',
      details,
    );
  }
  return request;
}

/** Parses an ID from a URL path, where it arrives as text. */
export function parseAppointmentId(text: string): number {
  const id = Number(text);
  if (!/^[1-9]\d*$/.test(text) || !isId(id)) {
    throw new DomainError('VALIDATION_ERROR', 'Request has invalid fields', [
      { field: 'id', message: 'must be a positive integer' },
    ]);
  }
  return id;
}

function isId(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

/** Returns UTC epoch milliseconds, or undefined if the value is not acceptable. */
function parseStartTime(value: unknown): number | undefined {
  if (typeof value !== 'string' || !WHOLE_MINUTE_WITH_OFFSET.test(value)) return undefined;
  try {
    return Temporal.Instant.from(value).epochMilliseconds;
  } catch {
    return undefined; // Well formed, but not a real date or time.
  }
}
