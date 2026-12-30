export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'MALFORMED_JSON'
  | 'CUSTOMER_NOT_FOUND'
  | 'VEHICLE_NOT_FOUND'
  | 'SERVICE_TYPE_NOT_FOUND'
  | 'DEALERSHIP_NOT_FOUND'
  | 'APPOINTMENT_NOT_FOUND'
  | 'ROUTE_NOT_FOUND'
  | 'VEHICLE_ALREADY_BOOKED'
  | 'NO_BAY_AVAILABLE'
  | 'NO_TECHNICIAN_AVAILABLE'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'VEHICLE_NOT_OWNED_BY_CUSTOMER'
  | 'START_TIME_NOT_IN_FUTURE'
  | 'OUTSIDE_OPENING_HOURS'
  | 'SERVICE_BUSY';

export interface ErrorDetail {
  field: string;
  message: string;
}

/** An expected failure whose code and message are safe to show to the client. */
export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly details: readonly ErrorDetail[] | undefined;

  constructor(code: ErrorCode, message: string, details?: readonly ErrorDetail[]) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}
