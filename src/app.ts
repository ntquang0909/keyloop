import type { DatabaseSync } from 'node:sqlite';
import express, { type Express } from 'express';
import { createBookingMetrics } from './metrics.ts';
import { createAppointmentRoutes } from './routes/appointments.ts';
import { handleErrors, rejectUnknownRoute } from './routes/error-handler.ts';
import { serveMetrics } from './routes/metrics.ts';
import { createRequestLogger, markBooking } from './routes/request-logger.ts';
import { createBookingService, type Clock } from './services/booking-service.ts';

export interface AppDependencies {
  /** An open database with the schema applied. */
  db: DatabaseSync;
  now: Clock;
}

export function createApp({ db, now }: AppDependencies): Express {
  const metrics = createBookingMetrics(now());
  const app = express();
  app.disable('x-powered-by');
  // Only the documented paths and statuses exist: no aliases such as
  // `/Appointments/`, and no 304 responses.
  app.enable('strict routing');
  app.enable('case sensitive routing');
  app.disable('etag');

  app.use(createRequestLogger(metrics));
  // Only bookings have a body. Not strict, so valid JSON that is not an object
  // is reported as such.
  app.post('/appointments', markBooking, express.json({ limit: '10kb', strict: false }));
  app.use(createAppointmentRoutes(createBookingService(db, now)));
  app.get('/metrics', serveMetrics(metrics));
  app.use(rejectUnknownRoute);
  app.use(handleErrors);
  return app;
}
