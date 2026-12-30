import type { DatabaseSync } from 'node:sqlite';
import express, { type Express } from 'express';
import { createAppointmentRoutes } from './routes/appointments.ts';
import { handleErrors, rejectUnknownRoute } from './routes/error-handler.ts';
import { logRequests } from './routes/request-logger.ts';
import { createBookingService, type Clock } from './services/booking-service.ts';

export interface AppDependencies {
  /** An open database with the schema applied. */
  db: DatabaseSync;
  now: Clock;
}

export function createApp({ db, now }: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(logRequests);
  // Not strict, so valid JSON that is not an object is reported as such.
  app.use(express.json({ limit: '10kb', strict: false }));
  app.use('/appointments', createAppointmentRoutes(createBookingService(db, now)));
  app.use(rejectUnknownRoute);
  app.use(handleErrors);
  return app;
}
