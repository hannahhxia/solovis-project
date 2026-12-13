/**
 * M0-T02 probe: smoke test that the pinned server stack installs, imports and
 * runs together on the tested platform. Starts a Fastify server with a TypeBox
 * route schema on loopback, makes real HTTP requests, and opens an in-memory
 * better-sqlite3 database. It proves imports and basic interoperation only; it
 * is not application behavior and not performance evidence.
 *
 * Run: node scripts/probes/stack-smoke.ts   (exit 0 = all checks passed)
 */
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import Database from 'better-sqlite3';
import Fastify from 'fastify';
import { Type } from 'typebox';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  ${detail}`);
  if (!ok) failures += 1;
}

const db = new Database(':memory:');
const sqliteVersion = (db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v;
db.close();
check('better-sqlite3 loads native binding', sqliteVersion.length > 0, `sqlite ${sqliteVersion}`);

const app = Fastify({ logger: false }).withTypeProvider<TypeBoxTypeProvider>();
app.get(
  '/smoke/:n',
  {
    schema: {
      params: Type.Object(
        { n: Type.String({ pattern: '^[0-9]+$' }) },
        { additionalProperties: false },
      ),
      response: {
        200: Type.Object(
          { n: Type.String(), sqlite: Type.String() },
          { additionalProperties: false },
        ),
      },
    },
  },
  (request) => ({ n: request.params.n, sqlite: sqliteVersion }),
);

await app.listen({ host: '127.0.0.1', port: 0 });
const address = app.server.address();
const port = typeof address === 'object' && address !== null ? address.port : 0;
try {
  const ok = await fetch(`http://127.0.0.1:${String(port)}/smoke/42`);
  const body: unknown = await ok.json();
  check(
    'fastify + typebox route over real HTTP',
    ok.status === 200 &&
      JSON.stringify(body) === JSON.stringify({ n: '42', sqlite: sqliteVersion }),
    `status=${String(ok.status)} body=${JSON.stringify(body)}`,
  );
  const bad = await fetch(`http://127.0.0.1:${String(port)}/smoke/abc`);
  check(
    'schema validation rejects invalid param',
    bad.status === 400,
    `status=${String(bad.status)}`,
  );
} finally {
  await app.close();
}

console.log(
  `node ${process.version} ${process.platform}/${process.arch}  fastify ${app.version}  sqlite ${sqliteVersion}`,
);
console.log(
  failures === 0 ? 'RESULT: stack smoke passed' : `RESULT: ${String(failures)} failure(s)`,
);
process.exitCode = failures === 0 ? 0 : 1;
