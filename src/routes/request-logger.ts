import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { log } from '../logger.ts';

/** Fields that handlers add to the request's log entry. */
export interface RequestLocals {
  requestId: string;
  appointmentId?: number;
  errorCode?: string;
}

export type LoggedResponse = Response<unknown, RequestLocals & Record<string, unknown>>;

/** Logs each request once, when its response has been sent or its connection closes. */
export function logRequests(req: Request, res: LoggedResponse, next: NextFunction): void {
  const startedAt = performance.now();
  const { method, path } = req;
  res.locals.requestId = randomUUID();
  res.on('close', () => {
    const { requestId, appointmentId, errorCode } = res.locals;
    log('info', 'request completed', {
      requestId,
      method,
      path,
      status: res.statusCode,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      appointmentId,
      errorCode,
    });
  });
  next();
}
