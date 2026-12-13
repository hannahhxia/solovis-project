/**
 * M0-T02 probe: source-aware JSON parsing (D13, TASKS M0-T02).
 *
 * Establishes whether the pinned runtime exposes the raw token text of JSON
 * primitives to a JSON.parse reviver (`context.source`), so that mutation
 * bodies can reject non-canonical numeric tokens (fractions, exponents,
 * negative zero, unsafe integers) that binary floating-point parsing would
 * otherwise silently round to a valid integer. It also checks that the same
 * reviver works through secure-json-parse, which Fastify uses for
 * prototype-poisoning protection, and that the protection is retained.
 *
 * This is a capability probe, not the production parser (M2-T03 builds that).
 * Run: node scripts/probes/json-source-parser.ts   (exit 0 = all expectations met)
 */
import sjson from 'secure-json-parse';

interface ReviverContext {
  readonly source?: string;
}

interface Case {
  readonly token: string;
  readonly parsed: number;
  readonly canonicalSafe: boolean;
}

// Canonical wire syntax for benefit values and revision tokens (D13):
// unsigned decimal integer without leading zeros, within the safe-integer range.
const CANONICAL_UNSIGNED = /^(?:0|[1-9][0-9]*)$/;

function isCanonicalSafeInteger(source: string): boolean {
  return CANONICAL_UNSIGNED.test(source) && Number.isSafeInteger(Number(source));
}

const cases: readonly Case[] = [
  { token: '0', parsed: 0, canonicalSafe: true },
  { token: '100', parsed: 100, canonicalSafe: true },
  { token: '9007199254740991', parsed: 9007199254740991, canonicalSafe: true },
  // Rounds to MAX_SAFE_INTEGER under ordinary parsing: the trap D13 names.
  { token: '9007199254740991.4', parsed: 9007199254740991, canonicalSafe: false },
  // Underflows to 0 under ordinary parsing: the other trap D13 names.
  { token: '1e-400', parsed: 0, canonicalSafe: false },
  { token: '1.0', parsed: 1, canonicalSafe: false },
  { token: '1E3', parsed: 1000, canonicalSafe: false },
  { token: '-0', parsed: -0, canonicalSafe: false },
  { token: '-1', parsed: -1, canonicalSafe: false },
  { token: '9007199254740992', parsed: 9007199254740992, canonicalSafe: false },
];

let failures = 0;
function check(label: string, ok: boolean, detail: string): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  ${detail}`);
  if (!ok) failures += 1;
}

type Parse = (text: string, reviver: (key: string, value: unknown, context?: ReviverContext) => unknown) => unknown;

const parsers: ReadonlyArray<readonly [string, Parse]> = [
  ['JSON.parse', (text, reviver) => JSON.parse(text, reviver as (key: string, value: unknown) => unknown)],
  [
    'secure-json-parse',
    (text, reviver) =>
      sjson.parse(text, reviver as (key: string, value: unknown) => unknown, {
        protoAction: 'error',
        constructorAction: 'error',
      }),
  ],
];

console.log(`node ${process.version}  v8 ${process.versions.v8}  ${process.platform}/${process.arch}`);

for (const [name, parse] of parsers) {
  for (const c of cases) {
    let seenSource: string | undefined;
    const parsed = parse(`{"value":${c.token}}`, (key, value, context) => {
      if (key === 'value') seenSource = context?.source;
      return value;
    }) as { value: number };
    const sourceOk = seenSource === c.token;
    const parsedOk = Object.is(parsed.value, c.parsed);
    const classifiedOk = seenSource !== undefined && isCanonicalSafeInteger(seenSource) === c.canonicalSafe;
    check(
      `${name} ${c.token}`,
      sourceOk && parsedOk && classifiedOk,
      `source=${String(seenSource)} parsed=${Object.is(parsed.value, -0) ? '-0' : String(parsed.value)} canonicalSafe=${String(seenSource !== undefined && isCanonicalSafeInteger(seenSource))}`,
    );
  }
  // Strings must remain distinguishable from numbers: source includes the quotes.
  let stringSource: string | undefined;
  parse('{"value":"5"}', (key, value, context) => {
    if (key === 'value') stringSource = context?.source;
    return value;
  });
  check(`${name} string token`, stringSource === '"5"', `source=${String(stringSource)}`);
}

// Prototype-poisoning protection must be retained when a reviver is supplied.
const poisoned = ['{"__proto__":{"polluted":true}}', '{"constructor":{"prototype":{"polluted":true}}}'];
for (const text of poisoned) {
  let rejected = false;
  try {
    sjson.parse(text, (_key: string, value: unknown) => value, { protoAction: 'error', constructorAction: 'error' });
  } catch {
    rejected = true;
  }
  check(`secure-json-parse rejects ${text}`, rejected, rejected ? 'threw' : 'accepted');
}
check('Object.prototype not polluted', !('polluted' in Object.prototype), '');

console.log(failures === 0 ? 'RESULT: capability established' : `RESULT: ${failures} failure(s)`);
process.exitCode = failures === 0 ? 0 : 1;
