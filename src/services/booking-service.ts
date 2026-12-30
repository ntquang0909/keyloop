import type { DatabaseSync } from 'node:sqlite';
import { inImmediateTransaction } from '../db/transaction.ts';
import { DomainError } from '../errors.ts';
import {
  createAppointmentRepository,
  type Appointment,
} from '../repositories/appointment-repository.ts';
import { createReferenceRepository } from '../repositories/reference-repository.ts';
import { fitsOpeningHours } from './opening-hours.ts';

/** `startAt` is in UTC epoch milliseconds. */
export interface BookingRequest {
  customerId: number;
  vehicleId: number;
  serviceTypeId: number;
  dealershipId: number;
  startAt: number;
}

export interface BookingService {
  book(request: BookingRequest): Appointment;
  getAppointment(id: number): Appointment;
}

/** Returns the current time as UTC epoch milliseconds. */
export type Clock = () => number;

export function createBookingService(db: DatabaseSync, now: Clock): BookingService {
  const references = createReferenceRepository(db);
  const appointments = createAppointmentRepository(db);

  /** Must run inside a write transaction, so that what it reads stays true until it inserts. */
  function checkAndInsert(request: BookingRequest): Appointment {
    const { customerId, vehicleId, serviceTypeId, dealershipId, startAt } = request;

    if (!references.customerExists(customerId)) {
      throw new DomainError('CUSTOMER_NOT_FOUND', `Customer ${customerId} does not exist`);
    }
    const vehicle = references.findVehicle(vehicleId);
    if (vehicle === undefined) {
      throw new DomainError('VEHICLE_NOT_FOUND', `Vehicle ${vehicleId} does not exist`);
    }
    const serviceType = references.findServiceType(serviceTypeId);
    if (serviceType === undefined) {
      throw new DomainError(
        'SERVICE_TYPE_NOT_FOUND',
        `Service type ${serviceTypeId} does not exist`,
      );
    }
    const dealership = references.findDealership(dealershipId);
    if (dealership === undefined) {
      throw new DomainError('DEALERSHIP_NOT_FOUND', `Dealership ${dealershipId} does not exist`);
    }

    if (vehicle.customerId !== customerId) {
      throw new DomainError(
        'VEHICLE_NOT_OWNED_BY_CUSTOMER',
        `Vehicle ${vehicleId} does not belong to customer ${customerId}`,
      );
    }
    const createdAt = now();
    if (startAt <= createdAt) {
      throw new DomainError('START_TIME_NOT_IN_FUTURE', 'Start time must be in the future');
    }
    const slot = { startAt, endAt: startAt + serviceType.durationMinutes * 60_000 };
    if (!fitsOpeningHours(slot.startAt, slot.endAt, dealership.timezone, dealership.openingHours)) {
      throw new DomainError(
        'OUTSIDE_OPENING_HOURS',
        "The appointment does not fit within the dealership's opening hours",
      );
    }

    if (appointments.isVehicleBooked(vehicleId, slot)) {
      throw new DomainError(
        'VEHICLE_ALREADY_BOOKED',
        `Vehicle ${vehicleId} already has an appointment at that time`,
      );
    }
    const serviceBayId = appointments.findFreeBay(dealershipId, slot);
    if (serviceBayId === undefined) {
      throw new DomainError('NO_BAY_AVAILABLE', 'No service bay is free at that time');
    }
    const technicianId = appointments.findFreeTechnician(
      dealershipId,
      serviceType.requiredQualificationId,
      slot,
    );
    if (technicianId === undefined) {
      throw new DomainError(
        'NO_TECHNICIAN_AVAILABLE',
        'No qualified technician is free at that time',
      );
    }

    return appointments.insert({
      status: 'CONFIRMED',
      customerId,
      vehicleId,
      serviceTypeId,
      dealershipId,
      serviceBayId,
      technicianId,
      ...slot,
      createdAt,
    });
  }

  return {
    book: (request) => inImmediateTransaction(db, () => checkAndInsert(request)),
    getAppointment(id) {
      const appointment = appointments.findById(id);
      if (appointment === undefined) {
        throw new DomainError('APPOINTMENT_NOT_FOUND', `Appointment ${id} does not exist`);
      }
      return appointment;
    },
  };
}
