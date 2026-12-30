import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { suite, test, type TestContext } from 'node:test';
import { tempDatabasePath } from './support/database.ts';
import { request } from './support/http.ts';
import { run, runServer } from './support/process.ts';

const ROOT = join(import.meta.dirname, '..');
const DATA = join(ROOT, 'data');

/** Starts the script with its own temporary directory, so that leftovers are visible. */
function startDemo(t: TestContext, baseUrl?: string) {
  const temp = mkdtempSync(join(tmpdir(), 'demo-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const { BASE_URL: _, ...env } = process.env;
  const child = spawn('bash', [join(ROOT, 'scripts/demo.sh')], {
    cwd: temp,
    // Node.js colours some output when it runs in a terminal, which must not break the script.
    env: { ...env, FORCE_COLOR: '1', TMPDIR: temp, ...(baseUrl === undefined ? {} : { BASE_URL: baseUrl }) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true, // In its own process group, as in a terminal.
  });
  const signalGroup = (signal: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, signal);
    } catch {
      // Every process in the group has ended.
    }
  };
  t.after(() => signalGroup('SIGKILL'));

  const result = { code: null as number | null, output: '', leftovers: [] as string[] };
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (text: string) => (result.output += text));
  }
  const finished = once(child, 'close').then(([code]) => {
    result.code = code as number | null;
    result.leftovers = readdirSync(temp);
    return result;
  });
  return { child, result, finished, signalGroup };
}

const runDemo = (t: TestContext, baseUrl?: string) => startDemo(t, baseUrl).finished;

function describeData() {
  if (!existsSync(DATA)) return undefined;
  return readdirSync(DATA).map((name) => {
    const { size, mtimeMs } = statSync(join(DATA, name));
    return { name, size, mtimeMs };
  });
}

async function assertNothingRuns(output: string): Promise<void> {
  const url = /Started a temporary server at (\S+)/.exec(output)?.[1];
  assert.ok(url, output);
  await assert.rejects(fetch(url), { name: 'TypeError', message: 'fetch failed' });
}

suite('Demonstrate the API with one command', () => {
  test('Run without configuration, and run repeatedly', async (t) => {
    const dataBefore = describeData();
    for (let count = 0; count < 2; count++) {
      const { code, output, leftovers } = await runDemo(t);
      assert.equal(code, 0, output);
      assert.match(output, /Every step succeeded/);
      assert.deepEqual(leftovers, []);
      await assertNothingRuns(output);
    }
    assert.deepEqual(describeData(), dataBefore);
  });

  test('Ctrl+C stops the server and deletes the database', async (t) => {
    const { child, result, finished, signalGroup } = startDemo(t);
    while (!result.output.includes('Started a temporary server')) await once(child.stdout, 'data');
    signalGroup('SIGINT');
    const { code, output, leftovers } = await finished;
    assert.notEqual(code, 0, output);
    assert.deepEqual(leftovers, []);
    await assertNothingRuns(output);
  });

  test('Unexpected response', async (t) => {
    // Confirms any booking, but fails to read it back.
    const server = createServer((req, res) => {
      res.statusCode = req.method === 'POST' ? 201 : 500;
      res.end(JSON.stringify({ id: 1, status: 'CONFIRMED' }));
    }).listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;

    const { code, output, leftovers } = await runDemo(t, `http://127.0.0.1:${port}`);
    assert.equal(code, 1, output);
    assert.match(output, /FAILED at step "Read it back": expected status 200, but got 500/);
    assert.deepEqual(leftovers, []);
  });
});

suite('Demonstrate against a running server', () => {
  test('Existing server', async (t) => {
    const path = tempDatabasePath(t);
    assert.equal(await run(t, 'src/seed.ts', { DATABASE_PATH: path }).exited, 0);
    const { url } = await runServer(t, path);
    for (let count = 1; count <= 2; count++) {
      const { code, output, leftovers } = await runDemo(t, url);
      assert.equal(code, 0, output);
      assert.match(output, /This creates a real booking there/);
      assert.doesNotMatch(output, /Started a temporary server/);
      assert.deepEqual(leftovers, []);
      const { body } = await request(`${url}/metrics`);
      assert.equal(body.bookings.confirmed, count);
    }
  });

  test('Server cannot be reached', async (t) => {
    // A port that was free a moment ago refuses connections.
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');

    const { code, output } = await runDemo(t, `http://127.0.0.1:${port}`);
    assert.equal(code, 1, output);
    assert.match(output, /cannot reach the server at http:\/\/127\.0\.0\.1/);
  });
});
