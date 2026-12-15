// M3-T01: catalog, detail and account search reads. Expected values come from
// the seed manifest, not from the queries under test.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNT_BROWSE_QUERY } from '../../src/persistence/reads.js';
import { ACTORS, readHarness } from './read-support.js';

const MAX = Number.MAX_SAFE_INTEGER;
let h: ReturnType<typeof readHarness>;

beforeEach(() => {
  h = readHarness();
});
afterEach(async () => {
  await h.shutdown();
});

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byTexts = (first: [string, string], second: [string, string]) => {
  const order = byText(first[0], second[0]);
  return order === 0 ? byText(first[1], second[1]) : order;
};
/** SQLite NOCASE folds ASCII letters only. */
const foldAscii = (text: string) => text.replace(/[A-Z]/g, (c) => c.toLowerCase());

interface Account {
  id: string;
  name: string;
  planId: string;
}

const expectedAccounts = (): Account[] =>
  h.manifest.accounts
    .map(([id, name, planId]) => ({ id, name, planId }))
    .sort((a, b) => byTexts([foldAscii(a.name), a.id], [foldAscii(b.name), b.id]));

const addAccount = (id: string, name: string) =>
  h.db.prepare("INSERT INTO accounts (id, name, plan_id) VALUES (?, ?, 'pro')").run(id, name);

async function page(query: string) {
  const reply = await h.get(`/v1/accounts${query}`);
  expect(reply.status).toBe(200);
  return reply.body as { items: Account[]; nextOffset: number | null; total: number };
}

const search = async (text: string) =>
  (await page(`?search=${encodeURIComponent(text)}&limit=100`)).items.map((item) => item.name);

const errorOf = async (url: string) => {
  const reply = await h.get(url);
  return [reply.status, (reply.body as { error: { code: string } }).error.code];
};

