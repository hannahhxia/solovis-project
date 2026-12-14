import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CACHE_CONTROL_NO_STORE,
  ERROR_STATUS,
  MAX_PAGE_LIMIT,
  NONBLANK_NO_NUL_PATTERN,
  NO_NUL_PATTERN,
  NonNegativeSafeInteger,
  REASON_MAX_CODE_POINTS,
  ROUTES,
  countCodePoints,
  isCanonicalUnsignedDecimal,
  normalizeReason,
  normalizeSearch,
  parseAccountListQuery,
  parseCanonicalSafeInteger,
  parseHistoryListQuery,
  paths,
} from '../src/index.js';
import { typeboxCheck } from './validators.js';

const MAX = Number.MAX_SAFE_INTEGER;
const astral = '\u{1F600}';

describe('canonical unsigned decimal tokens', () => {
  it.each([
    ['0', 0],
    ['7', 7],
    ['9007199254740991', MAX],
  ])('accepts %s', (token, value) => {
    expect(isCanonicalUnsignedDecimal(token)).toBe(true);
    expect(parseCanonicalSafeInteger(token)).toBe(value);
  });

  it.each([
    '9007199254740992',
    '9007199254740993',
    '99999999999999999999',
    '00',
    '01',
    '-0',
    '-1',
    '+1',
    '1.0',
    '1e3',
    '1E3',
    '0x10',
    ' 1',
    '1 ',
    '',
    '١',
  ])('rejects %j', (token) => {
    expect(parseCanonicalSafeInteger(token)).toBeUndefined();
  });

  it('round-trips every safe non-negative integer exactly', () => {
    fc.assert(
      fc.property(fc.maxSafeNat(), (n) => {
        expect(parseCanonicalSafeInteger(String(n))).toBe(n);
        expect(typeboxCheck(NonNegativeSafeInteger, n)).toBe(true);
      }),
    );
  });

  it('rejects every integer above the safe range without rounding', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: BigInt(MAX) + 1n, max: 10n ** 30n }), (n) => {
        expect(parseCanonicalSafeInteger(n.toString())).toBeUndefined();
      }),
    );
  });

  it('only ever accepts a token that is the canonical spelling of its value', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: fc.constantFrom('0', '1', '9', '-', '+', '.', 'e', ' ') }),
        (token) => {
          const value = parseCanonicalSafeInteger(token);
          if (value !== undefined) expect(String(value)).toBe(token);
        },
      ),
    );
  });
});

describe('normalizeReason', () => {
  it('trims and keeps internal whitespace', () => {
    expect(normalizeReason('  Raise  limit \n')).toEqual({ ok: true, value: 'Raise  limit' });
  });

  it('accepts exactly 500 code points after trimming, including astral characters', () => {
    const reason = ` ${astral.repeat(REASON_MAX_CODE_POINTS)} `;
    const result = normalizeReason(reason);
    expect(result.ok).toBe(true);
    if (result.ok) expect(countCodePoints(result.value)).toBe(500);
  });

  it.each([
    ['501 code points', 'a'.repeat(501)],
    ['blank', ' \t\n 　'],
    ['empty', ''],
    ['NUL', 'ok\u0000'],
    ['lone surrogate', 'ok\ud800'],
  ])('rejects %s', (_, raw) => {
    expect(normalizeReason(raw).ok).toBe(false);
  });

  it('never yields text outside the stored-reason rule', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 600 }), (raw) => {
        const result = normalizeReason(raw);
        if (result.ok) {
          expect(result.value).toBe(result.value.trim());
          expect(result.value.length).toBeGreaterThan(0);
          expect(countCodePoints(result.value)).toBeLessThanOrEqual(REASON_MAX_CODE_POINTS);
          expect(result.value.includes('\u0000')).toBe(false);
          expect(result.value.isWellFormed()).toBe(true);
        }
      }),
    );
  });
});

describe('normalizeSearch', () => {
  it('allows blank search as browse-all', () => {
    expect(normalizeSearch('   ')).toEqual({ ok: true, value: '' });
  });
  it('bounds search at 200 code points after trimming', () => {
    expect(normalizeSearch(` ${'a'.repeat(200)} `).ok).toBe(true);
    expect(normalizeSearch('a'.repeat(201)).ok).toBe(false);
  });
  it.each([
    ['lone surrogate', 'acme\ud800'],
    ['NUL', 'ac\u0000me'],
  ])('rejects %s', (_, raw) => {
    expect(normalizeSearch(raw).ok).toBe(false);
  });
});

describe('parseAccountListQuery', () => {
  it('applies defaults', () => {
    expect(parseAccountListQuery({})).toEqual({
      ok: true,
      value: { search: '', limit: 20, offset: 0 },
    });
  });

  it('parses explicit values and trims search', () => {
    expect(parseAccountListQuery({ search: ' Acme ', limit: '100', offset: String(MAX) })).toEqual({
      ok: true,
      value: { search: 'Acme', limit: 100, offset: MAX },
    });
  });

  it('reports every problem with its query path', () => {
    expect(
      parseAccountListQuery({ search: 'x'.repeat(201), limit: '0', offset: '9007199254740992' }),
    ).toEqual({
      ok: false,
      issues: [
        { path: '/query/search', message: expect.any(String) as string },
        { path: '/query/limit', message: expect.any(String) as string },
        { path: '/query/offset', message: expect.any(String) as string },
      ],
    });
  });

  it.each(['101', '01', '1.0', '-1'])('rejects limit %s', (limit) => {
    expect(parseAccountListQuery({ limit }).ok).toBe(false);
  });

  it('accepts the max limit', () => {
    expect(parseAccountListQuery({ limit: String(MAX_PAGE_LIMIT) }).ok).toBe(true);
  });
});

