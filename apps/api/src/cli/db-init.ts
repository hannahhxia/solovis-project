/**
 * `npm run db:init -- [--profile demo|acceptance] [--database <path>] [--manifest <path>]`
 */
import { parseArgs } from 'node:util';
import { initializeDatabase } from '../persistence/initialize.js';
import { databasePath } from '../persistence/location.js';
import { PROFILES, generateSeed, type Profile } from '../persistence/seed/generate.js';

const isProfile = (value: string): value is Profile => Object.hasOwn(PROFILES, value);

try {
  const { values } = parseArgs({
    options: {
      profile: { type: 'string', default: 'demo' },
      database: { type: 'string' },
      manifest: { type: 'string' },
    },
  });
  if (!isProfile(values.profile)) {
    throw new Error(`--profile must be one of ${Object.keys(PROFILES).join(', ')}`);
  }
  const target = values.database ?? databasePath();
  const { manifest } = generateSeed(values.profile);
  const { fingerprint } = initializeDatabase({ target, manifest, manifestPath: values.manifest });
  process.stdout.write(
    `Initialized ${target}\nprofile ${values.profile}, seed sha256 ${fingerprint}\n`,
  );
} catch (error) {
  process.stderr.write(
    `db:init failed: ${error instanceof Error ? error.message : 'unknown error'}\n`,
  );
  process.exitCode = 1;
}
