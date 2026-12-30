import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { log } from '../logger.ts';
import type { BookingMetrics, BookingOutcome } from '../metrics.ts';

/** Fields that handlers add to the request's log entry. */
export interface RequestLocals {
  requestId: string;
  isBooking?: boolean;
  appointmentId?: number;
  errorCode?: string;
}

export type LoggedResponse = Response<unknown, RequestLocals & Record<string, unknown>>;

/** Covers UUIDs and common trace IDs, and is safe to write to logs. */
const USABLE_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Gives each request an ID, then logs it once, when its response has been sent
 * or its connection closes. Bookings are also counted in the metrics.
 */
export function createRequestLogger(metrics: BookingMetrics) {
  return (req: Request, res: LoggedResponse, next: NextFunction): void => {
    const startedAt = performance.now();
    const { method, path } = req;
    const callerId = req.get('X-Request-ID');
    const requestId =
      callerId !== undefined && USABLE_REQUEST_ID.test(callerId) ? callerId : randomUUID();
    res.locals.requestId = requestId;
    res.set('X-Request-ID', requestId);

    res.on('close', () => {
      const { isBooking, appointmentId, errorCode } = res.locals;
      const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
      const bookingOutcome = isBooking ? toBookingOutcome(res.statusCode) : undefined;
      log('info', 'request completed', {
        requestId,
        method,
        path,
        status: res.statusCode,
        durationMs,
        appointmentId,
        errorCode,
        bookingOutcome,
      });
      if (bookingOutcome !== undefined) metrics.recordBooking(bookingOutcome, durationMs);
    });
    next();
  };
}

/** Must run before body parsing, so that unreadable bookings are marked too. */
export function markBooking(_req: Request, res: LoggedResponse, next: NextFunction): void {
  res.locals.isBooking = true;
  next();
}

function toBookingOutcome(status: number): BookingOutcome {
  switch (status) {
    case 201:
      return 'confirmed';
    case 409:
      return 'conflict';
    case 503:
      return 'busy';
    case 500:
      return 'error';
    default:
      return 'rejected';
  }
}
