/** A fresh demo database for one test, and helpers that read it independently. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Database } from 'better-sqlite3';
import { openDatabase } from '../../apps/api/src/persistence/connection.js';
import { applyMigrations } from '../../apps/api/src/persistence/migrate.js';
import { generateSeed } from '../../apps/api/src/persistence/seed/generate.js';
import { insertSeed } from '../../apps/api/src/persistence/seed/insert.js';

export function demoDatabase() {
  const seed = generateSeed('demo');
  const directory = mkdtempSync(path.join(tmpdir(), 'entitlements-db-'));
  const file = path.join(directory, 'db.sqlite3');
  const db = openDatabase(file, { create: true });
  applyMigrations(db);
  insertSeed(db, seed.manifest);
  return {
    ...seed,
    db,
    file,
    close(): void {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

/** Everything a policy edit may change, as one comparable value. */
export function policyState(db: Database) {
  const all = (sql: string) => db.prepare(sql).raw().all();
  return {
    grants: all('SELECT * FROM plan_grants ORDER BY plan_id, capability_key'),
    overrides: all('SELECT * FROM account_overrides ORDER BY account_id, capability_key'),
    history: all('SELECT * FROM policy_history ORDER BY id'),
  };
}

interface HistoryRow {
  id: number;
  subject_kind: string;
  subject_id: string;
  capability_key: string;
  operation: string;
  after: string | null;
}

/** I4 over every key that is current or has history; returns what breaks it. */
export function brokenInvariants(db: Database): string[] {
  const latest = new Map<string, HistoryRow>();
  for (const row of db.prepare<[], HistoryRow>('SELECT * FROM policy_history ORDER BY id').all()) {
    latest.set(`${row.subject_kind} ${row.subject_id} ${row.capability_key}`, row);
  }
  const current = db
    .prepare<[], { key: string; revision: number; value: string | null; effect: string | null }>(
      `SELECT 'plan ' || plan_id || ' ' || capability_key AS key, revision, value, NULL AS effect
         FROM plan_grants
       UNION ALL
       SELECT 'account ' || account_id || ' ' || capability_key, revision, value, effect
         FROM account_overrides`,
    )
    .all();

  const problems: string[] = [];
  const present = new Set<string>();
  for (const entry of current) {
    present.add(entry.key);
    const row = latest.get(entry.key);
    if (entry.revision === 0) {
      if (row !== undefined) problems.push(`${entry.key}: seeded entry has history`);
      continue;
    }
    const value = entry.value === null ? undefined : (JSON.parse(entry.value) as unknown);
    const snapshot = JSON.stringify({ effect: entry.effect ?? undefined, value });
    if (row?.id !== entry.revision || row.after !== snapshot) {
      problems.push(`${entry.key}: latest history does not match revision and value`);
    }
  }
  for (const [key, row] of latest) {
    if (!present.has(key) && row.operation !== 'delete') {
      problems.push(`${key}: absent, but its latest history is not a delete`);
    }
  }
  return problems;
}
