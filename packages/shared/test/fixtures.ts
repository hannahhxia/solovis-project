// Positive and negative wire examples. Each case states whether the structural
// contract accepts it; both validators must agree. Values that pass structurally
// but must be rejected elsewhere say so in the label.
import type { TSchema } from 'typebox';
import {
  AccountListQueryString,
  AccountListResponse,
  ActorListResponse,
  Capability,
  ErrorResponse,
  OverrideMutationErrorResponse,
  PlanGrantMutationErrorResponse,
  ReadErrorResponse,
  EvaluationResponse,
  GrantEntry,
  HistoryEntry,
  HistoryListQueryString,
  HistoryListResponse,
  Identifier,
  Name,
  OverrideEntry,
  OverrideMutationResponse,
  OverridePutRequest,
  PlanDetailResponse,
  PlanGrantMutationResponse,
  PlanGrantPutRequest,
  PlanSummary,
  RemoveMutationResponse,
  RemoveRequest,
  StoredReason,
  BenefitValue,
  Description,
  EnumOption,
  Reason,
} from '../src/index.js';

export interface Case {
  label: string;
  value: unknown;
  valid: boolean;
}

export interface Suite {
  name: string;
  schema: TSchema;
  cases: Case[];
}

const MAX = Number.MAX_SAFE_INTEGER;
const ok = (label: string, value: unknown): Case => ({ label, value, valid: true });
/** Copy of `value` without `key` (absent, not `undefined`). */
const without = (value: Record<string, unknown>, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));
const bad = (label: string, value: unknown): Case => ({ label, value, valid: false });

/** D14's published evaluation example, verbatim. */
export const D14_EVALUATION_EXAMPLE = {
  accountId: 'acct_000123',
  capability: 'portfolios.max',
  type: 'integer',
  allowed: true,
  value: 100,
  explanation: {
    source: 'override',
    plan: { id: 'pro', grant: { value: 50 } },
    override: { effect: 'grant', value: 100 },
  },
  policyRevision: 4812,
};

const evalBase = {
  accountId: 'acct_000123',
  capability: 'portfolios.max',
  type: 'integer',
  policyRevision: 0,
};

const planGrant = (value: unknown) => ({
  ...evalBase,
  allowed: true,
  value,
  explanation: { source: 'plan', plan: { id: 'pro', grant: { value } }, override: null },
});
const defaultDeny = {
  ...evalBase,
  allowed: false,
  value: null,
  explanation: { source: 'default', plan: { id: 'basic', grant: null }, override: null },
};
const revoke = {
  ...evalBase,
  allowed: false,
  value: null,
  explanation: {
    source: 'override',
    plan: { id: 'pro', grant: { value: 50 } },
    override: { effect: 'revoke' },
  },
};

const astral = '\u{1F600}'; // one code point, two UTF-16 units

const textCases = [
  bad('unpaired high surrogate', 'a\uD800'),
  bad('unpaired low surrogate', '\uDC00a'),
  ok('international text and emoji', 'Zoë 漢字 \u{1F600}'),
];

const err = (code: string, details: Record<string, unknown>, message = 'x') => ({
  error: { code, message, details },
});
const issue = (path: string) => ({ path, message: 'is invalid' });
const grantEntry = { capabilityKey: 'a', value: 3, revision: 5 };
const overrideEntry = { capabilityKey: 'a', effect: 'revoke', revision: 5 };

const historyBase = {
  id: 1,
  at: '2026-12-13T18:00:00.000Z',
  actor: 'alice',
  capabilityKey: 'portfolios.max',
  reason: null,
};

