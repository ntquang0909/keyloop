import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/connection.ts';
import { applySchema } from './db/schema.ts';
import { describeError, log } from './logger.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;

function start(): void {
  const config = loadConfig(process.env);
  const db = openDatabase(config.databasePath, config.busyTimeoutMs);
  applySchema(db);
  const server = createServer(createApp({ db, now: Date.now }));

  server.on('error', (error) => {
    log('error', 'server failed', describeError(error));
    db.close();
    process.exitCode = 1;
  });
  server.listen(config.port, () => {
    log('info', 'server started', { port: (server.address() as AddressInfo).port });
  });

  let stopping = false;
  const stop = (signal: NodeJS.Signals): void => {
    if (stopping) return;
    stopping = true;
    log('info', 'server stopping', { signal });
    // Stops accepting connections, then waits for requests in progress.
    server.close(() => {
      db.close();
      log('info', 'server stopped');
    });
    setTimeout(() => {
      log('error', 'shutdown timed out; closing open connections');
      process.exitCode = 1;
      server.closeAllConnections();
    }, SHUTDOWN_TIMEOUT_MS).unref();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

try {
  start();
} catch (error) {
  log('error', 'startup failed', describeError(error));
  process.exitCode = 1;
}
