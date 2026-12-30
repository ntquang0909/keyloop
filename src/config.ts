export interface Config {
  port: number;
  databasePath: string;
  busyTimeoutMs: number;
}

const MAX_PORT = 65_535;
const MAX_BUSY_TIMEOUT_MS = 60_000;

/** Reads configuration from the environment, reporting every invalid value at once. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const problems: string[] = [];

  const readInteger = (name: string, fallback: number, max: number): number => {
    const raw = env[name];
    if (raw === undefined) return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value > max) {
      problems.push(`${name} must be a whole number from 0 to ${max}, but is "${raw}"`);
    }
    return value;
  };

  const databasePath = env['DATABASE_PATH'] ?? './data/scheduler.db';
  if (databasePath.trim() === '') problems.push('DATABASE_PATH must not be empty');

  const config = {
    port: readInteger('PORT', 3000, MAX_PORT),
    databasePath,
    busyTimeoutMs: readInteger('DB_BUSY_TIMEOUT_MS', 2000, MAX_BUSY_TIMEOUT_MS),
  };
  if (problems.length > 0) {
    throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  }
  return config;
}
