import type { NextFunction, Request } from 'express';
import { DomainError, type ErrorCode } from '../errors.ts';
import { describeError, log } from '../logger.ts';
import type { LoggedResponse } from './request-logger.ts';

export const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  MALFORMED_JSON: 400,
  CUSTOMER_NOT_FOUND: 404,
  VEHICLE_NOT_FOUND: 404,
  SERVICE_TYPE_NOT_FOUND: 404,
  DEALERSHIP_NOT_FOUND: 404,
  APPOINTMENT_NOT_FOUND: 404,
  ROUTE_NOT_FOUND: 404,
  VEHICLE_ALREADY_BOOKED: 409,
  NO_BAY_AVAILABLE: 409,
  NO_TECHNICIAN_AVAILABLE: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  VEHICLE_NOT_OWNED_BY_CUSTOMER: 422,
  START_TIME_NOT_IN_FUTURE: 422,
  OUTSIDE_OPENING_HOURS: 422,
  SERVICE_BUSY: 503,
};

const RETRY_AFTER_SECONDS = 1;

export function rejectUnknownRoute(): never {
  throw new DomainError('ROUTE_NOT_FOUND', 'No such endpoint');
}

/** Express recognises an error handler by its four parameters. */
export function handleErrors(
  error: unknown,
  _req: Request,
  res: LoggedResponse,
  next: NextFunction,
): void {
  const known = error instanceof DomainError ? error : fromExpressClientError(error);
  if (known === undefined) {
    log('error', 'unexpected error', {
      requestId: res.locals.requestId,
      ...describeError(error),
    });
  }
  if (res.headersSent) {
    next(error);
    return;
  }

  const code = known?.code ?? 'INTERNAL_ERROR';
  res.locals.errorCode = code;
  if (code === 'SERVICE_BUSY') res.set('Retry-After', String(RETRY_AFTER_SECONDS));
  res.status(known === undefined ? 500 : STATUS_BY_CODE[known.code]).json({
    error: {
      code,
      message: known?.message ?? 'An unexpected error occurred',
      details: known?.details,
    },
  });
}

/** Translates errors raised by Express itself, such as an oversized body. */
function fromExpressClientError(error: unknown): DomainError | undefined {
  if (!(error instanceof Error) || !('status' in error)) return undefined;
  const { status } = error;
  if (typeof status !== 'number' || status < 400 || status > 499) return undefined;

  if ('type' in error && error.type === 'entity.parse.failed') {
    return new DomainError('MALFORMED_JSON', 'Request body is not valid JSON');
  }
  if (status === 413) return new DomainError('PAYLOAD_TOO_LARGE', 'Request body is too large');
  if (status === 415) {
    return new DomainError('UNSUPPORTED_MEDIA_TYPE', 'Request body encoding is not supported');
  }
  return new DomainError('VALIDATION_ERROR', 'Request could not be read');
}
