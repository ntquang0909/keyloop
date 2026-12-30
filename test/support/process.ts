import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { TestContext } from 'node:test';

const ROOT = join(import.meta.dirname, '../..');

export interface RunningProcess {
  child: ChildProcess;
  /** Parsed stdout lines, each of which must be a JSON object. */
  logs: any[];
  waitForLog(message: string): Promise<any>;
  /** Resolves with the exit code once all output has been read. */
  exited: Promise<number | null>;
}

export function run(t: TestContext, script: string, env: NodeJS.ProcessEnv): RunningProcess {
  const child = spawn(process.execPath, [join(ROOT, script)], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill('SIGKILL'));

  const logs: any[] = [];
  const lines = createInterface({ input: child.stdout! });
  lines.on('line', (line) => logs.push(JSON.parse(line)));
  const exited = once(child, 'close').then(([code]) => code as number | null);

  return {
    child,
    logs,
    exited,
    async waitForLog(message) {
      for (;;) {
        const entry = logs.find((candidate) => candidate.message === message);
        if (entry !== undefined) return entry;
        const ended = await Promise.race([
          once(lines, 'line').then(() => false),
          exited.then(() => true),
        ]);
        if (ended && !logs.some((candidate) => candidate.message === message)) {
          throw new Error(`Process ended without logging "${message}": ${JSON.stringify(logs)}`);
        }
      }
    },
  };
}

/** Starts the real server on a free port and waits until it accepts requests. */
export async function runServer(t: TestContext, databasePath: string) {
  const server = run(t, 'src/server.ts', { PORT: '0', DATABASE_PATH: databasePath });
  const { port } = await server.waitForLog('server started');
  return { ...server, url: `http://127.0.0.1:${port}` };
}
