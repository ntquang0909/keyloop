import type { DatabaseSync } from 'node:sqlite';

export interface Vehicle {
  id: number;
  customerId: number;
}

export interface ServiceType {
  id: number;
  durationMinutes: number;
  requiredQualificationId: number;
}

export interface OpeningHours {
  /** 1 (Monday) to 7 (Sunday). */
  dayOfWeek: number;
  /** Minutes from local midnight. */
  opensAt: number;
  /** Minutes from local midnight, up to 1440 for closing at midnight. */
  closesAt: number;
}

export interface Dealership {
  id: number;
  timezone: string;
  openingHours: OpeningHours[];
}

export interface ReferenceRepository {
  customerExists(id: number): boolean;
  findVehicle(id: number): Vehicle | undefined;
  findServiceType(id: number): ServiceType | undefined;
  findDealership(id: number): Dealership | undefined;
}

export function createReferenceRepository(db: DatabaseSync): ReferenceRepository {
  const customer = db.prepare('SELECT id FROM customers WHERE id = ?');
  const vehicle = db.prepare('SELECT id, customer_id AS customerId FROM vehicles WHERE id = ?');
  const serviceType = db.prepare(`
    SELECT id, duration_minutes AS durationMinutes,
           required_qualification_id AS requiredQualificationId
    FROM service_types WHERE id = ?`);
  const dealership = db.prepare('SELECT id, timezone FROM dealerships WHERE id = ?');
  const openingHours = db.prepare(`
    SELECT day_of_week AS dayOfWeek, opens_at AS opensAt, closes_at AS closesAt
    FROM opening_hours WHERE dealership_id = ?`);

  return {
    customerExists: (id) => customer.get(id) !== undefined,
    findVehicle: (id) => vehicle.get(id) as Vehicle | undefined,
    findServiceType: (id) => serviceType.get(id) as ServiceType | undefined,
    findDealership(id) {
      const row = dealership.get(id) as Omit<Dealership, 'openingHours'> | undefined;
      if (row === undefined) return undefined;
      return { ...row, openingHours: openingHours.all(id) as unknown as OpeningHours[] };
    },
  };
}
