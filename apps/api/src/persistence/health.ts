/** One cheap read of the authoritative database (O21). Not a policy audit. */
import type { Database } from 'better-sqlite3';
import { readFrom } from './failures.js';

export function createHealthRepository(db: Database) {
  const seed = db.prepare('SELECT 1 FROM seed_metadata WHERE id = 1');
  return {
    seeded(): boolean {
      return readFrom(db, () => seed.get() !== undefined);
    },
  };
}
