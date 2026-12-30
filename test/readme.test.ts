import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openapi } from './support/contract.ts';
import { openTestDatabase, tempDatabasePath } from './support/database.ts';
import { postJson, startApi } from './support/http.ts';
import { run } from './support/process.ts';

const README = readFileSync(join(import.meta.dirname, '../README.md'), 'utf8');

/** Parses the only JSON example that contains the text. */
function jsonExample(text: string): any {
  const blocks = [...README.matchAll(/```json\n(.*?)```/gs)].map(([, block]) => block!);
  const matching = blocks.filter((block) => block.includes(text));
  assert.equal(matching.length, 1, text);
  return JSON.parse(matching[0]!);
}

/** Replaces every value with its type, leaving only the shape. */
const shape = (value: any): unknown =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).map(([key, inner]) => [key, shape(inner)])
    : typeof value;

async function bookDocumentedExample(t: TestContext) {
  const path = tempDatabasePath(t);
  assert.equal(await run(t, 'src/seed.ts', { DATABASE_PATH: path }).exited, 0);
  const api = await startApi(t, openTestDatabase(t, path));
  const booking = /-d '(\{.*\})'/.exec(README)![1]!;
  const response = await postJson(`${api.url}/appointments`, booking, { 'X-Request-ID': 'web-44' });
  assert.equal(response.status, 201);
  return { api, response };
}

test('the documented log line matches a real one', async (t) => {
  const { api } = await bookDocumentedExample(t);
  const example = jsonExample('"request completed"');
  const real = api.logs()[0];
  assert.deepEqual(shape(example), shape(real));
  const { time, durationMs } = example;
  assert.deepEqual({ ...real, time, durationMs }, example);
});

test('the documented responses have the same fields as real ones', async (t) => {
  const { api, response } = await bookDocumentedExample(t);
  assert.deepEqual(shape(jsonExample('"serviceBayId"')), shape(response.body));
  assert.deepEqual(shape(jsonExample('"startedAt"')), shape((await api.get('/metrics')).body));
});

test('the error table lists the same codes as openapi.yaml', () => {
  const codes = [...README.matchAll(/^\| [45]\d\d \| (.+?) \|/gm)].flatMap(([, cell]) =>
    [...cell!.matchAll(/`(\w+)`/g)].map(([, code]) => code),
  );
  assert.deepEqual(codes.sort(), [...openapi.components.schemas.ErrorCode.enum].sort());
});
