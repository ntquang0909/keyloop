import type { DatabaseSync } from 'node:sqlite';
import { DomainError } from '../errors.ts';

const SQLITE_BUSY = 5;

/**
 * Runs `work` while holding SQLite's write lock from the start, so nothing it
 * reads can be changed by another connection before it commits.
 *
 * Throws SERVICE_BUSY if the lock is not free within the busy timeout.
 */
export function inImmediateTransaction<T>(db: DatabaseSync, work: () => T): T {
  try {
    db.exec('BEGIN IMMEDIATE');
  } catch (error) {
    if (isBusy(error)) {
      throw new DomainError('SERVICE_BUSY', 'The service is busy; try again shortly');
    }
    throw error;
  }
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    // SQLite may already have rolled back by itself, for example on a full disk.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function isBusy(error: unknown): boolean {
  if (!(error instanceof Error) || !('errcode' in error)) return false;
  // The low byte is the primary result code; the rest narrows down the cause.
  return typeof error.errcode === 'number' && (error.errcode & 0xff) === SQLITE_BUSY;
}
