/**
 * Small live run for the trace checker (M2-T04, M5-T03/T04): warm-up reads,
 * then overlapping reads and serialized plan and override edits over real HTTP,
 * stamped with `process.hrtime.bigint()` in this one process; then the history
 * API pages and the rows read read-only; then checked. It is not a load test.
 * `npm run build` first.
 *
 * `node tests/checker/live-capture.ts [output-directory] [demo|acceptance]`
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkTrace } from '../../benchmarks/checker/check.ts';
import { TRACE_CLOCK, TRACE_VERSION } from '../../benchmarks/checker/trace.ts';
import type { TraceRequest } from '../../benchmarks/checker/trace.ts';
import { readSeedManifest } from '../reference/manifest.ts';
import { launch } from '../support/launcher.ts';

const ACTOR = 'demo-admin-1';
const READERS = 4;
const WRITE_GAP_MS = 25;
const WARMUP_READS = 40;
/** Enough further changes that the history API needs a second page of 100. */
const EXTRA_CHANGES = 100;

const [directory = mkdtempSync(path.join(tmpdir(), 'checker-live-')), profile = 'demo'] =
  process.argv.slice(2);
if (profile !== 'demo' && profile !== 'acceptance') throw new Error(`unknown profile ${profile}`);
mkdirSync(directory, { recursive: true });
const tracePath = path.join(directory, 'trace.jsonl');
const manifestPath = path.join(directory, 'manifest.json');

function found<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`the manifest has no ${what}`);
  return value;
}

/** Read the database read-only: policy rows and all history. */
function rows(file: string) {
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    const history = database
      .prepare(
        `SELECT id, subject_kind AS subjectKind, subject_id AS subjectId,
                capability_key AS capabilityKey, actor, operation, "before", "after", reason
           FROM policy_history ORDER BY id`,
      )
      .all();
    const current = database
      .prepare(
        `SELECT 'plan' AS subjectKind, plan_id AS subjectId, capability_key AS capabilityKey,
                NULL AS effect, value, revision
           FROM plan_grants
         UNION ALL
         SELECT 'account', account_id, capability_key, effect, value, revision
           FROM account_overrides`,
      )
      .all();
    return { history, current };
  } finally {
    database.close();
  }
}

/** Every history page, as the text the API sent. */
async function historyPages(base: string): Promise<string[]> {
  const pages: string[] = [];
  let query = '';
  for (;;) {
    const response = await fetch(`${base}/v1/history?limit=100${query}`);
    const text = await response.text();
    pages.push(text);
    const { nextBefore } = JSON.parse(text) as { nextBefore?: number | null };
    if (typeof nextBefore !== 'number') return pages;
    query = `&before=${String(nextBefore)}`;
  }
}

