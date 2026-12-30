import { Router, type Request } from 'express';
import type { Appointment } from '../repositories/appointment-repository.ts';
import type { BookingService } from '../services/booking-service.ts';
import { parseAppointmentId, parseBookingRequest } from './booking-request.ts';
import type { LoggedResponse } from './request-logger.ts';

export function createAppointmentRoutes(service: BookingService): Router {
  const router = Router({ strict: true, caseSensitive: true });

  router.post('/appointments', (req: Request, res: LoggedResponse) => {
    const appointment = service.book(parseBookingRequest(req.body));
    res.locals.appointmentId = appointment.id;
    res.status(201).location(`/appointments/${appointment.id}`).json(toResponse(appointment));
  });

  router.get('/appointments/:id', (req: Request<{ id: string }>, res: LoggedResponse) => {
    res.json(toResponse(service.getAppointment(parseAppointmentId(req.params.id))));
  });

  return router;
}

function toResponse({ startAt, endAt, createdAt, ...rest }: Appointment) {
  return {
    ...rest,
    startTime: new Date(startAt).toISOString(),
    endTime: new Date(endAt).toISOString(),
    createdAt: new Date(createdAt).toISOString(),
  };
}
