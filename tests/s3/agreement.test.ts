// M7-T01 (S3, D6, D18 O27): two independent built server processes on one
// database resolve every customer identically, with the same explanation and
// revision. Each answer is also held against the independent reference model, so
// two servers that were wrong alike would still fail. Same host only.
import {
  ACTING_AS_HEADER,
  type EvaluationResponse,
  type HistoryEntry,
  type HistoryListResponse,
  type OverrideMutationResponse,
  type PlanGrantMutationResponse,
  type RemoveMutationResponse,
} from '@solovis/shared';
import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readSeedManifest, type SeedManifest } from '../reference/manifest.ts';
import { ReferenceModel, type Edit, type ExpectedHistory } from '../reference/model.ts';
import { launch, launchBeside, type RunningServer } from '../support/launcher.ts';

type MutationResponse =
  PlanGrantMutationResponse | OverrideMutationResponse | RemoveMutationResponse;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ACTORS = ['demo-admin-1', 'demo-admin-2'];
const PLAN = 'pro';
const TESTS = 7;
const KEY = 'portfolios.max';

let a: RunningServer;
let b: RunningServer;
let manifest: SeedManifest;
let model: ReferenceModel;
/** What the history must hold, in commit order. */
const committed: ExpectedHistory[] = [];
/** What was compared, written out as the report. */
const report: Record<string, unknown> = {};

/** Whatever did start, so that a failed start leaves nothing running. */
const started: RunningServer[] = [];
const outcomes: boolean[] = [];

beforeAll(async () => {
  a = await launch();
  started.push(a);
  b = await launchBeside(a);
  started.push(b);
  manifest = readSeedManifest(a.manifestPath);
  model = new ReferenceModel(manifest, ACTORS);
}, 60_000);

afterEach(({ task }) => {
  outcomes.push(task.result?.state !== 'fail');
});

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

afterAll(async () => {
  // The first owns the files, so it goes last.
  for (const server of [...started].reverse()) await server.dispose();
  const directory = path.join(root, 'var', 's3');
  mkdirSync(directory, { recursive: true });
  const run = {
    passed: outcomes.length === TESTS && outcomes.every(Boolean),
    at: new Date().toISOString(),
    commit: git('rev-parse', 'HEAD'),
    uncommittedChanges: git('status', '--porcelain', '--untracked-files=no') !== '',
  };
  writeFileSync(
    path.join(directory, 'report.json'),
    `${JSON.stringify({ ...run, ...report }, null, 2)}\n`,
  );
});

interface Answer<T> {
  readonly status: number;
  readonly body: T;
}

