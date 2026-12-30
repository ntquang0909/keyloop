type LogLevel = 'info' | 'error';

/** Writes one JSON object per line to stdout. */
export function log(level: LogLevel, message: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ time: new Date().toISOString(), level, message, ...fields }));
}

/** Turns a caught value into loggable fields. For logs only, never for responses. */
export function describeError(error: unknown): Record<string, unknown> {
  return error instanceof Error
    ? { error: error.message, stack: error.stack }
    : { error: String(error) };
}
