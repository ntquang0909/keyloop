import type { DatabaseSync } from 'node:sqlite';

export interface Overlap {
  resource: 'bay' | 'technician' | 'vehicle';
  resourceId: number;
  firstId: number;
  secondId: number;
}

const COLUMNS = { bay: 'service_bay_id', technician: 'technician_id', vehicle: 'vehicle_id' };

/** Lists every pair of appointments that share a resource at the same time. */
export function findOverlaps(db: DatabaseSync): Overlap[] {
  const selects = Object.entries(COLUMNS).map(
    ([resource, column]) => `
      SELECT '${resource}' AS resource, a.${column} AS resourceId,
             a.id AS firstId, b.id AS secondId
      FROM appointments a JOIN appointments b
        ON a.${column} = b.${column} AND a.id < b.id
       AND a.start_at < b.end_at AND b.start_at < a.end_at`,
  );
  const rows = db.prepare(selects.join(' UNION ALL ')).all();
  return rows.map((row) => ({ ...row })) as unknown as Overlap[];
}
