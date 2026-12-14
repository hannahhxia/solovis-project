/** Independent server processes on one database, and what is then in it. */
import Database from 'better-sqlite3';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import type { Action, Point } from './server.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOOKS = [
  '--conditions=source',
  '--import',
  path.join(root, 'tests', 'support', 'ts-resolve.mjs'),
];

export interface Reply {
  readonly status: number;
  readonly body: {
    readonly changed?: boolean;
    readonly entry?: { value?: unknown; effect?: string; revision: number } | null;
    readonly policyRevision?: number;
    readonly allowed?: boolean;
    readonly value?: unknown;
    readonly error?: { code: string; details: { outcome?: string; currentEntry?: unknown } };
  };
}

export interface Server {
  readonly pid: number;
  get(url: string): Promise<Reply>;
  put(url: string, body: object): Promise<Reply>;
  remove(url: string, expectedRevision: number): Promise<Reply>;
  /** Arms one fault, which fires once. */
  arm(point: Point, action: Action): Promise<void>;
  /** Resolves when the armed fault has been reached. */
  reached(point: Point): Promise<void>;
  release(point: Point): void;
  output(): string;
  stop(): Promise<void>;
}

/** Waits for a condition another process brings about; fails rather than hangs. */
export async function until(what: string, condition: () => boolean): Promise<void> {
  const deadline = performance.now() + 10_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((settle) => setTimeout(settle, 2));
  }
}

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as Reply['body'],
});

async function startServer(databasePath: string, directory: string): Promise<Server> {
  const barriers = mkdtempSync(path.join(directory, 'barriers-'));
  const child: ChildProcess = spawn(
    process.execPath,
    [...HOOKS, path.join(root, 'tests', 'failure', 'server.ts'), databasePath, barriers],
    { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] },
  );
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const messages: Record<string, string>[] = [];
  child.on('message', (message) => messages.push(message as Record<string, string>));
  const exited = new Promise((settle) => child.on('close', settle));
  await until('the server', () => messages.some((m) => 'ready' in m) || child.exitCode !== null);
  const base = messages.find((m) => 'ready' in m)?.['ready'];
  if (base === undefined || child.pid === undefined) throw new Error(`no server: ${output}`);

  const send = (url: string, method: string, body: object) =>
    fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    }).then(reply);

  return {
    pid: child.pid,
    get: (url) => fetch(base + url).then(reply),
    put: (url, body) => send(url, 'PUT', body),
    remove: (url, expectedRevision) => send(`${url}/remove`, 'POST', { expectedRevision }),
    async arm(point, action) {
      const before = messages.length;
      child.send({ point, action });
      await until('arming', () => messages.slice(before).some((m) => m['armed'] === point));
    },
    reached: (point) =>
      until(`the ${point} fault`, () => existsSync(path.join(barriers, `${point}.reached`))),
    release(point) {
      writeFileSync(path.join(barriers, `${point}.release`), '');
    },
    output: () => output,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      // A server paused inside a transaction cannot act on the signal.
      const kill = setTimeout(() => child.kill('SIGKILL'), 2_000);
      await exited;
      clearTimeout(kill);
    },
  };
}

interface Row {
  readonly subject: string;
  readonly snapshot: string | null;
  readonly revision: number;
}

/** Read from a separate connection, so only what was committed is seen. */
function contents(databasePath: string) {
  const db = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    return db.transaction(() => ({
      history: db
        .prepare(
          `SELECT id, subject_kind || ' ' || subject_id || ' ' || capability_key AS subject,
                  operation, "before", "after" FROM policy_history ORDER BY id`,
        )
        .all() as {
        id: number;
        subject: string;
        operation: string;
        before: string | null;
        after: string | null;
      }[],
      current: db
        .prepare(
          `SELECT 'plan ' || plan_id || ' ' || capability_key AS subject,
                  json_object('value', json(value)) AS snapshot, revision FROM plan_grants
           UNION ALL
           SELECT 'account ' || account_id || ' ' || capability_key,
                  CASE effect WHEN 'revoke' THEN json_object('effect', effect)
                  ELSE json_object('effect', effect, 'value', json(value)) END, revision
             FROM account_overrides`,
        )
        .all() as Row[],
    }))();
  } finally {
    db.close();
  }
}

/** A disposable demo database with any number of server processes on it. */
export function cluster() {
  const directory = mkdtempSync(path.join(tmpdir(), 'entitlements-procs-'));
  const databasePath = path.join(directory, 'db.sqlite3');
  execFileSync(
    process.execPath,
    [
      ...HOOKS,
      path.join(root, 'apps', 'api', 'src', 'cli', 'db-init.ts'),
      '--profile',
      'demo',
      '--database',
      databasePath,
      '--manifest',
      path.join(directory, 'manifest.json'),
    ],
    { stdio: 'pipe' },
  );
  const seeded = new Map(contents(databasePath).current.map((row) => [row.subject, row]));
  const servers: Server[] = [];
  return {
    databasePath,
    async server() {
      const server = await startServer(databasePath, directory);
      servers.push(server);
      return server;
    },
    history: () => contents(databasePath).history,
    /**
     * I4 over every entry that exists or ever changed: the current row is what
     * the last change left, at that change's ID, or the seed if never changed;
     * and each change starts from what the one before it left.
     */
    assertConsistent() {
      const { history, current } = contents(databasePath);
      const now = new Map(current.map((row) => [row.subject, row]));
      const last = new Map(
        [...seeded].map(([subject, row]) => [subject, { after: row.snapshot, id: row.revision }]),
      );
      for (const change of history) {
        expect(change.before).toBe(last.get(change.subject)?.after ?? null);
        expect(change.id).toBeGreaterThan(last.get(change.subject)?.id ?? -1);
        last.set(change.subject, { after: change.after, id: change.id });
      }
      for (const subject of new Set([...now.keys(), ...last.keys()])) {
        const expected = last.get(subject);
        const actual = now.get(subject);
        expect([subject, actual?.snapshot ?? null, actual?.revision]).toEqual([
          subject,
          expected?.after ?? null,
          typeof expected?.after === 'string' ? expected.id : undefined,
        ]);
      }
    },
    async dispose() {
      await Promise.all(servers.map((server) => server.stop()));
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

export type Cluster = ReturnType<typeof cluster>;

/** A seeded plan grant and an account override that does not exist yet. */
export const PLAN_ENTRY = '/v1/plans/pro/grants/users.max';
export const OTHER_PLAN_ENTRY = '/v1/plans/free/grants/portfolios.max';
/** On `pro`, with no override of the edited keys. */
export const ACCOUNT = 'acct_000001';
export const OVERRIDE_ENTRY = `/v1/accounts/${ACCOUNT}/overrides/portfolios.max`;

export async function planToken(server: Server, url = PLAN_ENTRY): Promise<number> {
  const [, , plans = '', plan = '', , key = ''] = url.split('/');
  const detail = (await server.get(`/v1/${plans}/${plan}`)).body as unknown as {
    grants: { capabilityKey: string; revision: number }[];
  };
  const grant = detail.grants.find((entry) => entry.capabilityKey === key);
  if (grant === undefined) throw new Error(`no seeded grant at ${url}`);
  return grant.revision;
}
