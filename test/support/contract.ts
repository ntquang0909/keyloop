import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

/** The parsed `openapi.yaml`. Its shape is checked by an OpenAPI validator in contract.test.ts. */
export const openapi: any = parse(
  readFileSync(join(import.meta.dirname, '../../openapi.yaml'), 'utf8'),
);

// Not strict, because OpenAPI adds keywords such as `example` to JSON Schema.
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats.default(ajv);
ajv.addSchema(openapi, 'openapi');

const validators = new Map<string, ValidateFunction>();

/** Lists how a value breaks the schema at a JSON pointer in the document. */
export function schemaErrors(pointer: string, value: unknown): string[] {
  let validate = validators.get(pointer);
  if (validate === undefined) {
    validate = ajv.compile({ $ref: `openapi#${pointer}` });
    validators.set(pointer, validate);
  }
  if (validate(value)) return [];
  return (validate.errors ?? []).map(
    ({ instancePath, message, params }) =>
      `${instancePath || '/'} ${message} ${JSON.stringify(params)}`,
  );
}

/** Follows a `$ref`, returning the target and the JSON pointer to it. */
export function resolve(pointer: string): { pointer: string; value: any } {
  const value = pointer
    .split('/')
    .slice(1)
    .reduce((node, key) => node?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], openapi);
  return typeof value?.$ref === 'string' ? resolve(value.$ref.slice(1)) : { pointer, value };
}

const escape = (key: string): string => key.replaceAll('~', '~0').replaceAll('/', '~1');

export interface DocumentedOperation {
  /** For example `GET /appointments/{id}`. */
  name: string;
  method: string;
  pathPattern: RegExp;
  pointer: string;
  statuses: string[];
}

export const operations: DocumentedOperation[] = Object.entries<any>(openapi.paths).flatMap(
  ([path, methods]) =>
    Object.entries<any>(methods).map(([method, operation]) => ({
      name: `${method.toUpperCase()} ${path}`,
      method: method.toUpperCase(),
      pathPattern: new RegExp(`^${path.replaceAll(/\{\w+\}/g, '[^/]+')}$`),
      pointer: `/paths/${escape(path)}/${method}`,
      statuses: Object.keys(operation.responses),
    })),
);

/** Headers that belong to HTTP itself rather than to this API. */
const STANDARD_HEADERS = new Set([
  'connection',
  'content-length',
  'content-type',
  'date',
  'keep-alive',
  'transfer-encoding',
]);

export interface Exchange {
  method: string;
  path: string;
  status: number;
  headers: Headers;
  body: unknown;
}

/** Every operation and status seen so far, such as `GET /metrics 200`. */
export const exercised = new Set<string>();

/**
 * Fails unless the response is one that `openapi.yaml` describes. An endpoint
 * that is not in the document must not exist.
 */
export function assertMatchesContract({ method, path, status, headers, body }: Exchange): void {
  const operation = operations.find(
    (candidate) => candidate.method === method && candidate.pathPattern.test(path),
  );
  const label = `${method} ${path} returned ${status}`;
  let pointer = '/components/responses/RouteNotFound';
  if (operation === undefined) {
    assert.equal(status, 404, `${label}, but openapi.yaml does not describe this endpoint`);
  } else {
    assert.ok(
      operation.statuses.includes(String(status)),
      `${label}, which openapi.yaml does not describe for ${operation.name}`,
    );
    pointer = `${operation.pointer}/responses/${status}`;
  }

  const response = resolve(pointer);
  const problems: string[] = [];
  const documentedHeaders = Object.keys(response.value.headers);
  for (const name of documentedHeaders) {
    const header = resolve(`${response.pointer}/headers/${name}`);
    const value = headers.get(name);
    if (value !== null) {
      const errors = schemaErrors(`${header.pointer}/schema`, value);
      problems.push(...errors.map((error) => `header ${name}: ${error}`));
    } else if (header.value.required) {
      problems.push(`header ${name} is missing`);
    }
  }
  const allowed = new Set(documentedHeaders.map((name) => name.toLowerCase()));
  for (const name of headers.keys()) {
    if (!allowed.has(name) && !STANDARD_HEADERS.has(name)) {
      problems.push(`header ${name} is not documented`);
    }
  }
  if (!/^application\/json(;|$)/.test(headers.get('Content-Type') ?? '')) {
    problems.push(`Content-Type is ${headers.get('Content-Type')}`);
  }
  const schema = `${response.pointer}/content/application~1json/schema`;
  problems.push(...schemaErrors(schema, body).map((error) => `body: ${error}`));

  assert.deepEqual(problems, [], `${label}, which does not match openapi.yaml`);
  if (operation !== undefined) exercised.add(`${operation.name} ${status}`);
}