describe('catalog reads', () => {
  it('lists capabilities sorted by key with exactly the contract fields', async () => {
    const items = [...h.manifest.capabilities]
      .sort((a, b) => byText(a.key, b.key))
      .map(({ key, type, enumOptions, description }) => ({
        key,
        type,
        enumOptions,
        description,
      }));
    expect((await h.get('/v1/capabilities')).text).toBe(JSON.stringify({ items }));
  });

  it('lists plans sorted by ID and the fixed actors in their order', async () => {
    const items = [...h.manifest.plans]
      .sort((a, b) => byText(a.id, b.id))
      .map(({ id, name, description }) => ({ id, name, description: description ?? null }));
    expect((await h.get('/v1/plans')).text).toBe(JSON.stringify({ items }));
    expect((await h.get('/v1/actors')).text).toBe(JSON.stringify({ items: ACTORS }));
  });

  it('returns each plan with its grants in key order and their tokens', async () => {
    for (const { id, name, description } of h.manifest.plans) {
      const grants = h.manifest.planGrants
        .filter(([plan]) => plan === id)
        .map(([, capabilityKey, value]) => ({ capabilityKey, value, revision: 0 }))
        .sort((a, b) => byText(a.capabilityKey, b.capabilityKey));
      expect((await h.get(`/v1/plans/${id}`)).text).toBe(
        JSON.stringify({ id, name, description: description ?? null, grants }),
      );
    }
  });

  it('returns a plan without grants as an empty list, not as unknown', async () => {
    h.db.exec("DELETE FROM plan_grants WHERE plan_id = 'pro'");
    expect((await h.get('/v1/plans/pro')).body).toMatchObject({ id: 'pro', grants: [] });
  });

  it('returns an account with its overrides, including revokes, in key order', async () => {
    const [account] = h.manifest.overrides.find(([, , effect]) => effect === 'revoke') ?? [];
    const [id, name, planId] = h.manifest.accounts.find(([a]) => a === account) ?? [];
    const overrides = h.manifest.overrides
      .filter(([a]) => a === account)
      .map(([, capabilityKey, effect, value]) =>
        effect === 'grant'
          ? { capabilityKey, effect, value, revision: 0 }
          : { capabilityKey, effect, revision: 0 },
      )
      .sort((a, b) => byText(a.capabilityKey, b.capabilityKey));
    expect(overrides.length).toBeGreaterThan(0);
    // Each value must be what an entitlement check answers for that capability.
    const keys = h.manifest.capabilities.map((capability) => capability.key).sort(byText);
    const current = await Promise.all(
      keys.map(async (capabilityKey) => {
        const url = `/v1/accounts/${String(id)}/entitlements/${capabilityKey}`;
        const { allowed, value, explanation } = (await h.get(url)).body as {
          allowed: boolean;
          value: unknown;
          explanation: { source: string };
        };
        return { capabilityKey, source: explanation.source, allowed, value };
      }),
    );
    expect(new Set(current.map((entry) => entry.source))).toContain('override');
    expect((await h.get(`/v1/accounts/${String(id)}`)).text).toBe(
      JSON.stringify({ id, name, planId, overrides, current }),
    );

    addAccount('acct_bare', 'Bare');
    const bare = (await h.get('/v1/accounts/acct_bare')).body as {
      overrides: unknown[];
      current: { source: string }[];
    };
    expect(bare.overrides).toEqual([]);
    expect(bare.current).toHaveLength(h.manifest.capabilities.length);
    expect(new Set(bare.current.map((entry) => entry.source))).toEqual(
      new Set(['plan', 'default']),
    );
  });

  it('shows what the account gets as soon as its plan or override changes', async () => {
    const send = async (url: string, payload: object) => {
      const response = await h.app.inject({
        method: 'PUT',
        url,
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify(payload),
      });
      expect(response.statusCode).toBeLessThan(300);
    };
    const exportsOf = async () => {
      const { current } = (await h.get('/v1/accounts/acct_bare')).body as {
        current: { capabilityKey: string }[];
      };
      return current.find((entry) => entry.capabilityKey === 'exports.monthly');
    };
    addAccount('acct_bare', 'Bare');
    const expected = { capabilityKey: 'exports.monthly', allowed: true };

    await send('/v1/plans/pro/grants/exports.monthly', { value: 7, expectedRevision: 0 });
    expect(await exportsOf()).toEqual({ ...expected, source: 'plan', value: 7 });
    const override = '/v1/accounts/acct_bare/overrides/exports.monthly';
    await send(override, { effect: 'revoke', expectedRevision: null });
    expect(await exportsOf()).toEqual({
      ...expected,
      source: 'override',
      allowed: false,
      value: null,
    });
  });

  it('shows an edit and its new token at once', async () => {
    const response = await h.app.inject({
      method: 'PUT',
      url: '/v1/plans/pro/grants/exports.monthly',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ value: MAX, expectedRevision: 0 }),
    });
    expect(response.statusCode).toBe(200);
    const { grants } = (await h.get('/v1/plans/pro')).body as { grants: unknown[] };
    expect(grants).toContainEqual({ capabilityKey: 'exports.monthly', value: MAX, revision: 1 });
  });

  it.each([
    ['/v1/plans/nope', 404, 'plan_not_found'],
    ['/v1/accounts/nope', 404, 'account_not_found'],
    ['/v1/plans/Pro', 400, 'validation_failed'],
    ['/v1/accounts/%20', 400, 'validation_failed'],
    [`/v1/accounts/${'a'.repeat(129)}`, 400, 'validation_failed'],
  ])('refuses %s', async (url, status, code) => {
    expect(await errorOf(url)).toEqual([status, code]);
  });

  it.each([
    '/v1/capabilities?x=1',
    '/v1/capabilities?__proto__=1',
    '/v1/plans?limit=1',
    '/v1/plans/pro?constructor=1',
    '/v1/accounts/acct_000001?x',
    '/v1/actors?x=%ff',
  ])('takes no parameters: %s', async (url) => {
    expect(await errorOf(url)).toEqual([400, 'validation_failed']);
  });

  it.each(['PUT', 'POST', 'DELETE', 'PATCH'] as const)('has no %s route', async (method) => {
    for (const url of ['/v1/capabilities', '/v1/plans', '/v1/plans/pro', '/v1/accounts']) {
      const response = await h.app.inject({ method, url });
      expect([response.statusCode, response.headers['cache-control']]).toEqual([404, 'no-store']);
    }
  });

  it.each([
    [
      'a grant that does not fit its capability',
      "UPDATE plan_grants SET value = 'true' WHERE plan_id = 'pro' AND capability_key = 'exports.monthly'",
      '/v1/plans/pro',
    ],
    ['a blank plan name', "UPDATE plans SET name = ' ' WHERE id = 'pro'", '/v1/plans'],
    [
      'a plan description that is not valid text',
      "UPDATE plans SET description = CAST(x'ff41' AS TEXT) WHERE id = 'pro'",
      '/v1/plans',
    ],
    [
      'a plan description with an embedded NUL',
      "UPDATE plans SET description = CAST(x'410042' AS TEXT) WHERE id = 'pro'",
      '/v1/plans/pro',
    ],
    [
      'a plan description over the limit',
      "UPDATE plans SET description = printf('%01001d', 0) WHERE id = 'pro'",
      '/v1/plans/pro',
    ],
    [
      'an account on a missing plan',
      "UPDATE accounts SET plan_id = 'gone' WHERE id = 'acct_000001'",
      '/v1/accounts/acct_000001',
    ],
    [
      'an account whose plan grant does not fit its capability',
      "UPDATE plan_grants SET value = 'true' WHERE plan_id = 'pro' AND capability_key = 'exports.monthly'",
      '/v1/accounts/acct_000001',
    ],
    [
      'an override for a capability that does not exist',
      "UPDATE account_overrides SET capability_key = 'gone' WHERE account_id = 'acct_000001' AND capability_key = 'support.tier'",
      '/v1/accounts/acct_000001',
    ],
    [
      'a listed account whose plan is missing',
      "UPDATE accounts SET plan_id = 'gone' WHERE id = 'acct_000001'",
      '/v1/accounts?search=acct_000001',
    ],
  ])('fails closed on %s', async (_name, sql, url) => {
    h.db.pragma('ignore_check_constraints = ON');
    h.db.pragma('foreign_keys = OFF');
    expect(h.db.prepare(sql).run().changes).toBe(1);
    const reply = await h.get(url);
    expect([reply.status, reply.body]).toEqual([
      500,
      { error: { code: 'internal_error', message: 'Internal error', details: {} } },
    ]);
  });
});

