import type { RequestHandler } from 'express';
import type { BookingMetrics } from '../metrics.ts';

export function serveMetrics(metrics: BookingMetrics): RequestHandler {
  return (_req, res) => {
    res.set('Cache-Control', 'no-store').json(metrics.snapshot());
  };
}
