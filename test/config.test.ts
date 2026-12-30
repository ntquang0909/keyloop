import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig } from '../src/config.ts';
import { log } from '../src/logger.ts';

test('defaults apply when nothing is set', () => {
  assert.deepEqual(loadConfig({}), {
    port: 3000,
    databasePath: './data/scheduler.db',
    busyTimeoutMs: 2000,
  });
});

test('values are read from the environment', () => {
  assert.deepEqual(
    loadConfig({ PORT: '8081', DATABASE_PATH: '/tmp/x.db', DB_BUSY_TIMEOUT_MS: '50' }),
    { port: 8081, databasePath: '/tmp/x.db', busyTimeoutMs: 50 },
  );
});

for (const value of ['', 'abc', '-1', '1.5', '65536', '0x50', ' 80']) {
  test(`PORT "${value}" is rejected`, () => {
    assert.throws(() => loadConfig({ PORT: value }), /PORT must be a whole number from 0 to 65535/);
  });
}

test('every invalid value is reported together', () => {
  assert.throws(
    () => loadConfig({ PORT: 'x', DATABASE_PATH: '', DB_BUSY_TIMEOUT_MS: 'soon' }),
    (error: Error) =>
      ['PORT', 'DATABASE_PATH', 'DB_BUSY_TIMEOUT_MS'].every((name) => error.message.includes(name)),
  );
});

test('each log entry is one line of JSON', (t) => {
  const write = t.mock.method(console, 'log', () => {});
  log('info', 'two\nlines', { port: 1 });
  const line = String(write.mock.calls[0]?.arguments[0]);
  assert.ok(!line.includes('\n'));
  const entry = JSON.parse(line);
  assert.equal(entry.level, 'info');
  assert.equal(entry.message, 'two\nlines');
  assert.equal(entry.port, 1);
  assert.ok(!Number.isNaN(Date.parse(entry.time)));
});