export const SUITES: Suite[] = [
  {
    name: 'Identifier',
    schema: Identifier,
    cases: [
      ok('seeded account ID', 'acct_000123'),
      ok('dotted capability key', 'portfolios.max'),
      ok('single character', 'a'),
      ok('max length 128', 'a'.repeat(128)),
      ok('internal dots and hyphens', 'a..b-c'),
      bad('length 129', 'a'.repeat(129)),
      bad('empty', ''),
      bad('uppercase', 'Acct_1'),
      bad('leading underscore', '_acct'),
      bad('leading hyphen', '-acct'),
      bad('leading dot', '.acct'),
      bad('slash', 'a/b'),
      bad('space', 'a b'),
      bad('non-ASCII letter', 'café'),
      bad('trailing newline', 'acct\n'),
      bad('number', 123),
      bad('null', null),
    ],
  },
  {
    name: 'Name',
    schema: Name,
    cases: [
      ...textCases,
      ok('plain', 'Pro'),
      ok('200 astral code points (400 UTF-16 units)', astral.repeat(200)),
      bad('201 code points', 'a'.repeat(201)),
      bad('blank', '   '),
      bad('empty', ''),
      bad('NUL', 'a\u0000b'),
    ],
  },
  {
    name: 'Description',
    schema: Description,
    cases: [...textCases],
  },
  {
    name: 'Reason',
    schema: Reason,
    cases: [...textCases],
  },
  {
    name: 'EnumOption',
    schema: EnumOption,
    cases: [...textCases],
  },
  {
    name: 'BenefitValue',
    schema: BenefitValue,
    cases: [...textCases],
  },
  {
    name: 'StoredReason',
    schema: StoredReason,
    cases: [
      ...textCases,
      ok('500 astral code points', astral.repeat(500)),
      bad('501 code points', 'a'.repeat(501)),
      bad('blank', ' \t\n'),
      ok('internal whitespace', 'one \t two'),
      bad('leading Unicode whitespace', '\u00a0reason'),
      bad('trailing line break', 'reason\n'),
    ],
  },
  {
    name: 'Capability',
    schema: Capability,
    cases: [
      ok('boolean', {
        key: 'reports.export',
        type: 'boolean',
        enumOptions: null,
        description: null,
      }),
      ok('integer with description', {
        key: 'portfolios.max',
        type: 'integer',
        enumOptions: null,
        description: 'Maximum portfolios',
      }),
      ok('enum', {
        key: 'support.tier',
        type: 'enum',
        enumOptions: ['standard', 'premium'],
        description: null,
      }),
      ok('description at 1000', {
        key: 'a',
        type: 'boolean',
        enumOptions: null,
        description: 'd'.repeat(1000),
      }),
      bad('description at 1001', {
        key: 'a',
        type: 'boolean',
        enumOptions: null,
        description: 'd'.repeat(1001),
      }),
      bad('enum with empty options', {
        key: 'a',
        type: 'enum',
        enumOptions: [],
        description: null,
      }),
      bad('enum with duplicate options', {
        key: 'a',
        type: 'enum',
        enumOptions: ['x', 'x'],
        description: null,
      }),
      bad('enum option of 129 code points', {
        key: 'a',
        type: 'enum',
        enumOptions: ['e'.repeat(129)],
        description: null,
      }),
      bad('enum with blank option', {
        key: 'a',
        type: 'enum',
        enumOptions: [' '],
        description: null,
      }),
      bad('enum with null options', {
        key: 'a',
        type: 'enum',
        enumOptions: null,
        description: null,
      }),
      bad('boolean with options', {
        key: 'a',
        type: 'boolean',
        enumOptions: ['x'],
        description: null,
      }),
      bad('description absent instead of null', { key: 'a', type: 'boolean', enumOptions: null }),
      bad('unknown type', { key: 'a', type: 'string', enumOptions: null, description: null }),
      bad('extra field', {
        key: 'a',
        type: 'boolean',
        enumOptions: null,
        description: null,
        editable: true,
      }),
    ],
  },
  {
    name: 'PlanSummary',
    schema: PlanSummary,
    cases: [
      ok('valid', { id: 'pro', name: 'Pro', description: 'For teams.' }),
      ok('no description', { id: 'pro', name: 'Pro', description: null }),
      bad('missing description', { id: 'pro', name: 'Pro' }),
      bad('long description', { id: 'pro', name: 'Pro', description: 'a'.repeat(1001) }),
      bad('extra', { id: 'pro', name: 'Pro', description: null, x: 1 }),
    ],
  },
  {
    name: 'EvaluationResponse',
    schema: EvaluationResponse,
    cases: [
      ok('D14 example verbatim', D14_EVALUATION_EXAMPLE),
      ok('plan grant of zero is allowed with value 0', planGrant(0)),
      ok('plan grant at max safe integer', planGrant(MAX)),
      ok('boolean plan grant', { ...planGrant(true), type: 'boolean' }),
      ok('enum plan grant', { ...planGrant('premium'), type: 'enum' }),
      ok('default deny', defaultDeny),
      ok('override revoke with plan grant present', revoke),
      ok('override revoke with no plan grant', {
        ...revoke,
        explanation: { ...revoke.explanation, plan: { id: 'pro', grant: null } },
      }),
      ok('override grant with no plan grant', {
        ...D14_EVALUATION_EXAMPLE,
        explanation: { ...D14_EVALUATION_EXAMPLE.explanation, plan: { id: 'pro', grant: null } },
      }),
      ok('policy revision at max', { ...defaultDeny, policyRevision: MAX }),
      bad('default deny with value 0 (null vs zero)', { ...defaultDeny, value: 0 }),
      bad('allowed with null value', { ...planGrant(5), value: null }),
      bad('allowed with false value', { ...planGrant(5), value: false }),
      bad('denied but allowed: true', { ...defaultDeny, allowed: true }),
      bad('override grant but allowed: false', { ...D14_EVALUATION_EXAMPLE, allowed: false }),
      bad('source override without override', {
        ...D14_EVALUATION_EXAMPLE,
        explanation: { ...D14_EVALUATION_EXAMPLE.explanation, override: null },
      }),
      bad('source plan with override present', {
        ...planGrant(5),
        explanation: { ...planGrant(5).explanation, override: { effect: 'revoke' } },
      }),
      bad('source plan without plan grant', {
        ...planGrant(5),
        explanation: { source: 'plan', plan: { id: 'pro', grant: null }, override: null },
      }),
      bad('source default with plan grant', {
        ...defaultDeny,
        explanation: {
          source: 'default',
          plan: { id: 'pro', grant: { value: 1 } },
          override: null,
        },
      }),
      bad('revoke snapshot carrying value null (mixed union)', {
        ...revoke,
        explanation: { ...revoke.explanation, override: { effect: 'revoke', value: null } },
      }),
      bad('grant snapshot without value (mixed union)', {
        ...D14_EVALUATION_EXAMPLE,
        explanation: { ...D14_EVALUATION_EXAMPLE.explanation, override: { effect: 'grant' } },
      }),
      bad('reason leaked into response', { ...defaultDeny, reason: 'x' }),
      bad('actor leaked into explanation', {
        ...defaultDeny,
        explanation: { ...defaultDeny.explanation, actor: 'alice' },
      }),
      bad('revision in plan grant snapshot', {
        ...planGrant(5),
        explanation: {
          ...planGrant(5).explanation,
          plan: { id: 'pro', grant: { value: 5, revision: 3 } },
        },
      }),
      bad('missing policyRevision', without(defaultDeny, 'policyRevision')),
      bad('negative policyRevision', { ...defaultDeny, policyRevision: -1 }),
      bad('policyRevision above max', { ...defaultDeny, policyRevision: MAX + 1 }),
      bad('fractional policyRevision', { ...defaultDeny, policyRevision: 1.5 }),
      bad('string policyRevision', { ...defaultDeny, policyRevision: '4812' }),
      bad('unknown type', { ...defaultDeny, type: 'string' }),
      bad('capabilityKey instead of capability', {
        ...without(defaultDeny, 'capability'),
        capabilityKey: 'portfolios.max',
      }),
    ],
  },
  {
    name: 'GrantEntry',
    schema: GrantEntry,
    cases: [
      ok('zero value, seeded revision 0', { capabilityKey: 'a', value: 0, revision: 0 }),
      ok('max value and revision', { capabilityKey: 'a', value: MAX, revision: MAX }),
      bad('value above max', { capabilityKey: 'a', value: MAX + 1, revision: 1 }),
      bad('negative value', { capabilityKey: 'a', value: -1, revision: 1 }),
      bad('fractional value', { capabilityKey: 'a', value: 0.5, revision: 1 }),
      bad('missing revision', { capabilityKey: 'a', value: 1 }),
      bad('effect on a plan grant', { capabilityKey: 'a', effect: 'grant', value: 1, revision: 1 }),
    ],
  },
  {
    name: 'OverrideEntry',
    schema: OverrideEntry,
    cases: [
      ok('grant', { capabilityKey: 'a', effect: 'grant', value: true, revision: 7 }),
      ok('revoke', { capabilityKey: 'a', effect: 'revoke', revision: 7 }),
      bad('revoke with value', { capabilityKey: 'a', effect: 'revoke', value: true, revision: 7 }),
      bad('grant without value', { capabilityKey: 'a', effect: 'grant', revision: 7 }),
      bad('missing effect', { capabilityKey: 'a', value: true, revision: 7 }),
    ],
  },
  {
    name: 'PlanGrantPutRequest',
    schema: PlanGrantPutRequest,
    cases: [
      ok('create with zero', { value: 0, expectedRevision: null }),
      ok('update seeded entry with token 0', { value: 0, expectedRevision: 0 }),
      ok('boolean true with reason', { value: true, expectedRevision: 3, reason: 'Raise limit' }),
      ok('enum value', { value: 'premium', expectedRevision: MAX }),
      ok('max safe value', { value: MAX, expectedRevision: null }),
      ok('enum value of 128 astral code points', {
        value: astral.repeat(128),
        expectedRevision: null,
      }),
      bad('enum value of 129 code points', { value: 'e'.repeat(129), expectedRevision: null }),
      ok('reason with surrounding whitespace (trimmed later)', {
        value: 1,
        expectedRevision: null,
        reason: '  ok  ',
      }),
      ok('numeric string value: structurally an enum string; domain rejects for integer', {
        value: '5',
        expectedRevision: null,
      }),
      ok('boolean string value: structurally an enum string; domain rejects for boolean', {
        value: 'true',
        expectedRevision: null,
      }),
      bad('null value', { value: null, expectedRevision: null }),
      bad('false value', { value: false, expectedRevision: null }),
      bad('negative value', { value: -1, expectedRevision: null }),
      bad('fractional value', { value: 1.5, expectedRevision: null }),
      bad('value above max', { value: MAX + 1, expectedRevision: null }),
      bad('empty string value', { value: '', expectedRevision: null }),
      bad('array value', { value: [1], expectedRevision: null }),
      bad('object value', { value: { n: 1 }, expectedRevision: null }),
      bad('missing expectedRevision', { value: 1 }),
      bad('numeric string expectedRevision', { value: 1, expectedRevision: '3' }),
      bad('boolean expectedRevision', { value: 1, expectedRevision: true }),
      bad('string "null" expectedRevision', { value: 1, expectedRevision: 'null' }),
      bad('negative expectedRevision', { value: 1, expectedRevision: -1 }),
      bad('expectedRevision above max', { value: 1, expectedRevision: MAX + 1 }),
      bad('null reason', { value: 1, expectedRevision: null, reason: null }),
      bad('empty reason', { value: 1, expectedRevision: null, reason: '' }),
      bad('blank reason', { value: 1, expectedRevision: null, reason: ' \t ' }),
      bad('NUL in reason', { value: 1, expectedRevision: null, reason: 'a\u0000b' }),
      bad('unknown property', { value: 1, expectedRevision: null, actor: 'alice' }),
      bad('effect on plan grant', { effect: 'grant', value: 1, expectedRevision: null }),
      bad('array body', [{ value: 1, expectedRevision: null }]),
      bad('null body', null),
    ],
  },
  {
    name: 'OverridePutRequest',
    schema: OverridePutRequest,
    cases: [
      ok('grant create', { effect: 'grant', value: 100, expectedRevision: null }),
      ok('grant zero', { effect: 'grant', value: 0, expectedRevision: 4 }),
      ok('revoke create', { effect: 'revoke', expectedRevision: null }),
      ok('revoke with reason', { effect: 'revoke', expectedRevision: 0, reason: 'Contract ended' }),
      bad('revoke with value (mixed union)', {
        effect: 'revoke',
        value: 1,
        expectedRevision: null,
      }),
      bad('revoke with value null (mixed union)', {
        effect: 'revoke',
        value: null,
        expectedRevision: null,
      }),
      bad('grant without value', { effect: 'grant', expectedRevision: null }),
      bad('grant with null value', { effect: 'grant', value: null, expectedRevision: null }),
      bad('grant with false value', { effect: 'grant', value: false, expectedRevision: null }),
      bad('missing effect', { value: 1, expectedRevision: null }),
      bad('unknown effect', { effect: 'deny', expectedRevision: null }),
      bad('missing expectedRevision', { effect: 'revoke' }),
      bad('grant with unknown property', {
        effect: 'grant',
        value: 1,
        expectedRevision: null,
        note: 'x',
      }),
      bad('revoke with unknown property', { effect: 'revoke', expectedRevision: null, note: 'x' }),
    ],
  },
  {
    name: 'RemoveRequest',
    schema: RemoveRequest,
    cases: [
      ok('token 0', { expectedRevision: 0 }),
      ok('token with reason', { expectedRevision: 12, reason: 'cleanup' }),
      bad('null token', { expectedRevision: null }),
      bad('missing token', {}),
      bad('string token', { expectedRevision: '12' }),
      bad('null reason', { expectedRevision: 12, reason: null }),
      bad('value on remove', { expectedRevision: 12, value: 1 }),
    ],
  },
  {
    name: 'PlanGrantMutationResponse',
    schema: PlanGrantMutationResponse,
    cases: [
      ok('created', {
        changed: true,
        entry: { capabilityKey: 'a', value: 0, revision: 9 },
        policyRevision: 9,
      }),
      ok('no-op', {
        changed: false,
        entry: { capabilityKey: 'a', value: 0, revision: 0 },
        policyRevision: 9,
      }),
      bad('null entry', { changed: true, entry: null, policyRevision: 9 }),
      bad('override entry on plan route', {
        changed: true,
        entry: { capabilityKey: 'a', effect: 'revoke', revision: 9 },
        policyRevision: 9,
      }),
    ],
  },
  {
    name: 'OverrideMutationResponse',
    schema: OverrideMutationResponse,
    cases: [
      ok('revoke created', {
        changed: true,
        entry: { capabilityKey: 'a', effect: 'revoke', revision: 10 },
        policyRevision: 10,
      }),
      bad('plan entry on override route', {
        changed: true,
        entry: { capabilityKey: 'a', value: 1, revision: 10 },
        policyRevision: 10,
      }),
      bad('null entry', { changed: true, entry: null, policyRevision: 10 }),
    ],
  },
  {
    name: 'RemoveMutationResponse',
    schema: RemoveMutationResponse,
    cases: [
      ok('removed', { changed: true, entry: null, policyRevision: 11 }),
      bad('changed false', { changed: false, entry: null, policyRevision: 11 }),
      bad('entry present', {
        changed: true,
        entry: { capabilityKey: 'a', value: 1, revision: 11 },
        policyRevision: 11,
      }),
    ],
  },
  {
    name: 'HistoryEntry',
    schema: HistoryEntry,
    cases: [
      ok('plan create', {
        ...historyBase,
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'create',
        before: null,
        after: { value: 0 },
      }),
      ...[' reason', 'reason\n'].map((reason) =>
        bad('plan create with untrimmed reason ' + JSON.stringify(reason), {
          ...historyBase,
          reason,
          subjectKind: 'plan',
          subjectId: 'pro',
          operation: 'create',
          before: null,
          after: { value: 0 },
        }),
      ),
      ok('plan update with reason, no actor', {
        ...historyBase,
        actor: null,
        reason: 'Raise limit',
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'update',
        before: { value: 50 },
        after: { value: 100 },
      }),
      ok('account update grant to revoke', {
        ...historyBase,
        subjectKind: 'account',
        subjectId: 'acct_000123',
        operation: 'update',
        before: { effect: 'grant', value: 1 },
        after: { effect: 'revoke' },
      }),
      bad('account update missing before', {
        ...historyBase,
        subjectKind: 'account',
        subjectId: 'acct_000123',
        operation: 'update',
        before: null,
        after: { effect: 'revoke' },
      }),
      bad('account create with before', {
        ...historyBase,
        subjectKind: 'account',
        subjectId: 'acct_000123',
        operation: 'create',
        before: { effect: 'revoke' },
        after: { effect: 'revoke' },
      }),
      bad('account delete with after', {
        ...historyBase,
        subjectKind: 'account',
        subjectId: 'acct_000123',
        operation: 'delete',
        before: { effect: 'revoke' },
        after: { effect: 'revoke' },
      }),
      ok('account delete of revoke', {
        ...historyBase,
        id: MAX,
        subjectKind: 'account',
        subjectId: 'acct_000123',
        operation: 'delete',
        before: { effect: 'revoke' },
        after: null,
      }),
      bad('create with before', {
        ...historyBase,
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'create',
        before: { value: 1 },
        after: { value: 2 },
      }),
      bad('delete with after', {
        ...historyBase,
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'delete',
        before: { value: 1 },
        after: { value: 2 },
      }),
      bad('update missing before', {
        ...historyBase,
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'update',
        before: null,
        after: { value: 2 },
      }),
      bad('plan subject with override snapshot', {
        ...historyBase,
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'create',
        before: null,
        after: { effect: 'grant', value: 1 },
      }),
      bad('account subject with plan snapshot', {
        ...historyBase,
        subjectKind: 'account',
        subjectId: 'acct_000123',
        operation: 'create',
        before: null,
        after: { value: 1 },
      }),
      bad('account revoke snapshot carrying value (mixed union)', {
        ...historyBase,
        subjectKind: 'account',
        subjectId: 'acct_000123',
        operation: 'create',
        before: null,
        after: { effect: 'revoke', value: true },
      }),
      bad('snapshot carrying revision', {
        ...historyBase,
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'create',
        before: null,
        after: { value: 1, revision: 1 },
      }),
      bad('id 0', {
        ...historyBase,
        id: 0,
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'create',
        before: null,
        after: { value: 1 },
      }),
      bad('actor not in identifier grammar', {
        ...historyBase,
        actor: 'Alice',
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'create',
        before: null,
        after: { value: 1 },
      }),
      bad('blank stored reason', {
        ...historyBase,
        reason: ' ',
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'create',
        before: null,
        after: { value: 1 },
      }),
      bad('non-UTC timestamp', {
        ...historyBase,
        at: '2026-12-13T13:00:00.000-05:00',
        subjectKind: 'plan',
        subjectId: 'pro',
        operation: 'create',
        before: null,
        after: { value: 1 },
      }),
      bad('unknown subject kind', {
        ...historyBase,
        subjectKind: 'capability',
        subjectId: 'a',
        operation: 'create',
        before: null,
        after: { value: 1 },
      }),
    ],
  },
  {
    name: 'PlanDetailResponse',
    schema: PlanDetailResponse,
    cases: [
      ok('with grants', {
        id: 'pro',
        name: 'Pro',
        description: 'For teams.',
        grants: [{ capabilityKey: 'a', value: true, revision: 0 }],
      }),
      ok('no grants', { id: 'pro', name: 'Pro', description: null, grants: [] }),
      bad('missing grants', { id: 'pro', name: 'Pro', description: null }),
    ],
  },
  {
    name: 'AccountListResponse',
    schema: AccountListResponse,
    cases: [
      ok('last page', { items: [], nextOffset: null, total: 0 }),
      ok('more pages', {
        items: [{ id: 'acct_000001', name: 'Acme', planId: 'pro' }],
        nextOffset: 20,
        total: 21,
      }),
      bad('missing nextOffset', { items: [], total: 0 }),
      bad('missing total', { items: [], nextOffset: null }),
      bad('negative nextOffset', { items: [], nextOffset: -1, total: 0 }),
      bad('negative total', { items: [], nextOffset: null, total: -1 }),
    ],
  },
  {
    name: 'HistoryListResponse',
    schema: HistoryListResponse,
    cases: [
      ok('last page', { items: [], nextBefore: null }),
      bad('nextBefore 0', { items: [], nextBefore: 0 }),
    ],
  },
  {
    name: 'ActorListResponse',
    schema: ActorListResponse,
    cases: [
      ok('two actors', { items: ['alice', 'bob'] }),
      bad('null actor', { items: [null] }),
      bad('actor outside the identifier grammar', { items: ['Alice Smith'] }),
    ],
  },
  {
    name: 'ReadErrorResponse',
    schema: ReadErrorResponse,
    cases: [
      ok('evaluation 404 with empty details', err('account_not_found', {}, 'Account not found')),
      ok('query validation failure', err('validation_failed', { issues: [issue('/query/limit')] })),
      ok('evaluation storage unavailable', err('storage_unavailable', {})),
      ok('unknown route', err('route_not_found', {})),
      bad('outcome on a read error', err('storage_unavailable', { outcome: 'unknown' })),
      bad('not_committed on a read 404', err('plan_not_found', { outcome: 'not_committed' })),
      bad('conflict code on a read', err('revision_conflict', { currentEntry: null })),
      bad('validation failure with no issues', err('validation_failed', { issues: [] })),
      bad(
        'issue with empty message',
        err('validation_failed', { issues: [{ path: '', message: '' }] }),
      ),
      bad('issue missing path', err('validation_failed', { issues: [{ message: 'x' }] })),
      bad('conflict details on a 404', err('plan_not_found', { currentEntry: null })),
      bad('missing details', { error: { code: 'internal_error', message: 'x' } }),
      bad('empty message', err('internal_error', {}, '')),
      bad('unknown code', err('teapot', {})),
      bad('stack leaked', {
        error: { code: 'internal_error', message: 'x', details: {}, stack: 'Error: ...' },
      }),
      bad('top-level extra field', { ...err('internal_error', {}), policyRevision: 1 }),
    ],
  },
  {
    name: 'PlanGrantMutationErrorResponse',
    schema: PlanGrantMutationErrorResponse,
    cases: [
      ok('timeout with unknown outcome', err('request_timeout', { outcome: 'unknown' })),
      ok('timeout confirmed not committed', err('request_timeout', { outcome: 'not_committed' })),
      bad('timeout without outcome', err('request_timeout', {})),
      bad('pre-handler rejection with unknown outcome', err('forbidden', { outcome: 'unknown' })),
      ok(
        'validation failure',
        err('validation_failed', { issues: [issue('/body/value')], outcome: 'not_committed' }),
      ),
      ok('unknown plan', err('plan_not_found', { outcome: 'not_committed' })),
      ok(
        'already exists with plan entry',
        err('already_exists', { currentEntry: grantEntry, outcome: 'not_committed' }),
      ),
      ok(
        'revision conflict with plan entry',
        err('revision_conflict', { currentEntry: grantEntry, outcome: 'not_committed' }),
      ),
      ok(
        'revision conflict, entry gone',
        err('revision_conflict', { currentEntry: null, outcome: 'not_committed' }),
      ),
      ok(
        'storage unavailable, unknown outcome',
        err('storage_unavailable', { outcome: 'unknown' }),
      ),
      ok('internal error, rollback confirmed', err('internal_error', { outcome: 'not_committed' })),
      ok('unsupported media type', err('unsupported_media_type', { outcome: 'not_committed' })),
      bad(
        'validation failure without outcome',
        err('validation_failed', { issues: [issue('/body')] }),
      ),
      bad('404 without outcome', err('plan_not_found', {})),
      bad('storage failure without outcome', err('storage_unavailable', {})),
      bad('internal error without outcome', err('internal_error', {})),
      bad('protocol error without outcome', err('payload_too_large', {})),
      bad('already exists without outcome', err('already_exists', { currentEntry: grantEntry })),
      bad('conflict without outcome', err('revision_conflict', { currentEntry: null })),
      bad(
        'validation failure with unknown outcome',
        err('validation_failed', { issues: [issue('/body')], outcome: 'unknown' }),
      ),
      bad('404 with unknown outcome', err('plan_not_found', { outcome: 'unknown' })),
      bad(
        'conflict with unknown outcome',
        err('revision_conflict', { currentEntry: null, outcome: 'unknown' }),
      ),
      bad('protocol error with unknown outcome', err('forbidden', { outcome: 'unknown' })),
      bad(
        'already exists with null entry',
        err('already_exists', { currentEntry: null, outcome: 'not_committed' }),
      ),
      bad(
        'override entry on the plan route',
        err('revision_conflict', { currentEntry: overrideEntry, outcome: 'not_committed' }),
      ),
      bad(
        'already exists with override entry on the plan route',
        err('already_exists', { currentEntry: overrideEntry, outcome: 'not_committed' }),
      ),
    ],
  },
  {
    name: 'OverrideMutationErrorResponse',
    schema: OverrideMutationErrorResponse,
    cases: [
      ok('timeout with unknown outcome', err('request_timeout', { outcome: 'unknown' })),
      ok('timeout confirmed not committed', err('request_timeout', { outcome: 'not_committed' })),
      bad('timeout without outcome', err('request_timeout', {})),
      bad('pre-handler rejection with unknown outcome', err('forbidden', { outcome: 'unknown' })),
      ok(
        'revision conflict with override entry',
        err('revision_conflict', { currentEntry: overrideEntry, outcome: 'not_committed' }),
      ),
      ok(
        'already exists with override grant',
        err('already_exists', {
          currentEntry: { capabilityKey: 'a', effect: 'grant', value: 0, revision: 5 },
          outcome: 'not_committed',
        }),
      ),
      ok('unknown account', err('account_not_found', { outcome: 'not_committed' })),
      ok('internal error, unknown outcome', err('internal_error', { outcome: 'unknown' })),
      bad(
        'plan entry on the override route',
        err('revision_conflict', { currentEntry: grantEntry, outcome: 'not_committed' }),
      ),
      bad('internal error without outcome', err('internal_error', {})),
    ],
  },
  {
    name: 'ErrorResponse (generic envelope)',
    schema: ErrorResponse,
    cases: [
      ok('read error', err('capability_not_found', {})),
      ok(
        'plan mutation conflict',
        err('revision_conflict', { currentEntry: grantEntry, outcome: 'not_committed' }),
      ),
      ok(
        'override mutation conflict',
        err('revision_conflict', { currentEntry: overrideEntry, outcome: 'not_committed' }),
      ),
      bad('conflict without outcome', err('revision_conflict', { currentEntry: null })),
      bad('unknown code', err('teapot', {})),
    ],
  },
  {
    name: 'AccountListQueryString',
    schema: AccountListQueryString,
    cases: [
      ok('empty query', {}),
      ok('all parameters', { search: ' acme ', limit: '100', offset: '0' }),
      ok('empty search', { search: '' }),
      ok('limit 0 passes syntax; range checked by parser', { limit: '0' }),
      bad('leading zero', { limit: '020' }),
      bad('exponent', { limit: '1e2' }),
      bad('negative', { offset: '-1' }),
      bad('plus sign', { offset: '+1' }),
      bad('fraction', { offset: '1.0' }),
      bad('empty limit', { limit: '' }),
      bad('whitespace', { limit: ' 5' }),
      bad('duplicate parameter parsed as array', { limit: ['10', '20'] }),
      bad('unknown parameter', { page: '2' }),
      bad('NUL in search', { search: 'a\u0000' }),
      bad('number instead of string', { limit: 10 }),
    ],
  },
  {
    name: 'HistoryListQueryString',
    schema: HistoryListQueryString,
    cases: [
      ok('empty query', {}),
      ok('subject pair', {
        subjectKind: 'account',
        subjectId: 'acct_000123',
        before: '42',
        limit: '5',
      }),
      ok('only subjectKind passes syntax; pairing checked by parser', { subjectKind: 'plan' }),
      bad('unknown subject kind', { subjectKind: 'capability', subjectId: 'a' }),
      bad('invalid subject ID', { subjectKind: 'plan', subjectId: 'Pro' }),
      bad('duplicate subjectId', { subjectKind: 'plan', subjectId: ['a', 'b'] }),
      bad('fractional before', { before: '4.5' }),
      bad('unknown parameter', { after: '1' }),
    ],
  },
];
