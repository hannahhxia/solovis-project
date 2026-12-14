/**
 * Small live run for the trace checker (M2-T04): overlapping reads plus
 * serialized plan and override edits over real HTTP, stamped with
 * `process.hrtime.bigint()` in this one process, then the final rows read
 * read-only, then checked. It is not a load test. `npm run build` first.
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

  const records: TraceRequest[] = [];
  let dispatched = 0;
  async function send(method: 'GET' | 'PUT', route: string, body?: object): Promise<string | null> {
    const seq = ++dispatched;
    const requestBody = body === undefined ? null : JSON.stringify(body);
    const actor = method === 'PUT' ? ACTOR : null;
    const init: RequestInit =
      requestBody === null
        ? { method }
        : {
            method,
            body: requestBody,
            headers: { 'content-type': 'application/json', 'x-acting-as': ACTOR },
          };
    let status: number | null = null;
    let responseBody: string | null = null;
    let end: bigint | null = null;
    const start = process.hrtime.bigint();
    try {
      const response = await fetch(`${server.baseUrl}${route}`, init);
      const text = await response.text();
      end = process.hrtime.bigint();
      status = response.status;
      responseBody = text;
    } catch {
      // Recorded as dropped; the checker rejects the trace.
    }
    records.push({
      kind: 'request',
      seq,
      method,
      path: route,
      actor,
      requestBody,
      start: String(start),
      end: end === null ? null : String(end),
      status,
      responseBody,
    });
    return responseBody;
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

  let writing = true;
  let turn = 0;
  const reader = async () => {
    while (writing) {
      await send('GET', found(routes[turn++ % routes.length], 'route'));
      await sleep(1);
    }
  };

  const override = `/v1/accounts/${a}/overrides/${limit}`;
  const planLimit = `/v1/plans/pro/grants/${limit}`;
  /** Send one edit; the returned revision is the next token. */
  async function put(route: string, body: object): Promise<number> {
    await sleep(WRITE_GAP_MS);
    const text = await send('PUT', route, body);
    const parsed = JSON.parse(text ?? '{}') as { policyRevision?: number };
    return parsed.policyRevision ?? -1;
  }
  const writer = async () => {
    const created = await put(override, {
      effect: 'grant',
      value: 7,
      expectedRevision: null,
      reason: 'live run create',
    });
    const planned = await put(planLimit, { value: base + 5, expectedRevision: 0 });
    const revoked = await put(override, { effect: 'revoke', expectedRevision: created });
    await put(`/v1/plans/${newPlan}/grants/${newKey}`, { value: true, expectedRevision: null });
    const zero = await put(override, { effect: 'grant', value: 0, expectedRevision: revoked });
    await put(override, { effect: 'grant', value: 0, expectedRevision: zero }); // no-op
    await put(`/v1/plans/pro/grants/${tier.key}`, { value: otherTier, expectedRevision: 0 });
    await put(override, { effect: 'grant', value: 9, expectedRevision: created }); // stale: 409
    await put(planLimit, { value: base + 6, expectedRevision: planned });
    await sleep(WRITE_GAP_MS);
    writing = false;
  };

  await Promise.all([writer(), ...Array.from({ length: READERS }, reader)]);
  await server.stop();

  const database = new DatabaseSync(server.databasePath, { readOnly: true });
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
  database.close();

  const header = {
    kind: 'header',
    version: TRACE_VERSION,
    clock: TRACE_CLOCK,
    profile,
    manifestSha256: server.manifestSha256,
  };
  const final = { kind: 'final', history, current, requestCount: dispatched };
  writeFileSync(
    tracePath,
    [header, ...records, final].map((record) => `${JSON.stringify(record)}\n`).join(''),
  );
} finally {
  await server.dispose();
}

const report = checkTrace(readFileSync(tracePath, 'utf8'), readFileSync(manifestPath, 'utf8'), {
  actors: ['demo-admin-1', 'demo-admin-2'],
});
console.log(JSON.stringify({ profile, verdict: report.verdict, counts: report.counts }));
for (const finding of report.findings.slice(0, 20)) {
  console.log(`${finding.kind} ${finding.code}: ${finding.message}`);
}
console.log(`trace ${tracePath}\nmanifest ${manifestPath}`);
// A run with no overlap would show nothing about ordering.
if (report.verdict !== 'pass' || report.counts.overlappingReads === 0) process.exitCode = 1;
