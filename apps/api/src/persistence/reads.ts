/**
 * Management reads (D13, D14, O11). Each parent and its entries come from one
 * statement, so they belong to the same committed snapshot. Stored data that
 * does not fit the contract is an error.
 */
import {
  AccountSummary,
  PlanSummary,
  type Capability,
  type GrantEntry,
  type OverrideEntry,
} from '@solovis/shared';
import type { Database } from 'better-sqlite3';
import { Compile } from 'typebox/compile';
import { assertConnectionUsable } from './failures.js';
import {
  CAPABILITY_COLUMNS,
  InvalidStoredDataError,
  decodeText,
  mapBenefit,
  mapCapability,
  mapOverride,
  mapRevision,
  type CapabilityRow,
} from './rows.js';

export interface PlanDetail extends PlanSummary {
  grants: GrantEntry[];
}

export interface AccountDetail extends AccountSummary {
  overrides: OverrideEntry[];
}

interface EntryRow extends CapabilityRow {
  id: unknown;
  name: Buffer;
  capability_key: string | null;
  value: Buffer | null;
  revision: unknown;
}

interface PlanRow {
  id: unknown;
  name: Buffer;
}

interface AccountRow extends PlanRow {
  plan_id: unknown;
  known_plan_id: unknown;
}

const planCheck = Compile(PlanSummary);
const accountCheck = Compile(AccountSummary);

function mapPlan(row: PlanRow): PlanSummary {
  const plan = { id: row.id, name: decodeText(row.name, 'plan name') };
  if (!planCheck.Check(plan)) throw new InvalidStoredDataError('plan');
  return plan;
}

function mapAccount(row: AccountRow): AccountSummary {
  if (row.known_plan_id === null) throw new InvalidStoredDataError('plan reference');
  const account = { id: row.id, name: decodeText(row.name, 'account name'), planId: row.plan_id };
  if (!accountCheck.Check(account)) throw new InvalidStoredDataError('account');
  return account;
}

/** Makes `%`, `_` and the escape character ordinary text in a `LIKE` pattern. */
const literal = (text: string) => text.replace(/[\\%_]/g, '\\$&');

// Columns are qualified because `name` alone, in `ORDER BY`, would mean the
// selected bytes: case-sensitive order, and no index.
// The plan is looked up by a subquery, which runs for returned rows only; a
// join would also run for every row the offset skips.
const ACCOUNT_COLUMNS = `a.id, CAST(a.name AS BLOB) AS name, a.plan_id,
  (SELECT p.id FROM plans p WHERE p.id = a.plan_id) AS known_plan_id`;
const ACCOUNT_PAGE = 'ORDER BY a.name COLLATE NOCASE, a.id LIMIT :limit OFFSET :offset';

/** Ordered as `accounts_by_name`, so a page of the whole list reads only that page. */
export const ACCOUNT_BROWSE_QUERY = `
  SELECT ${ACCOUNT_COLUMNS} FROM accounts a
  ${ACCOUNT_PAGE}`;

/** A name prefix, ignoring ASCII case, or one exact ID. */
export const ACCOUNT_SEARCH_QUERY = `
  SELECT ${ACCOUNT_COLUMNS} FROM accounts a
  WHERE a.id = :search OR a.name LIKE :prefix ESCAPE '\\'
  ${ACCOUNT_PAGE}`;

export function createReadRepository(db: Database) {
  const capabilities = db.prepare<[], CapabilityRow>(
    `SELECT ${CAPABILITY_COLUMNS} FROM capabilities c ORDER BY c.key`,
  );
  const plans = db.prepare<[], PlanRow>(
    'SELECT id, CAST(name AS BLOB) AS name FROM plans ORDER BY id',
  );
  const plan = db.prepare<[string], EntryRow>(
    `SELECT p.id, CAST(p.name AS BLOB) AS name, g.capability_key,
            CAST(g.value AS BLOB) AS value, g.revision, ${CAPABILITY_COLUMNS}
     FROM plans p
     LEFT JOIN plan_grants g ON g.plan_id = p.id
     LEFT JOIN capabilities c ON c.key = g.capability_key
     WHERE p.id = ?
     ORDER BY g.capability_key`,
  );
  const browse = db.prepare<[{ limit: number; offset: number }], AccountRow>(ACCOUNT_BROWSE_QUERY);
  const matching = db.prepare<
    [{ search: string; prefix: string; limit: number; offset: number }],
    AccountRow
  >(ACCOUNT_SEARCH_QUERY);
  const account = db.prepare<
    [string],
    EntryRow & { plan_id: unknown; known_plan_id: unknown; effect: unknown }
  >(
    `SELECT a.id, CAST(a.name AS BLOB) AS name, a.plan_id, p.id AS known_plan_id,
            o.capability_key, o.effect, CAST(o.value AS BLOB) AS value, o.revision,
            ${CAPABILITY_COLUMNS}
     FROM accounts a
     LEFT JOIN plans p ON p.id = a.plan_id
     LEFT JOIN account_overrides o ON o.account_id = a.id
     LEFT JOIN capabilities c ON c.key = o.capability_key
     WHERE a.id = ?
     ORDER BY o.capability_key`,
  );

  return {
    capabilities(): Capability[] {
      assertConnectionUsable(db);
      return capabilities.all().map(mapCapability);
    },

    plans(): PlanSummary[] {
      assertConnectionUsable(db);
      return plans.all().map(mapPlan);
    },

    plan(planId: string): PlanDetail | null {
      assertConnectionUsable(db);
      const rows = plan.all(planId);
      const [first] = rows;
      if (first === undefined) return null;
      const grants: GrantEntry[] = [];
      for (const row of rows) {
        if (row.capability_key === null) continue;
        grants.push({
          capabilityKey: row.capability_key,
          value: mapBenefit(mapCapability(row), row.value ?? Buffer.of(), 'plan grant value'),
          revision: mapRevision(row.revision, 'entry revision'),
        });
      }
      return { ...mapPlan(first), grants };
    },

    /** `limit + 1` rows at most, so the caller can tell whether more exist. */
    accounts(search: string, limit: number, offset: number): AccountSummary[] {
      assertConnectionUsable(db);
      const bounds = { limit: limit + 1, offset };
      const rows =
        search === ''
          ? browse.all(bounds)
          : matching.all({ ...bounds, search, prefix: `${literal(search)}%` });
      return rows.map(mapAccount);
    },

    account(accountId: string): AccountDetail | null {
      assertConnectionUsable(db);
      const rows = account.all(accountId);
      const [first] = rows;
      if (first === undefined) return null;
      if (first.known_plan_id === null) throw new InvalidStoredDataError('plan reference');
      const overrides: OverrideEntry[] = [];
      for (const row of rows) {
        if (row.capability_key === null) continue;
        overrides.push({
          capabilityKey: row.capability_key,
          ...mapOverride(mapCapability(row), row.effect, row.value),
          revision: mapRevision(row.revision, 'entry revision'),
        });
      }
      return { ...mapAccount(first), overrides };
    },
  };
}
