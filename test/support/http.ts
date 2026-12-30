import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import { createApp } from '../../src/app.ts';
import { assertMatchesContract } from './contract.ts';

export const NOW = '2027-01-01T00:00:00Z';

export interface ApiResponse {
  status: number;
  headers: Headers;
  // Tests assert on the parsed body, so its shape is deliberately open.
  body: any;
}

export interface TestApi {
  url: string;
  /** Parsed log entries written so far. */
  logs: () => any[];
  get(path: string): Promise<ApiResponse>;
  /** Sends a string as is, and anything else as JSON. */
  post(path: string, body: unknown): Promise<ApiResponse>;
}

/** Sends a request and checks that the response matches `openapi.yaml`. */
export async function request(url: string, init: RequestInit = {}): Promise<ApiResponse> {
  const response = await fetch(url, init);
  const { status, headers } = response;
  const body = await response.json();
  const { pathname: path } = new URL(url);
  assertMatchesContract({ method: init.method ?? 'GET', path, status, headers, body });
  return { status, headers, body };
}

export function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<ApiResponse> {
  return request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** Starts the real app on a free port, with the clock fixed at `now`. */
export async function startApi(t: TestContext, db: DatabaseSync, now = NOW): Promise<TestApi> {
  const output = t.mock.method(console, 'log', () => {});
  const app = createApp({ db, now: () => Date.parse(now) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    logs: () => output.mock.calls.map((call) => JSON.parse(String(call.arguments[0]))),
    get: (path) => request(url + path),
    post: (path, body) => postJson(url + path, body),
  };
}