let pageCount: number;
const server = await launch({ profile });
try {
  copyFileSync(server.manifestPath, manifestPath);
  const manifest = readSeedManifest(manifestPath);

  // Targets: two plain accounts sharing the edited plan, one with an override, one elsewhere.
  const onPro = manifest.accounts.filter(([, , plan]) => plan === 'pro').map(([id]) => id);
  const pro = new Set(onPro);
  const proValue = new Map(
    manifest.planGrants.filter(([plan]) => plan === 'pro').map(([, key, value]) => [key, value]),
  );
  const limit = found(
    manifest.capabilities.find(
      (item) =>
        item.type === 'integer' &&
        proValue.has(item.key) &&
        manifest.overrides.some(([account, key]) => key === item.key && pro.has(account)),
    ),
    'integer capability granted and overridden on pro',
  ).key;
  const overridden = new Set(
    manifest.overrides.filter(([, key]) => key === limit).map(([account]) => account),
  );
  const [edited, peer] = onPro.filter((id) => !overridden.has(id));
  const a = found(edited, 'account to edit');
  const withOverride = found(
    onPro.find((id) => overridden.has(id)),
    'overridden account',
  );
  const elsewhere = found(
    manifest.accounts.find(([, , plan]) => plan !== 'pro'),
    'account on another plan',
  )[0];
  const granted = new Set(manifest.planGrants.map(([plan, key]) => `${plan} ${key}`));
  const [newPlan, newKey] = found(
    manifest.plans
      .flatMap((plan) =>
        manifest.capabilities
          .filter((item) => item.type === 'boolean' && !granted.has(`${plan.id} ${item.key}`))
          .map((item) => [plan.id, item.key] as const),
      )
      .at(0),
    'ungranted boolean capability',
  );
  const newPlanAccount = found(
    manifest.accounts.find(([, , plan]) => plan === newPlan),
    'account on the plan gaining a grant',
  )[0];
  const tier = found(
    manifest.capabilities.find((item) => item.type === 'enum' && proValue.has(item.key)),
    'enum capability granted on pro',
  );
  const otherTier = found(
    tier.enumOptions?.find((option) => option !== proValue.get(tier.key)),
    'second tier',
  );
  const base = Number(proValue.get(limit));

  const before = rows(server.databasePath);
  const initial = { kind: 'initial', historyCount: before.history.length, current: before.current };

  const records: TraceRequest[] = [];
  let dispatched = 0;
  async function send(
    method: 'GET' | 'PUT' | 'POST',
    route: string,
    body: object | null = null,
    actor: string | null = null,
    phase: 'warmup' | 'measured' = 'measured',
  ): Promise<string | null> {
    const seq = ++dispatched;
    const requestBody = body === null ? null : JSON.stringify(body);
    const init: RequestInit =
      requestBody === null
        ? { method }
        : {
            method,
            body: requestBody,
            headers: {
              'content-type': 'application/json',
              ...(actor === null ? {} : { 'x-acting-as': actor }),
            },
          };
    const sent = { kind: 'request', seq, phase, method, path: route, actor, requestBody } as const;
    const start = process.hrtime.bigint();
    try {
      const response = await fetch(`${server.baseUrl}${route}`, init);
      const responseBody = await response.text();
      records.push({
        ...sent,
        start: String(start),
        end: String(process.hrtime.bigint()),
        status: response.status,
        cacheControl: response.headers.get('cache-control'),
        responseBody,
      });
      return responseBody;
    } catch {
      // Recorded as having no response; the checker rejects the trace.
      records.push({
        ...sent,
        start: String(start),
        end: null,
        status: null,
        cacheControl: null,
        responseBody: null,
        failure: 'transport',
      });
      return null;
    }
  }

  const evaluation = (account: string, key: string) =>
    `/v1/accounts/${account}/entitlements/${key}`;
  const routes = [
    evaluation(a, limit),
    evaluation(found(peer, 'second plain account'), limit),
    evaluation(withOverride, limit),
    evaluation(elsewhere, limit),
    evaluation(a, tier.key),
    evaluation(newPlanAccount, newKey),
    evaluation('acct_999999', limit),
    evaluation(a, 'no.such.capability'),
  ];

  const route = () => found(routes[turn++ % routes.length], 'route');
  let turn = 0;
  for (let k = 0; k < WARMUP_READS; k += 1) await send('GET', route(), null, null, 'warmup');

  const windowStart = process.hrtime.bigint();
  let writing = true;
  const reader = async () => {
    while (writing) {
      await send('GET', route());
      await sleep(1);
    }
  };

  const override = `/v1/accounts/${a}/overrides/${limit}`;
  const planLimit = `/v1/plans/pro/grants/${limit}`;
  const newGrant = `/v1/plans/${newPlan}/grants/${newKey}`;
  /** Send one edit; the returned revision is the next token. */
  async function edit(
    method: 'PUT' | 'POST',
    target: string,
    body: object,
    actor: string | null = ACTOR,
  ): Promise<number> {
    await sleep(WRITE_GAP_MS);
    const path = method === 'POST' ? `${target}/remove` : target;
    const text = await send(method, path, body, actor);
    const parsed = JSON.parse(text ?? '{}') as { policyRevision?: number };
    return parsed.policyRevision ?? -1;
  }
  const writer = async () => {
    const created = await edit('PUT', override, {
      effect: 'grant',
      value: 7,
      expectedRevision: null,
      reason: 'live run create',
    });
    const planned = await edit('PUT', planLimit, { value: base + 5, expectedRevision: 0 });
    const revoked = await edit(
      'PUT',
      override,
      { effect: 'revoke', expectedRevision: created },
      null,
    );
    const added = await edit('PUT', newGrant, { value: true, expectedRevision: null });
    const zero = await edit('PUT', override, {
      effect: 'grant',
      value: 0,
      expectedRevision: revoked,
    });
    await edit('PUT', override, { effect: 'grant', value: 0, expectedRevision: zero }); // no-op
    await edit('PUT', `/v1/plans/pro/grants/${tier.key}`, {
      value: otherTier,
      expectedRevision: 0,
    });
    await edit('PUT', override, { effect: 'grant', value: 9, expectedRevision: created }); // 409
    const raised = await edit('PUT', planLimit, { value: base + 6, expectedRevision: planned });

    await edit('POST', override, { expectedRevision: zero, reason: 'live run remove' });
    await edit('POST', override, { expectedRevision: zero }); // repeated: 409
    let token = await edit(
      'PUT',
      override,
      { effect: 'revoke', expectedRevision: null },
      'demo-admin-2',
    );
    await edit('POST', newGrant, { expectedRevision: added }, null);
    await edit('PUT', newGrant, { value: true, expectedRevision: null }, null);
    await edit('POST', planLimit, { expectedRevision: raised });
    await edit('PUT', planLimit, { value: base + 7, expectedRevision: null });
    for (let k = 0; k < EXTRA_CHANGES; k += 1) {
      token = await edit('PUT', override, {
        effect: 'grant',
        value: k,
        expectedRevision: token,
      });
    }
    await sleep(WRITE_GAP_MS);
    writing = false;
  };

  await Promise.all([writer(), ...Array.from({ length: READERS }, reader)]);
  const window = { start: String(windowStart), end: String(process.hrtime.bigint()) };
  const apiHistory = await historyPages(server.baseUrl);
  await server.stop();
  const after = rows(server.databasePath);

  const header = {
    kind: 'header',
    version: TRACE_VERSION,
    clock: TRACE_CLOCK,
    profile,
    manifestSha256: server.manifestSha256,
  };
  const final = { kind: 'final', ...after, requestCount: dispatched, apiHistory, window };
  writeFileSync(
    tracePath,
    [header, initial, ...records, final].map((record) => `${JSON.stringify(record)}\n`).join(''),
  );
  pageCount = apiHistory.length;
} finally {
  await server.dispose();
}

const report = checkTrace(readFileSync(tracePath, 'utf8'), readFileSync(manifestPath, 'utf8'), {
  actors: ['demo-admin-1', 'demo-admin-2'],
});
const { verdict, counts } = report;
console.log(JSON.stringify({ profile, verdict, historyPages: pageCount, counts }));
for (const finding of report.findings.slice(0, 20)) {
  console.log(`${finding.kind} ${finding.code}: ${finding.message}`);
}
console.log(`trace ${tracePath}\nmanifest ${manifestPath}`);
// A run with no overlap would show nothing about ordering, one page nothing about paging.
if (verdict !== 'pass' || counts.overlappingReads === 0 || pageCount < 2) process.exitCode = 1;
