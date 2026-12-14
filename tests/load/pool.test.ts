// M5-T02: the load client against a server that misbehaves (O23, O25).
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { CLIENT_IDLE_MS, connectionPool } from '../../benchmarks/load/pool.ts';
import { KEEP_ALIVE_TIMEOUT_MS } from '../../apps/api/src/app.ts';

const open: (() => void)[] = [];
afterEach(() => {
  for (const close of open.splice(0)) close();
});

async function against(answer: http.RequestListener) {
  const server = http.createServer(answer);
  server.keepAliveTimeout = 60_000;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const pool = connectionPool(1);
  open.push(() => {
    pool.close();
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
  return { server, pool, url };
}

describe('the load client', () => {
  it('fails a status that no response can hold, without crashing', async () => {
    const { pool, url } = await against((_request, response) => response.writeHead(204).end('x'));
    await expect(pool.request(url)).rejects.toThrow();
  });

  it('reuses a connection, and returns a redirect without following it', async () => {
    let asked = 0;
    const { pool, url } = await against((_request, response) => {
      asked += 1;
      response.writeHead(302, { location: '/elsewhere' }).end();
    });
    expect((await pool.request(url)).status).toBe(302);
    expect((await pool.request(url)).status).toBe(302);
    expect([asked, pool.opened()]).toEqual([2, 1]);
  });

  it('closes an idle connection before the server would', async () => {
    expect(CLIENT_IDLE_MS).toBeLessThan(KEEP_ALIVE_TIMEOUT_MS);
    const { server, pool, url } = await against((_request, response) => response.end('ok'));
    await (await pool.request(url)).text();
    await sleep(CLIENT_IDLE_MS + 500);
    const connections = await new Promise<number>((resolve) => {
      server.getConnections((_error, count) => {
        resolve(count);
      });
    });
    expect(connections).toBe(0);
  }, 20_000);
});
