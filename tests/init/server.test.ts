// M2-T01: the real server process: startup checks, real HTTP and shutdown.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { connect } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { demoDatabase } from '../support/policy-db.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

let demo: ReturnType<typeof demoDatabase>;
beforeEach(() => {
  demo = demoDatabase();
});
afterEach(() => {
  demo.close();
});

function server(env: Record<string, string>) {
  const child = spawn(
    process.execPath,
    [
      '--conditions=source',
      '--import',
      path.join(root, 'tests', 'support', 'ts-resolve.mjs'),
      path.join(root, 'apps', 'api', 'src', 'main.ts'),
    ],
    { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
  }
  const exited = new Promise<number | null>((settle) => child.on('close', settle));
  const listening = async (): Promise<string> => {
    const deadline = performance.now() + 10_000;
    while (performance.now() < deadline) {
      const address = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
      if (address !== undefined) return address;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(output);
      await new Promise((settle) => setTimeout(settle, 20));
    }
    throw new Error(`server readiness timed out: ${output}`);
  };
  return { child, exited, listening, output: () => output };
}

describe('server process', () => {
  it('serves evaluations on loopback and shuts down cleanly on SIGTERM', async () => {
    const running = server({
      ENTITLEMENTS_DB_PATH: demo.file,
      ENTITLEMENTS_PORT: '0',
      ENTITLEMENTS_METRICS: '1',
    });
    try {
      const base = await running.listening();
      // Fastify logs every address it bound: a wider bind would list more.
      const bound = running.output().matchAll(/Server listening at ([^"\s]+)/g);
      expect(Array.from(bound, (match) => match[1])).toEqual([base]);
      // Before listening: what was verified.
      expect(running.output()).toMatch(
        /"sqlite":"3\.54\.1","profile":"demo",.*"journalMode":"wal","synchronous":2,.*"busyTimeoutMs":25,.*"msg":"database verified"/,
      );
      expect((await fetch(`${base}/health/ready`)).status).toBe(200);
      const response = await fetch(`${base}/v1/accounts/acct_000001/entitlements/portfolios.max`);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toMatchObject({ allowed: true, value: 25, policyRevision: 0 });
      const edit = await fetch(`${base}/v1/accounts/acct_000001/overrides/portfolios.max`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-acting-as': 'demo-admin-1' },
        body: JSON.stringify({ effect: 'grant', value: 9007199254740991, expectedRevision: null }),
      });
      expect(edit.status).toBe(201);
      expect(edit.headers.get('cache-control')).toBe('no-store');
      expect(await edit.text()).toContain('"value":9007199254740991,"revision":1');
      const after = await fetch(`${base}/v1/accounts/acct_000001/entitlements/portfolios.max`);
      expect(await after.json()).toMatchObject({ value: 9007199254740991, policyRevision: 1 });
      // The server reads history with the same actors it accepts on edits.
      const history = await fetch(`${base}/v1/history`);
      expect(await history.json()).toMatchObject({ items: [{ actor: 'demo-admin-1' }] });
      running.child.kill('SIGTERM');
      expect(await running.exited).toBe(0);
      // Opt-in counters: three reads and one create were answered.
      expect(running.output()).toMatch(/^metrics \{.*"statuses":\{"200":3,"201":1\}\}$/m);
    } finally {
      running.child.kill('SIGKILL');
    }
  }, 30_000);

  it('closes a keep-alive connection and the database on SIGTERM', async () => {
    const running = server({ ENTITLEMENTS_DB_PATH: demo.file, ENTITLEMENTS_PORT: '0' });
    try {
      const port = Number(new URL(await running.listening()).port);
      const socket = connect(port, '127.0.0.1');
      let answer = '';
      const complete = Promise.withResolvers<void>();
      socket.on('data', (chunk: Buffer) => {
        answer += chunk.toString();
        const boundary = answer.indexOf('\r\n\r\n');
        if (boundary < 0) return;
        const length = /^content-length: (\d+)$/im.exec(answer.slice(0, boundary))?.[1];
        if (
          length !== undefined &&
          Buffer.byteLength(answer.slice(boundary + 4)) >= Number(length)
        ) {
          complete.resolve();
        }
      });
      const closed = once(socket, 'close');
      try {
        await once(socket, 'connect');
        socket.write(
          `GET /v1/accounts/acct_000001/entitlements/portfolios.max HTTP/1.1\r\nhost: localhost:${String(port)}\r\n\r\n`,
        );
        await Promise.race([complete.promise, closed]);
        expect(socket.destroyed).toBe(false);
        expect(answer).toMatch(/^HTTP\/1\.1 200 /);
        expect(answer.toLowerCase()).toContain('connection: keep-alive');
        running.child.kill('SIGTERM');
        await closed;
        expect(await running.exited).toBe(0);
        expect(running.output()).toContain('"databaseOpen":false');
      } finally {
        socket.destroy();
      }
    } finally {
      running.child.kill('SIGKILL');
    }
  }, 30_000);

  it('takes the development UI port from the environment', async () => {
    const running = server({
      ENTITLEMENTS_DB_PATH: demo.file,
      ENTITLEMENTS_PORT: '0',
      ENTITLEMENTS_DEV_UI_PORT: '5173',
    });
    try {
      const base = await running.listening();
      const from = (origin: string) =>
        fetch(`${base}/v1/actors`, { headers: { origin } }).then((response) => response.status);
      expect(await from('http://127.0.0.1:5173')).toBe(200);
      expect(await from('http://127.0.0.1:5174')).toBe(403);
    } finally {
      running.child.kill('SIGKILL');
    }
  }, 30_000);

  it.each<[string, () => Record<string, string>, RegExp]>([
    [
      'a missing database',
      () => ({ ENTITLEMENTS_DB_PATH: `${demo.file}.missing`, ENTITLEMENTS_PORT: '0' }),
      /DatabaseNotReadyError/,
    ],
    [
      'a bad port',
      () => ({ ENTITLEMENTS_DB_PATH: demo.file, ENTITLEMENTS_PORT: '1e3' }),
      /ConfigurationError/,
    ],
  ])(
    'exits before listening with %s',
    async (_, env, message) => {
      const failing = server(env());
      expect(await failing.exited).toBe(1);
      expect(failing.output()).toMatch(message);
      expect(failing.output()).not.toContain('listening');
      expect(existsSync(`${demo.file}.missing`)).toBe(false);
    },
    30_000,
  );
});