async function send<T>(
  server: RunningServer,
  url: string,
  method = 'GET',
  body?: object,
): Promise<Answer<T>> {
  const response = await fetch(server.baseUrl + url, {
    method,
    headers:
      body === undefined
        ? {}
        : { 'content-type': 'application/json', [ACTING_AS_HEADER]: ACTORS[0] ?? '' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, body: (await response.json()) as T };
}

const evaluate = (server: RunningServer, account: string, key: string) =>
  send<EvaluationResponse>(server, `/v1/accounts/${account}/entitlements/${key}`);

function expected(account: string, key: string): EvaluationResponse {
  const result = model.evaluate(account, key);
  if (!result.ok) throw new Error(`the model refuses ${account} ${key}`);
  return result.body;
}

/** Asks both at once; both must give the model's whole answer. */
async function agree(account: string, key: string): Promise<EvaluationResponse> {
  const [left, right] = await Promise.all([evaluate(a, account, key), evaluate(b, account, key)]);
  expect([left.status, right.status]).toEqual([200, 200]);
  expect(right.body).toEqual(left.body);
  expect(left.body).toEqual(expected(account, key));
  return left.body;
}

const accountsOn = (plan: string) =>
  manifest.accounts.filter(([, , planId]) => planId === plan).map(([id]) => id);

function request(edit: Edit): [url: string, method: string, body: object] {
  const base =
    edit.subjectKind === 'plan'
      ? `/v1/plans/${edit.subjectId}/grants/${edit.capabilityKey}`
      : `/v1/accounts/${edit.subjectId}/overrides/${edit.capabilityKey}`;
  const { expectedRevision } = edit;
  if (edit.action === 'remove') return [`${base}/remove`, 'POST', { expectedRevision }];
  if (edit.subjectKind === 'plan') return [base, 'PUT', { value: edit.value, expectedRevision }];
  return edit.effect === 'revoke'
    ? [base, 'PUT', { effect: 'revoke', expectedRevision }]
    : [base, 'PUT', { effect: 'grant', value: edit.value, expectedRevision }];
}

const put = (server: RunningServer, edit: Edit) =>
  send<MutationResponse & { error?: { code: string; details: { outcome?: string } } }>(
    server,
    ...request(edit),
  );

/** Records an accepted edit in the model and holds the reply against it. */
function accept(edit: Edit, reply: Answer<MutationResponse>): number {
  const result = model.apply({ ...edit, actor: ACTORS[0] ?? null }, reply.body.policyRevision);
  if (!result.ok) throw new Error(`the model refuses the edit: ${result.code}`);
  expect([reply.status, reply.body.changed, reply.body.entry, reply.body.policyRevision]).toEqual([
    result.status,
    result.changed,
    result.entry,
    result.policyRevision,
  ]);
  if (result.history !== null) committed.push(result.history);
  return result.policyRevision;
}

async function commit(server: RunningServer, edit: Edit): Promise<number> {
  return accept(edit, await put(server, edit));
}

const token = (kind: 'plan' | 'account', id: string, key = KEY) =>
  model.entry(kind, id, key)?.revision ?? null;

const planEdit = (value: number): Edit => ({
  action: 'put',
  subjectKind: 'plan',
  subjectId: PLAN,
  capabilityKey: KEY,
  value,
  expectedRevision: token('plan', PLAN),
});

describe('two server processes on one database', () => {
  it('are separate processes on separate ports', () => {
    expect(new Set([a.pid, b.pid, process.pid]).size).toBe(3);
    expect(a.baseUrl).not.toBe(b.baseUrl);
    report['processes'] = [a, b].map(({ pid, baseUrl }) => ({ pid, baseUrl }));
    report['manifestSha256'] = a.manifestSha256;
    report['node'] = process.version;
    report['platform'] = `${process.platform} ${process.arch}`;
  });

  it('give every account the same decision and explanation for every capability', async () => {
    const seen = new Map<string, number>();
    const count = (what: string) => seen.set(what, (seen.get(what) ?? 0) + 1);
    let pairs = 0;
    for (const [account] of manifest.accounts) {
      for (const { key } of manifest.capabilities) {
        const body = await agree(account, key);
        pairs += 1;
        count(`type ${body.type}`);
        count(`source ${body.explanation.source}`);
        if (body.explanation.override?.effect === 'revoke') count('revoked');
        if (body.value === 0 && body.allowed) count('zero grant');
      }
    }
    expect(pairs).toBe(manifest.accounts.length * manifest.capabilities.length);
    expect(pairs).toBeGreaterThanOrEqual(100);
    for (const what of [
      'type boolean',
      'type integer',
      'type enum',
      'source plan',
      'source override',
      'source default',
      'revoked',
      'zero grant',
    ]) {
      expect(seen.get(what) ?? 0, what).toBeGreaterThan(0);
    }
    report['unchangedState'] = { pairs, cases: Object.fromEntries(seen) };
  });

  it('show an edit through either one to both as soon as it is acknowledged', async () => {
    const accounts = accountsOn(PLAN);
    const inheriting = accounts.find((id) => model.entry('account', id, KEY) === null) ?? '';
    expect(inheriting).not.toBe('');
    const override = { subjectKind: 'account', subjectId: inheriting, capabilityKey: KEY } as const;
    let pairs = 0;
    const check = async (revision: number, ids: readonly string[]) => {
      for (const id of ids) {
        expect((await agree(id, KEY)).policyRevision).toBe(revision);
        pairs += 1;
      }
    };
    for (const [index, writer] of [a, b].entries()) {
      await check(await commit(writer, planEdit(40 + index)), accounts);
      await check(
        await commit(writer, {
          ...override,
          action: 'put',
          effect: 'grant',
          value: 0,
          expectedRevision: null,
        }),
        [inheriting],
      );
      expect((await agree(inheriting, KEY)).value).toBe(0);
      await check(
        await commit(writer, {
          ...override,
          action: 'put',
          effect: 'revoke',
          expectedRevision: token('account', inheriting) ?? -1,
        }),
        [inheriting],
      );
      expect((await agree(inheriting, KEY)).allowed).toBe(false);
      await check(
        await commit(writer, {
          ...override,
          action: 'remove',
          expectedRevision: token('account', inheriting) ?? -1,
        }),
        [inheriting],
      );
      expect((await agree(inheriting, KEY)).value).toBe(40 + index);
    }
    expect(pairs).toBeGreaterThan(0);
    report['afterEdits'] = { pairs, writers: 2 };
  });

  it('never give a wrong or older answer while the two are being edited', async () => {
    const watched = accountsOn(PLAN).slice(0, 8);
    const snapshot = () => new Map(watched.map((id) => [id, expected(id, KEY)]));
    const states = new Map([[model.policyRevision, snapshot()]]);
    let acknowledged = model.policyRevision;
    let done = false;
    const observed: { account: string; sentAfter: number; bodies: EvaluationResponse[] }[] = [];

    // One failure stops everyone, so nothing keeps editing under a later test.
    const stopping = async (work: () => Promise<void>) => {
      try {
        await work();
      } finally {
        done = true;
      }
    };
    const stopped = () => done;
    const reader = async (first: number) => {
      for (let turn = first; !stopped(); turn += 1) {
        const account = watched[turn % watched.length] ?? '';
        const sentAfter = acknowledged;
        const [left, right] = await Promise.all([
          evaluate(a, account, KEY),
          evaluate(b, account, KEY),
        ]);
        expect([left.status, right.status]).toEqual([200, 200]);
        observed.push({ account, sentAfter, bodies: [left.body, right.body] });
      }
    };
    const writer = async () => {
      for (let round = 0; round < 60 && !stopped(); round += 1) {
        // Reads keep running; this only stops the writes outrunning them.
        const before = observed.length;
        while (observed.length < before + 2 && !stopped()) {
          await new Promise((r) => setTimeout(r, 1));
        }
        acknowledged = await commit(round % 2 === 0 ? a : b, planEdit(100 + round));
        states.set(acknowledged, snapshot());
      }
    };
    // A reader ends only when the writer has, or on a failure of its own.
    const results = await Promise.allSettled(
      [writer, () => reader(0), () => reader(3), () => reader(5)].map(stopping),
    );
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
    }

    let samePairs = 0;
    const revisions = new Set<number>();
    for (const { account, sentAfter, bodies } of observed) {
      for (const body of bodies) {
        expect(body).toEqual(states.get(body.policyRevision)?.get(account));
        expect(body.policyRevision).toBeGreaterThanOrEqual(sentAfter);
        revisions.add(body.policyRevision);
      }
      const [left, right] = bodies;
      if (left?.policyRevision === right?.policyRevision) {
        expect(right).toEqual(left);
        samePairs += 1;
      }
    }
    expect(samePairs).toBeGreaterThanOrEqual(30);
    expect(revisions.size).toBeGreaterThanOrEqual(20);
    report['whileEditing'] = {
      edits: 60,
      answers: observed.length * 2,
      pairsAtOneRevision: samePairs,
      revisionsSeen: revisions.size,
    };
  });

  it('let only one of two competing saves through', async () => {
    for (const [index, [first, second]] of [
      [a, b],
      [b, a],
    ].entries()) {
      if (first === undefined || second === undefined) throw new Error('two servers');
      // A new value each time: saving what is already there changes nothing,
      // and would leave the other save's token current.
      const stale = planEdit(200 + index);
      await commit(first, { ...stale, value: 250 + index } as Edit);
      const refused = await put(second, stale);
      expect([refused.status, refused.body.error?.code]).toEqual([409, 'revision_conflict']);
      // The refused save wrote nothing: value and revision are still the model's.
      await agree(accountsOn(PLAN)[0] ?? '', KEY);
    }

    const losers: Record<string, number> = {};
    const rounds = 25;
    for (let round = 0; round < rounds; round += 1) {
      const edits = [planEdit(300 + round), planEdit(400 + round)] as const;
      const replies = await Promise.all([put(a, edits[0]), put(b, edits[1])]);
      const winners = replies.flatMap((reply, i) => (reply.status === 200 ? [i] : []));
      expect(winners).toHaveLength(1);
      const winner = winners[0] === 0 ? 0 : 1;
      accept(edits[winner], replies[winner]);
      const loser = replies[1 - winner];
      expect([
        [409, 'revision_conflict', 'not_committed'],
        [503, 'storage_unavailable', 'not_committed'],
      ]).toContainEqual([
        loser?.status,
        loser?.body.error?.code,
        loser?.body.error?.details.outcome,
      ]);
      const status = String(loser?.status);
      losers[status] = (losers[status] ?? 0) + 1;
      await agree(accountsOn(PLAN)[0] ?? '', KEY);
    }
    report['competingSaves'] = { ordered: 2, simultaneous: rounds, loserStatuses: losers };
  });

  it('write nothing while the database is locked, and still answer checks', async () => {
    const account = accountsOn(PLAN)[0] ?? '';
    const holder = new Database(a.databasePath, { fileMustExist: true });
    try {
      holder.exec('BEGIN IMMEDIATE');
      for (const server of [a, b]) {
        const reply = await put(server, planEdit(500));
        expect([reply.status, reply.body.error?.code, reply.body.error?.details.outcome]).toEqual([
          503,
          'storage_unavailable',
          'not_committed',
        ]);
      }
      await agree(account, KEY);
    } finally {
      holder.close();
    }
    await commit(b, planEdit(501));
    await agree(account, KEY);
  });

  it('list the same history, with exactly the accepted edits', async () => {
    const subjects = new Set(committed.map((e) => `${e.subjectKind}/${e.subjectId}`));
    let entries = 0;
    for (const subject of subjects) {
      const [kind, id] = subject.split('/');
      const read = async (server: RunningServer) => {
        const items: HistoryEntry[] = [];
        let before: number | null = null;
        do {
          const query = `subjectKind=${kind ?? ''}&subjectId=${id ?? ''}&limit=50`;
          const page: Answer<HistoryListResponse> = await send<HistoryListResponse>(
            server,
            `/v1/history?${query}${before === null ? '' : `&before=${String(before)}`}`,
          );
          expect(page.status).toBe(200);
          items.push(...page.body.items);
          before = page.body.nextBefore;
        } while (before !== null);
        return items;
      };
      const [left, right] = await Promise.all([read(a), read(b)]);
      expect(right).toEqual(left);
      expect(left.map(({ at, ...entry }) => (expect(at).toBeTruthy(), entry))).toEqual(
        committed.filter((e) => `${e.subjectKind}/${e.subjectId}` === subject).reverse(),
      );
      entries += left.length;
    }
    expect(entries).toBe(committed.length);
    report['history'] = { entries, subjects: subjects.size };
  });
});
