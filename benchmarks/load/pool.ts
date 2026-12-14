/**
 * The load generator's connection pool (O25): persistent HTTP/1.1 connections,
 * kept alive and capped, shaped like `fetch` so that `send` can use either.
 * A redirect is returned as it is, never followed.
 */
import http from 'node:http';
import type { Socket } from 'node:net';

export function connectionPool(maxSockets: number) {
  const agent = new http.Agent({ keepAlive: true, maxSockets, maxFreeSockets: maxSockets });
  const seen = new WeakSet<Socket>();
  let opened = 0;

  const request = ((input: string, init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      const outgoing = http.request(
        input,
        {
          agent,
          method: init.method ?? 'GET',
          headers: (init.headers ?? {}) as Record<string, string>,
          ...(init.signal ? { signal: init.signal } : {}),
        },
        (answer) => {
          const chunks: Buffer[] = [];
          answer.on('data', (chunk: Buffer) => chunks.push(chunk));
          answer.on('error', reject);
          answer.on('end', () => {
            const headers = new Headers();
            for (const [name, value] of Object.entries(answer.headers)) {
              headers.set(name, Array.isArray(value) ? value.join(', ') : (value ?? ''));
            }
            resolve(
              new Response(Buffer.concat(chunks), { status: answer.statusCode ?? 0, headers }),
            );
          });
        },
      );
      outgoing.on('socket', (socket) => {
        if (!seen.has(socket)) {
          seen.add(socket);
          opened += 1;
        }
      });
      outgoing.on('error', reject);
      outgoing.end(typeof init.body === 'string' ? init.body : undefined);
    })) as typeof fetch;

  return {
    request,
    opened: () => opened,
    close: () => {
      agent.destroy();
    },
  };
}
