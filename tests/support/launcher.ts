/**
 * Starts the real server on a new, disposable database, as a separate process,
 * and waits until it reports ready.
 * Used by the trace checker's live run, the load harness and process tests.
 * By default it runs the built output (`npm run build` first).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const START_TIMEOUT_MS = 30_000;

export interface LaunchOptions {
  readonly profile?: 'demo' | 'acceptance';
  /** Run TypeScript sources instead of the build. */
  readonly fromSource?: boolean;
  readonly env?: Readonly<Record<string, string>>;
}

export interface RunningServer {
  readonly baseUrl: string;
  readonly pid: number;
  /** The server's database. Open it read-only, and only once it has stopped. */
  readonly databasePath: string;
  /** The seed manifest written at initialization. */
  readonly manifestPath: string;
  readonly manifestSha256: string;
  /** Stdout and stderr so far. */
  output(): string;
  /** SIGTERM, then wait; resolves with the exit code. The files remain. */
  stop(): Promise<number | null>;
  /** Stops if needed and deletes the database and manifest. */
  dispose(): Promise<void>;
}

function run(entry: string, args: string[], fromSource: boolean, env: NodeJS.ProcessEnv) {
  const file = fromSource
    ? path.join(root, 'apps', 'api', 'src', `${entry}.ts`)
    : path.join(root, 'apps', 'api', 'dist', `${entry}.js`);
  const hooks = fromSource
    ? ['--conditions=source', '--import', path.join(root, 'tests', 'support', 'ts-resolve.mjs')]
    : [];
  const child = spawn(process.execPath, [...hooks, file, ...args], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
  }
  const exited = new Promise<number | null>((settle) => child.on('close', settle));
  return { child, exited, output: () => output };
}

export async function launch(options: LaunchOptions = {}): Promise<RunningServer> {
  const { profile = 'demo', fromSource = false } = options;
  const directory = mkdtempSync(path.join(tmpdir(), 'entitlements-run-'));
  const remove = () => {
    rmSync(directory, { recursive: true, force: true });
  };
  const databasePath = path.join(directory, 'db.sqlite3');
  const manifestPath = path.join(directory, 'manifest.json');
  const env = { ...process.env, ...options.env };

  const init = run(
    'cli/db-init',
    ['--profile', profile, '--database', databasePath, '--manifest', manifestPath],
    fromSource,
    env,
  );
  const initCode = await init.exited;
  const manifestSha256 = /seed sha256 ([0-9a-f]{64})/.exec(init.output())?.[1];
  if (initCode !== 0 || manifestSha256 === undefined) {
    remove();
    throw new Error(`db:init failed: ${init.output()}`);
  }

  const server = await serve(databasePath, env, fromSource, remove);
  return {
    ...server,
    databasePath,
    manifestPath,
    manifestSha256,
    dispose: async () => {
      await server.stop();
      remove();
    },
  };
}

/**
 * A second server process on the database of a running one, with its own
 * connection and port. Disposing it stops it and leaves the files to the first.
 */
export async function launchBeside(
  first: RunningServer,
  options: Pick<LaunchOptions, 'fromSource' | 'env'> = {},
): Promise<RunningServer> {
  const { databasePath, manifestPath, manifestSha256 } = first;
  const env = { ...process.env, ...options.env };
  const server = await serve(databasePath, env, options.fromSource ?? false, () => {});
  return {
    ...server,
    databasePath,
    manifestPath,
    manifestSha256,
    dispose: async () => {
      await server.stop();
    },
  };
}

/** Starts one server process and waits until it is ready. */
async function serve(
  databasePath: string,
  env: NodeJS.ProcessEnv,
  fromSource: boolean,
  onFailure: () => void,
) {
  const server = run('main', [], fromSource, {
    ...env,
    ENTITLEMENTS_DB_PATH: databasePath,
    ENTITLEMENTS_PORT: '0',
  });
  const stop = async () => {
    if (server.child.exitCode === null && server.child.signalCode === null) {
      server.child.kill('SIGTERM');
    }
    return server.exited;
  };

  const deadline = performance.now() + START_TIMEOUT_MS;
  for (;;) {
    const baseUrl = /http:\/\/127\.0\.0\.1:\d+/.exec(server.output())?.[0];
    const ready =
      baseUrl !== undefined &&
      (await fetch(`${baseUrl}/health/ready`).then(
        (response) => response.ok,
        () => false,
      ));
    if (ready && baseUrl !== undefined && server.child.pid !== undefined) {
      return { baseUrl, pid: server.child.pid, output: server.output, stop };
    }
    if (server.child.exitCode !== null || performance.now() > deadline) {
      server.child.kill('SIGKILL');
      await server.exited;
      onFailure();
      throw new Error(`server did not start: ${server.output()}`);
    }
    await new Promise((settle) => setTimeout(settle, 20));
  }
}
