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
import type { ResolutionInput } from '../domain/resolver.js';
import { readFrom } from './failures.js';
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
  /** One per capability, for the resolver; read with the overrides above. */
  inputs: ResolutionInput[];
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
  description: Buffer | null;
}

interface AccountRow {
  id: unknown;
  name: Buffer;
  plan_id: unknown;
  known_plan_id: unknown;
}

const planCheck = Compile(PlanSummary);
const accountCheck = Compile(AccountSummary);

function mapPlan(row: PlanRow): PlanSummary {
  const description =
    row.description === null ? null : decodeText(row.description, 'plan description');
  const plan = { id: row.id, name: decodeText(row.name, 'plan name'), description };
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

/** Text found anywhere in the name or the ID, ignoring ASCII case. */
const ACCOUNT_MATCHES = `WHERE a.name LIKE :pattern ESCAPE '\\' OR a.id LIKE :pattern ESCAPE '\\'`;
export const ACCOUNT_SEARCH_QUERY = `
  SELECT ${ACCOUNT_COLUMNS} FROM accounts a
  ${ACCOUNT_MATCHES}
  ${ACCOUNT_PAGE}`;

export function createReadRepository(db: Database) {
  const capabilities = db.prepare<[], CapabilityRow>(
    `SELECT ${CAPABILITY_COLUMNS} FROM capabilities c ORDER BY c.key`,
  );
  const plans = db.prepare<[], PlanRow>(
    `SELECT id, CAST(name AS BLOB) AS name, CAST(description AS BLOB) AS description
     FROM plans ORDER BY id`,
  );
  const plan = db.prepare<[string], EntryRow & { plan_description: Buffer | null }>(
    `SELECT p.id, CAST(p.name AS BLOB) AS name,
            CAST(p.description AS BLOB) AS plan_description, g.capability_key,
            CAST(g.value AS BLOB) AS value, g.revision, ${CAPABILITY_COLUMNS}
     FROM plans p
     LEFT JOIN plan_grants g ON g.plan_id = p.id
     LEFT JOIN capabilities c ON c.key = g.capability_key
     WHERE p.id = ?
     ORDER BY g.capability_key`,
  );
  const browse = db.prepare<[{ limit: number; offset: number }], AccountRow>(ACCOUNT_BROWSE_QUERY);
  const matching = db.prepare<[{ pattern: string; limit: number; offset: number }], AccountRow>(
    ACCOUNT_SEARCH_QUERY,
  );
  const browsable = db.prepare<[], { total: number }>('SELECT COUNT(*) AS total FROM accounts');
  const matches = db.prepare<[{ pattern: string }], { total: number }>(
    `SELECT COUNT(*) AS total FROM accounts a ${ACCOUNT_MATCHES}`,
  );
  // One transaction, so that the page and the total are of one committed state.
  const accountPage = db.transaction((search: string, limit: number, offset: number) => {
    const bounds = { limit: limit + 1, offset };
    if (search === '') return { rows: browse.all(bounds), count: browsable.get() };
    const pattern = `%${literal(search)}%`;
    return { rows: matching.all({ ...bounds, pattern }), count: matches.get({ pattern }) };
  });
  // Every capability, so that overrides and what the plan gives come from one
  // statement and so from one committed state. The count catches an override
  // that joins no capability, which would otherwise be left out unnoticed.
  const account = db.prepare<
    [string],
    EntryRow & AccountRow & { plan_value: Buffer | null; effect: unknown; stored: number }
  >(
    `SELECT a.id, CAST(a.name AS BLOB) AS name, a.plan_id, p.id AS known_plan_id,
            c.key AS capability_key, CAST(g.value AS BLOB) AS plan_value,
            o.effect, CAST(o.value AS BLOB) AS value, o.revision,
            (SELECT COUNT(*) FROM account_overrides x WHERE x.account_id = a.id) AS stored,
            ${CAPABILITY_COLUMNS}
     FROM accounts a
     LEFT JOIN plans p ON p.id = a.plan_id
     LEFT JOIN capabilities c ON TRUE
     LEFT JOIN plan_grants g ON g.plan_id = a.plan_id AND g.capability_key = c.key
     LEFT JOIN account_overrides o ON o.account_id = a.id AND o.capability_key = c.key
     WHERE a.id = ?
     ORDER BY c.key`,
  );

  return {
    capabilities(): Capability[] {
      return readFrom(db, () => capabilities.all()).map(mapCapability);
    },

    plans(): PlanSummary[] {
      return readFrom(db, () => plans.all()).map(mapPlan);
    },

    plan(planId: string): PlanDetail | null {
      const rows = readFrom(db, () => plan.all(planId));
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
      // `description` in these rows is the capability’s, so the plan’s has its own name.
      return { ...mapPlan({ ...first, description: first.plan_description }), grants };
    },

    /** `limit + 1` rows at most, so the caller can tell whether more exist. */
    accounts(search: string, limit: number, offset: number) {
      const { rows, count } = readFrom(db, () => accountPage(search, limit, offset));
      return { found: rows.map(mapAccount), total: count?.total ?? 0 };
    },

    account(accountId: string): AccountDetail | null {
      const rows = readFrom(db, () => account.all(accountId));
      const [first] = rows;
      if (first === undefined) return null;
      if (first.known_plan_id === null) throw new InvalidStoredDataError('plan reference');
      const summary = mapAccount(first);
      const overrides: OverrideEntry[] = [];
      const inputs: ResolutionInput[] = [];
      for (const row of rows) {
        if (row.capability_key === null) continue;
        const capability = mapCapability(row);
        const override =
          row.effect === null ? null : mapOverride(capability, row.effect, row.value);
        if (override !== null) {
          overrides.push({
            capabilityKey: row.capability_key,
            ...override,
            revision: mapRevision(row.revision, 'entry revision'),
          });
        }
        inputs.push({
          capability,
          planId: summary.planId,
          planGrant:
            row.plan_value === null
              ? null
              : { value: mapBenefit(capability, row.plan_value, 'plan grant value') },
          override,
        });
      }
      if (overrides.length !== first.stored) throw new InvalidStoredDataError('override reference');
      return { ...summary, overrides, inputs };
    },
  };
}
