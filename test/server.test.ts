import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { test } from 'node:test';
import { tempDatabasePath } from './support/database.ts';
import { request } from './support/http.ts';
import { run, runServer } from './support/process.ts';

test('the server starts, answers a request and exits cleanly on SIGTERM', async (t) => {
  const server = await runServer(t, tempDatabasePath(t));
  const { status } = await request(`${server.url}/appointments/1`);
  assert.equal(status, 404);

  server.child.kill('SIGTERM');
  assert.equal(await server.exited, 0);
  assert.equal(server.logs.at(-1).message, 'server stopped');
});

test('an invalid configuration value stops startup with a clear message', async (t) => {
  const databasePath = tempDatabasePath(t);
  const server = run(t, 'src/server.ts', { PORT: 'http', DATABASE_PATH: databasePath });
  assert.equal(await server.exited, 1);
  assert.equal(server.logs.length, 1);
  assert.equal(server.logs[0].message, 'startup failed');
  assert.match(server.logs[0].error, /PORT must be a whole number from 0 to 65535, but is "http"/);
  assert.equal(existsSync(databasePath), false);
});

test('a port that is already in use stops startup with an error', async (t) => {
  const blocker = createServer().listen(0);
  t.after(() => blocker.close());
  await new Promise((resolve) => blocker.once('listening', resolve));
  const { port } = blocker.address() as AddressInfo;

  const server = run(t, 'src/server.ts', {
    PORT: String(port),
    DATABASE_PATH: tempDatabasePath(t),
  });
  assert.equal(await server.exited, 1);
  assert.match(server.logs[0].error, /EADDRINUSE/);
});
