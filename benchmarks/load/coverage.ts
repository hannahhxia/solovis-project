/**
 * Coverage of the entries actually being edited (O25): an edit is only tested
 * by reads it could change. For a plan edit, reads by accounts on the plan that
 * no override decides; for an override edit, reads by that account.
 */
import type { SeedManifest } from '../../tests/reference/manifest.ts';
import { editSucceeded, outcomeOf } from './accounting.ts';
import type { Exchange } from './dispatch.ts';

interface Decision {
  readonly type: string;
  readonly allowed: boolean;
  readonly policyRevision: number;
  readonly explanation: { readonly source: string };
}

const SECOND = 1_000_000_000n;

function decisions(reads: readonly Exchange[]) {
  return reads.flatMap((r) => {
    if (outcomeOf(r) !== 'successful' || r.end === null) return [];
    const [, , , account = '', , key = ''] = r.path.split('/');
    const body = JSON.parse(r.responseBody ?? 'null') as Partial<Decision> | null;
    if (
      typeof body?.type !== 'string' ||
      typeof body.allowed !== 'boolean' ||
      typeof body.policyRevision !== 'number' ||
      typeof body.explanation?.source !== 'string'
    )
      return [];
    const [start, end] = [BigInt(r.start), BigInt(r.end)];
    return [{ seq: r.seq, account, key, body: body as Decision, start, end }];
  });
}

export function coverage(
  manifest: SeedManifest,
  reads: readonly Exchange[],
  writes: readonly Exchange[],
  windowEnd: bigint,
) {
  const planOf = new Map(manifest.accounts.map(([id, , plan]) => [id, plan]));
  // Nothing is borrowed from reads that start in the drain (D7).
  const parsed = decisions(reads).filter((r) => r.start < windowEnd);
  const mix: Record<string, number> = {};
  for (const { body } of parsed) {
    const name = `${body.type}/${body.explanation.source}/${body.allowed ? 'allowed' : 'denied'}`;
    mix[name] = (mix[name] ?? 0) + 1;
  }
  const perEdit = writes.flatMap((w) => {
    if (!editSucceeded(w) || w.end === null) return [];
    const [, , root, subject = '', , key = ''] = w.path.split('/');
    const kind = root === 'plans' ? 'plan' : 'override';
    const revision = (JSON.parse(w.responseBody ?? '') as { policyRevision: number })
      .policyRevision;
    const [start, end] = [BigInt(w.start), BigInt(w.end)];
    const affected = parsed.filter(
      (r) =>
        r.key === key &&
        (kind === 'override'
          ? r.account === subject
          : planOf.get(r.account) === subject && r.body.explanation.source !== 'override'),
    );
    const during = affected.filter((r) => r.start <= end && r.end >= start);
    return [
      {
        kind,
        seq: w.seq,
        revision,
        before: affected.filter((r) => r.end < start && r.end >= start - SECOND).length,
        after: affected.filter(
          (r) => r.start > end && r.start <= end + SECOND && r.body.policyRevision >= revision,
        ).length,
        during: during.map((read) => read.seq),
        sawBoth:
          during.some((r) => r.body.policyRevision < revision) &&
          during.some((r) => r.body.policyRevision >= revision),
      },
    ];
  });
  const summary = (kind: string) => {
    const mine = perEdit.filter((e) => e.kind === kind);
    return {
      edits: mine.length,
      fewestReadsInSecondBefore: Math.min(...mine.map((e) => e.before)),
      fewestReadsInSecondAfter: Math.min(...mine.map((e) => e.after)),
      readsOverlapping: new Set(mine.flatMap((e) => e.during)).size,
      editsWithOverlap: mine.filter((e) => e.during.length > 0).length,
      editsWithNoOverlap: mine.filter((e) => e.during.length === 0).length,
      editsSeenBothWays: mine.filter((e) => e.sawBoth).length,
    };
  };
  return {
    plan: summary('plan'),
    override: summary('override'),
    decisionMix: mix,
    perEdit: perEdit.map(({ during, ...edit }) => ({ ...edit, during: during.length })),
  };
}
