// Runs the real app in its own process, with its own database connection. For
// each job it waits for the shared start time, then books through its own API.
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.ts';
import { openDatabase } from '../../src/db/connection.ts';
import { postJson } from './http.ts';

export interface RaceJob {
  /** When every worker sends its first request, in epoch milliseconds. */
  releaseAt: number;
  /** Sent one after another. */
  bookings: object[];
}

export interface RaceResult {
  status: number;
  body: any;
}

console.log = () => {};
const db = openDatabase(process.argv[2]!, 30_000);
const server = createApp({ db, now: () => Date.parse('2027-01-01T00:00:00Z') }).listen(
  0,
  '127.0.0.1',
  () => process.send!('ready'),
);

process.on('message', async ({ releaseAt, bookings }: RaceJob) => {
  const { port } = server.address() as AddressInfo;
  const results: RaceResult[] = [];
  while (Date.now() < releaseAt); // A timer would release workers less precisely.
  for (const booking of bookings) {
    const { status, body } = await postJson(`http://127.0.0.1:${port}/appointments`, booking);
    results.push({ status, body });
  }
  process.send!(results);
});
