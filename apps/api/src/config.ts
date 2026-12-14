import { parseCanonicalSafeInteger } from '@solovis/shared';
import { databasePath } from './persistence/location.js';

/** The demo has no authentication, so it listens on loopback only (D17). */
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 3000;
/** Simulated, unauthenticated identities (D3). */
export const ACTORS = ['demo-admin-1', 'demo-admin-2'] as const;
export const SHUTDOWN_TIMEOUT_MS = 10_000;

export class ConfigurationError extends Error {
  override readonly name = 'ConfigurationError';
}

export interface Config {
  readonly databasePath: string;
  readonly port: number;
  /** Print process counters at shutdown, for load runs. */
  readonly metrics: boolean;
}

/** `ENTITLEMENTS_PORT` (0 picks a free port), `ENTITLEMENTS_DB_PATH`, `ENTITLEMENTS_METRICS=1`. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const raw = env['ENTITLEMENTS_PORT'];
  const port = raw === undefined ? DEFAULT_PORT : parseCanonicalSafeInteger(raw);
  if (port === undefined || port > 65535) {
    throw new ConfigurationError('ENTITLEMENTS_PORT must be an integer from 0 to 65535');
  }
  return { databasePath: databasePath(env), port, metrics: env['ENTITLEMENTS_METRICS'] === '1' };
}
