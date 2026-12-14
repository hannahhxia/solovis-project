// M3-T04: which failures retire a connection (D16), and that every read notices.
import type { Database } from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { demoDatabase } from '../../../../tests/support/policy-db.js';
import { openDatabase } from '../../src/persistence/connection.js';
import { createEvaluationRepository } from '../../src/persistence/evaluation.js';
import { retireIfUntrustworthy } from '../../src/persistence/failures.js';
import { createHealthRepository } from '../../src/persistence/health.js';
import { createHistoryRepository } from '../../src/persistence/history.js';
import { createReadRepository } from '../../src/persistence/reads.js';
import { damage } from '../http/operations-support.js';

describe('which failures retire a connection', () => {
  const retiredBy = (code: string | undefined) => {
    const demo = demoDatabase();
    try {
      retireIfUntrustworthy(
        demo.db,
        Object.assign(new Error('x'), code === undefined ? {} : { code }),
      );
      return !demo.db.open;
    } finally {
      demo.close();
    }
  };

  it.each(['SQLITE_CORRUPT', 'SQLITE_CORRUPT_INDEX', 'SQLITE_NOTADB'])('%s does', (code) => {
    expect(retiredBy(code)).toBe(true);
  });

  it.each([
    'SQLITE_BUSY',
    'SQLITE_LOCKED',
    'SQLITE_IOERR_READ',
    'SQLITE_FULL',
    'SQLITE_ERROR',
    'SQLITE_CONSTRAINT_CHECK',
    undefined,
  ])('%s does not', (code) => {
    expect(retiredBy(code)).toBe(false);
  });
});

describe('every read that meets a damaged page', () => {
  it.each<[string, string, (db: Database) => unknown]>([
    ['capability list', 'capabilities', (db) => createReadRepository(db).capabilities()],
    ['plan list', 'plans', (db) => createReadRepository(db).plans()],
    ['plan detail', 'plan_grants', (db) => createReadRepository(db).plan('pro')],
    ['account list', 'accounts', (db) => createReadRepository(db).accounts('', 20, 0)],
    [
      'account detail',
      'account_overrides',
      (db) => createReadRepository(db).account('acct_000001'),
    ],
    [
      'history subject check',
      'sqlite_autoindex_plans_1',
      (db) => createHistoryRepository(db, []).subjectExists({ kind: 'plan', id: 'pro' }),
    ],
    [
      'history page',
      'policy_history',
      (db) => createHistoryRepository(db, []).entries(null, 100, 10),
    ],
    [
      'evaluation',
      'plan_grants',
      (db) => createEvaluationRepository(db).read('acct_000001', 'portfolios.max'),
    ],
    ['readiness', 'seed_metadata', (db) => createHealthRepository(db).seeded()],
  ])('retires the connection: %s', (_name, object, read) => {
    const demo = demoDatabase();
    damage(object)(demo);
    const db = openDatabase(demo.file);
    try {
      let thrown: unknown;
      try {
        read(db);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toHaveProperty('code', 'SQLITE_CORRUPT');
      expect(db.open).toBe(false);
    } finally {
      db.close();
      demo.close();
    }
  });
});