describe('parseHistoryListQuery', () => {
  it('lists all history when neither subject parameter is given', () => {
    expect(parseHistoryListQuery({})).toEqual({
      ok: true,
      value: { subject: null, before: null, limit: 20 },
    });
  });

  it('filters by a subject pair with a cursor', () => {
    expect(
      parseHistoryListQuery({
        subjectKind: 'account',
        subjectId: 'acct_000123',
        before: '42',
        limit: '5',
      }),
    ).toEqual({
      ok: true,
      value: { subject: { kind: 'account', id: 'acct_000123' }, before: 42, limit: 5 },
    });
  });

  it('rejects exactly one subject parameter', () => {
    expect(parseHistoryListQuery({ subjectKind: 'plan' })).toMatchObject({
      ok: false,
      issues: [{ path: '/query/subjectId' }],
    });
    expect(parseHistoryListQuery({ subjectId: 'pro' })).toMatchObject({
      ok: false,
      issues: [{ path: '/query/subjectKind' }],
    });
  });

  it('requires a positive before cursor', () => {
    expect(parseHistoryListQuery({ before: '0' })).toMatchObject({
      ok: false,
      issues: [{ path: '/query/before' }],
    });
    expect(parseHistoryListQuery({ before: String(MAX) }).ok).toBe(true);
  });
});

describe('HTTP contract constants', () => {
  it('uses no-store caching for API responses', () => {
    expect(CACHE_CONTROL_NO_STORE).toBe('no-store');
  });

  it('maps every error code to its status', () => {
    expect(ERROR_STATUS).toEqual({
      validation_failed: 400,
      account_not_found: 404,
      capability_not_found: 404,
      plan_not_found: 404,
      already_exists: 409,
      revision_conflict: 409,
      storage_unavailable: 503,
      internal_error: 500,
      route_not_found: 404,
      forbidden: 403,
      request_timeout: 408,
      payload_too_large: 413,
      unsupported_media_type: 415,
    });
  });

  it('builds concrete paths that match the route templates', () => {
    const cases: Array<[string, string]> = [
      [paths.evaluation('acct_000123', 'portfolios.max'), ROUTES.evaluation],
      [paths.planGrant('pro', 'a'), ROUTES.planGrant],
      [paths.planGrantRemove('pro', 'a'), ROUTES.planGrantRemove],
      [paths.override('acct_000123', 'a'), ROUTES.override],
      [paths.overrideRemove('acct_000123', 'a'), ROUTES.overrideRemove],
      [paths.plan('pro'), ROUTES.plan],
      [paths.account('acct_000123'), ROUTES.account],
    ];
    for (const [path, template] of cases) {
      const pattern = new RegExp(`^${template.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
      expect(path).toMatch(pattern);
    }
    expect(paths.evaluation('acct_000123', 'portfolios.max')).toBe(
      '/v1/accounts/acct_000123/entitlements/portfolios.max',
    );
  });

  // Review finding F3: dot segments must not change the route.
  it.each(['.', '..', '%2e%2e', '%2E%2E', '../admin', 'a/b', '', 'Pro', 'acct 1'])(
    'rejects the non-identifier segment %j in every builder',
    (bad) => {
      const builders: Array<() => string> = [
        () => paths.evaluation('acct_000001', bad),
        () => paths.evaluation(bad, 'a'),
        () => paths.plan(bad),
        () => paths.planGrant('pro', bad),
        () => paths.planGrantRemove(bad, 'a'),
        () => paths.account(bad),
        () => paths.override(bad, 'a'),
        () => paths.overrideRemove('acct_000001', bad),
      ];
      for (const build of builders) expect(build).toThrow(TypeError);
    },
  );

  it('keeps identifiers with inner dots, which are not dot segments', () => {
    expect(paths.planGrant('pro', 'a..b')).toBe('/v1/plans/pro/grants/a..b');
  });
});

describe('text patterns (well-formed Unicode, no NUL)', () => {
  const nonblank = new RegExp(NONBLANK_NO_NUL_PATTERN, 'u');
  const nonblankNoFlag = new RegExp(NONBLANK_NO_NUL_PATTERN);
  const noNul = new RegExp(NO_NUL_PATTERN, 'u');

  it.each(['a\uD800', '\uDC00', 'a\uDC00\uD800b', '\uD800 ', ' \uDFFF'])(
    'rejects unpaired surrogates in %j',
    (text) => {
      for (const pattern of [nonblank, nonblankNoFlag, noNul]) {
        expect(pattern.test(text)).toBe(false);
      }
    },
  );

  it.each(['\u{1F600}', ' \u{1F600}x\u{1F600} ', 'é漢字', 'é', '�'])(
    'accepts valid Unicode %j',
    (text) => {
      for (const pattern of [nonblank, nonblankNoFlag, noNul]) {
        expect(pattern.test(text)).toBe(true);
      }
    },
  );

  it('agrees with a plain definition for arbitrary strings', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (text) => {
        const clean = text.isWellFormed() && !text.includes('\u0000');
        expect(noNul.test(text)).toBe(clean);
        expect(nonblank.test(text)).toBe(clean && text.trim().length > 0);
      }),
      { numRuns: 2000 },
    );
  });

  it('stays fast on long hostile input', () => {
    const inputs = [
      ' '.repeat(1_000_000),
      '\u{1F600}'.repeat(500_000),
      `${'a'.repeat(1_000_000)}\uD800`,
    ];
    const started = Date.now();
    for (const text of inputs) {
      nonblank.test(text);
      noNul.test(text);
    }
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
