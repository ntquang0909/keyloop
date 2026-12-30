import type { DatabaseSync } from 'node:sqlite';

/** Times are UTC epoch milliseconds. */
export interface Appointment {
  id: number;
  status: 'CONFIRMED';
  customerId: number;
  vehicleId: number;
  serviceTypeId: number;
  dealershipId: number;
  serviceBayId: number;
  technicianId: number;
  startAt: number;
  endAt: number;
  createdAt: number;
}

/** Includes `startAt` but not `endAt`, so back-to-back slots do not overlap. */
export interface Slot {
  startAt: number;
  endAt: number;
}

export interface AppointmentRepository {
  isVehicleBooked(vehicleId: number, slot: Slot): boolean;
  /** Returns the lowest ID of the dealership's bays that are free for the whole slot. */
  findFreeBay(dealershipId: number, slot: Slot): number | undefined;
  /** Returns the lowest ID of the dealership's free technicians with the qualification. */
  findFreeTechnician(
    dealershipId: number,
    qualificationId: number,
    slot: Slot,
  ): number | undefined;
  insert(appointment: Omit<Appointment, 'id'>): Appointment;
  findById(id: number): Appointment | undefined;
}

const OVERLAPS_SLOT = 'a.start_at < :endAt AND a.end_at > :startAt';

export function createAppointmentRepository(db: DatabaseSync): AppointmentRepository {
  const vehicleOverlap = db.prepare(`
    SELECT 1 FROM appointments a WHERE a.vehicle_id = :vehicleId AND ${OVERLAPS_SLOT} LIMIT 1`);
  const freeBay = db.prepare(`
    SELECT b.id FROM service_bays b
    WHERE b.dealership_id = :dealershipId
      AND NOT EXISTS (
        SELECT 1 FROM appointments a WHERE a.service_bay_id = b.id AND ${OVERLAPS_SLOT})
    ORDER BY b.id LIMIT 1`);
  const freeTechnician = db.prepare(`
    SELECT t.id FROM technicians t
    JOIN technician_qualifications q
      ON q.technician_id = t.id AND q.qualification_id = :qualificationId
    WHERE t.dealership_id = :dealershipId
      AND NOT EXISTS (
        SELECT 1 FROM appointments a WHERE a.technician_id = t.id AND ${OVERLAPS_SLOT})
    ORDER BY t.id LIMIT 1`);
  const insertAppointment = db.prepare(`
    INSERT INTO appointments
      (status, customer_id, vehicle_id, service_type_id, dealership_id,
       service_bay_id, technician_id, start_at, end_at, created_at)
    VALUES
      (:status, :customerId, :vehicleId, :serviceTypeId, :dealershipId,
       :serviceBayId, :technicianId, :startAt, :endAt, :createdAt)`);
  const appointmentById = db.prepare(`
    SELECT id, status, customer_id AS customerId, vehicle_id AS vehicleId,
           service_type_id AS serviceTypeId, dealership_id AS dealershipId,
           service_bay_id AS serviceBayId, technician_id AS technicianId,
           start_at AS startAt, end_at AS endAt, created_at AS createdAt
    FROM appointments WHERE id = ?`);

  return {
    isVehicleBooked: (vehicleId, { startAt, endAt }) =>
      vehicleOverlap.get({ vehicleId, startAt, endAt }) !== undefined,
    findFreeBay: (dealershipId, { startAt, endAt }) =>
      freeBay.get({ dealershipId, startAt, endAt })?.['id'] as number | undefined,
    findFreeTechnician: (dealershipId, qualificationId, { startAt, endAt }) =>
      freeTechnician.get({ dealershipId, qualificationId, startAt, endAt })?.['id'] as
        | number
        | undefined,
    insert(appointment) {
      const { lastInsertRowid } = insertAppointment.run({ ...appointment });
      return { id: Number(lastInsertRowid), ...appointment };
    },
    findById: (id) => appointmentById.get(id) as Appointment | undefined,
  };
}