describe('account search', () => {
  it('pages the whole list in name then ID order without gaps or repeats', async () => {
    // Names that sort differently by bytes than ignoring case, and two that tie.
    const added = [
      { id: 'zz-1', name: 'aaa lower', planId: 'pro' },
      { id: 'zz-2', name: 'AAB upper', planId: 'pro' },
      { id: 'zz-3', name: 'ZZZ upper', planId: 'pro' },
      { id: 'zz-twin-2', name: 'Twin', planId: 'pro' },
      { id: 'zz-twin-1', name: 'twin', planId: 'pro' },
    ];
    const seeded = expectedAccounts();
    for (const account of added) addAccount(account.id, account.name);
    const all = [...seeded, ...added].sort((a, b) =>
      byTexts([foldAscii(a.name), a.id], [foldAscii(b.name), b.id]),
    );
    const position = (id: string) => all.findIndex((account) => account.id === id);
    expect(position('zz-1')).toBeLessThan(position('zz-2'));
    expect(position('zz-twin-1')).toBeLessThan(position('zz-twin-2'));

    const seen: Account[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const next: Awaited<ReturnType<typeof page>> = await page(
        `?limit=7&offset=${String(offset)}`,
      );
      expect(next.items.length).toBeLessThanOrEqual(7);
      seen.push(...next.items);
      offset = next.nextOffset;
    }
    expect(seen).toEqual(all);
  });

  it('defaults to 20 and says there is more only when there is', async () => {
    const total = h.manifest.accounts.length;
    expect(total).toBeGreaterThan(20);
    const first = await page('');
    expect(first.items).toEqual(expectedAccounts().slice(0, 20));
    expect(first.nextOffset).toBe(20);
    expect(first.total).toBe(total);
    expect((await page('?limit=1&offset=5')).total).toBe(total);
    for (let k = total; k < 100; k += 1) addAccount(`fill-${String(k)}`, `Fill ${String(k)}`);
    expect(await page('?limit=100')).toMatchObject({ nextOffset: null });
    addAccount('one-more', 'One more');
    expect(await page('?limit=100')).toMatchObject({ nextOffset: 100 });
    expect(await page('?limit=1&offset=100')).toMatchObject({ nextOffset: null });
  });

  it('matches text anywhere in the name or the account ID, ignoring ASCII case', async () => {
    addAccount('p1', 'Quartz Capital');
    addAccount('p2', 'quartzite');
    addAccount('p3', 'The Quartz');
    addAccount('p4', 'Éclair');
    addAccount('zz-777', 'Harbour 41');
    expect(await search('qUaRtZ')).toEqual(['Quartz Capital', 'quartzite', 'The Quartz']);
    expect(await search('  capital  ')).toContain('Quartz Capital');
    expect(await search('tz cap')).toEqual(['Quartz Capital']);
    // A number in the name, part of an ID, and a whole ID in the other case.
    expect(await search('41')).toContain('Harbour 41');
    expect(await search('777')).toEqual(['Harbour 41']);
    expect(await search('ZZ-777')).toEqual(['Harbour 41']);
    // A match by ID alone is counted as well as listed.
    expect((await page('?search=777')).total).toBe(1);
    // Only ASCII case is ignored.
    expect(await search('Écl')).toEqual(['Éclair']);
    expect(await search('écl')).toEqual([]);
    expect(await search('quartz capital ltd')).toEqual([]);
    expect((await page('?search=%20%20&limit=100')).items.length).toBeGreaterThan(20);
    expect((await page('?search=quartz+cap')).items.map((a) => a.id)).toEqual(['p1']);
  });

  it('pages through search results without gaps or repeats', async () => {
    const ids = ['s5', 's3', 's1', 's4', 's2'];
    for (const id of ids) addAccount(id, `walk ${id}`);
    const seen: string[] = [];
    const offsets: (number | null)[] = [];
    for (let offset: number | null = 0; offset !== null;) {
      const next = await page(`?search=walk&limit=2&offset=${String(offset)}`);
      seen.push(...next.items.map((account) => account.id));
      offset = next.nextOffset;
      offsets.push(offset);
      expect(next.total).toBe(5);
    }
    expect([seen, offsets]).toEqual([
      ['s1', 's2', 's3', 's4', 's5'],
      [2, 4, null],
    ]);
  });

  it('orders equal names by ID, even when one is found by its ID', async () => {
    // `p9` matches by its ID as well as its name, but sorts second.
    addAccount('p9', 'p9');
    addAccount('a-p9', 'p9');
    expect((await page('?search=p9')).items.map((account) => account.id)).toEqual(['a-p9', 'p9']);
  });

  it('treats wildcard and escape characters as ordinary text', async () => {
    addAccount('w1', '100% Fund');
    addAccount('w2', '1000 Fund');
    addAccount('w3', 'a_b');
    addAccount('w4', 'axb');
    addAccount('w5', 'back\\slash');
    addAccount('w6', '%lead');
    expect(await search('100%')).toEqual(['100% Fund']);
    expect(await search('%')).toEqual(['%lead', '100% Fund']);
    expect(await search('a_')).toEqual(['a_b']);
    expect(await search('back\\')).toEqual(['back\\slash']);
    // Every seeded ID has an underscore, so `_` finds those, but not as “any character”.
    expect(await search('_')).toContain('a_b');
    expect(await search('_')).not.toContain('axb');
  });

  it('accepts the largest offset and search and returns nothing beyond the end', async () => {
    expect(await page(`?offset=${String(MAX)}&limit=100`)).toEqual({
      items: [],
      nextOffset: null,
      total: expect.any(Number) as number,
    });
    const long = '😀'.repeat(200);
    addAccount('emoji', long);
    expect(await search(long)).toEqual([long]);
  });

  it.each([
    'limit=0',
    'limit=101',
    'limit=01',
    'limit=1.0',
    'limit=1e1',
    'limit=-1',
    'limit=',
    'limit=%201',
    'offset=-1',
    'offset=9007199254740992',
    'offset=0x1',
    `search=${'a'.repeat(201)}`,
    'search=%00',
    'search=a%00b',
    'search=%',
    'search=%ff',
    'search=%ED%A0%80',
    'search=a&search=b',
    'limit=1&limit=1',
    'sort=name',
    '__proto__=1',
    'toString=1',
  ])('refuses the query %s', async (query) => {
    expect(await errorOf(`/v1/accounts?${query}`)).toEqual([400, 'validation_failed']);
  });

  it('walks the name index instead of sorting every account', () => {
    const plan = h.db
      .prepare(`EXPLAIN QUERY PLAN ${ACCOUNT_BROWSE_QUERY}`)
      .all({ limit: 21, offset: 0 }) as { detail: string }[];
    const details = plan.map((step) => step.detail).join('; ');
    expect(details).toContain('accounts_by_name');
    expect(details).not.toContain('TEMP B-TREE');
  });
});
