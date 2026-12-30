import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addDealership,
  countAppointments,
  openTestDatabase,
  tempDatabasePath,
} from './support/database.ts';
import type { RaceJob, RaceResult } from './support/race-worker.ts';

const WORKERS = 6;
const ROUNDS = 20;
const RELEASE_DELAY_MS = 20;

test('Requests race for the last slot', { timeout: 60_000 }, async (t) => {
  const path = tempDatabasePath(t);
  const db = openTestDatabase(t, path);
  db.exec(`
    INSERT INTO qualifications VALUES (1, 'General');
    INSERT INTO service_types VALUES (1, 'One hour', 60, 1);
    INSERT INTO customers VALUES (1, 'Customer');
  `);
  addDealership(db, { id: 1, bays: [1], technicians: { 1: [1] } });
  for (let vehicle = 1; vehicle <= WORKERS; vehicle++) {
    db.prepare('INSERT INTO vehicles VALUES (?, 1, ?)').run(vehicle, `V${vehicle}`);
  }

  const workers: ChildProcess[] = [];
  t.after(() => workers.forEach((worker) => worker.kill('SIGKILL')));
  for (let index = 0; index < WORKERS; index++) {
    workers.push(fork(join(import.meta.dirname, 'support/race-worker.ts'), [path]));
  }
  await Promise.all(workers.map((worker) => once(worker, 'message')));

  for (let round = 0; round < ROUNDS; round++) {
    // Each round competes for the same time on a different day.
    const startTime = new Date(Date.UTC(2027, 1, 1 + round, 9)).toISOString();
    const releaseAt = Date.now() + RELEASE_DELAY_MS;
    const results = await Promise.all(
      workers.map(async (worker, index) => {
        const reply = once(worker, 'message');
        const job: RaceJob = {
          releaseAt,
          booking: {
            customerId: 1,
            vehicleId: index + 1,
            serviceTypeId: 1,
            dealershipId: 1,
            startTime,
          },
        };
        worker.send(job);
        const [result] = await reply;
        return result as RaceResult;
      }),
    );

    const statuses = results.map(({ status }) => status).sort();
    assert.deepEqual(
      statuses,
      [201, ...Array<number>(WORKERS - 1).fill(409)],
      `round ${round + 1}: ${JSON.stringify(results)}`,
    );
    assert.equal(countAppointments(db), round + 1);
  }
});
