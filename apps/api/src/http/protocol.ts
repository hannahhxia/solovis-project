/**
 * Rejections Node makes before there is a request to route. They use the
 * envelope and `no-store` (D14) when the answer cannot be mistaken for another
 * request's: a client must never read a rejection as the fate of an earlier
 * edit that was in fact carried out. Otherwise the connection just closes, and
 * the outcome is unknown. Either way nothing more is read from it.
 */
import { CACHE_CONTROL_NO_STORE, type ErrorCode } from '@solovis/shared';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { errorBody, isEdit } from './errors.js';
import { SECURITY_HEADERS } from './security.js';

/**
 * `unacted` is the method of a rejected request that is known not to have run.
 * Without one, an edit's outcome is left unsaid: the client treats it as unknown.
 */
function envelope(code: ErrorCode, unacted?: string): string {
  const details =
    code === 'validation_failed'
      ? { issues: [{ path: '/headers', message: 'could not be read' }] }
      : {};
  const outcome = isEdit(unacted) ? ({ outcome: 'not_committed' } as const) : {};
  return JSON.stringify(errorBody(code, { ...details, ...outcome }));
}

/** What may be logged about a rejected request: never its bytes. */
export interface Rejection {
  readonly category: string;
  /** Absent when the connection was closed without an answer. */
  readonly status?: number;
}

interface Connection {
  latest: { readonly request: IncomingMessage; readonly response: ServerResponse };
  unanswered: number;
}

/** Whether the next response on the wire would belong to the failed bytes. */
function canAnswer(connection: Connection | undefined): boolean {
  if (connection === undefined) return true;
  const { latest, unanswered } = connection;
  // A complete request means the failure is in whatever followed it.
  if (latest.request.complete) return unanswered === 0;
  // Otherwise it is in this request's body, which nothing has acted on.
  return unanswered === 1 && !latest.response.headersSent;
}

export function createConnectionGuard(rejected: (rejection: Rejection) => void) {
  const connections = new WeakMap<Socket, Connection>();
  const terminal = new WeakSet<Socket>();
  const blocked = new WeakSet<IncomingMessage>();

  return {
    /** Call for every request the server accepts. */
    observe(request: IncomingMessage, response: ServerResponse): void {
      if (terminal.has(request.socket)) {
        blocked.add(request);
        return;
      }
      const latest = { request, response };
      const connection = connections.get(request.socket) ?? { latest, unanswered: 0 };
      connection.latest = latest;
      connection.unanswered += 1;
      connections.set(request.socket, connection);
      response.once('close', () => {
        connection.unanswered -= 1;
      });
    },

    isBlocked(request: IncomingMessage): boolean {
      return blocked.has(request);
    },

    rejectExpectation(this: void, request: IncomingMessage, response: ServerResponse): void {
      if (terminal.has(request.socket)) return;
      terminal.add(request.socket);
      // Let Node enqueue the 417 behind any earlier response on this socket.
      response.writeHead(417, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': CACHE_CONTROL_NO_STORE,
        ...SECURITY_HEADERS,
        connection: 'close',
      });
      response.end(envelope('validation_failed', request.method));
      rejected({ category: 'unsupported_expectation', status: 417 });
    },

    reject(error: NodeJS.ErrnoException, socket: Socket): void {
      const connection = connections.get(socket);
      // A client going away is not a rejection.
      const failed = !terminal.has(socket) && error.code !== 'ECONNRESET';
      const category = error.code ?? 'unknown';
      let answered: number | undefined;
      if (failed && socket.writable && canAnswer(connection)) {
        // An incomplete body never reached a handler. A failure after a complete
        // request is in bytes whose method is not known.
        const latest = connection?.latest.request;
        const unacted = latest?.complete === false ? latest.method : undefined;
        const [status, code]: [string, ErrorCode] =
          error.code === 'ERR_HTTP_REQUEST_TIMEOUT'
            ? ['408 Request Timeout', 'request_timeout']
            : error.code === 'HPE_HEADER_OVERFLOW'
              ? ['431 Request Header Fields Too Large', 'payload_too_large']
              : ['400 Bad Request', 'validation_failed'];
        const body = envelope(code, unacted);
        answered = Number.parseInt(status, 10);
        socket.write(
          `HTTP/1.1 ${status}\r\n` +
            'content-type: application/json; charset=utf-8\r\n' +
            `cache-control: ${CACHE_CONTROL_NO_STORE}\r\n` +
            Object.entries(SECURITY_HEADERS)
              .map(([name, value]) => `${name}: ${value}\r\n`)
              .join('') +
            `content-length: ${String(Buffer.byteLength(body))}\r\n` +
            `connection: close\r\n\r\n${body}`,
        );
      }
      if (failed) rejected({ category, ...(answered === undefined ? {} : { status: answered }) });
      // Not `end()`: that keeps reading, so a rejected request could still run,
      // and a client that never closed would hold up shutdown.
      terminal.add(socket);
      socket.destroy();
    },
  };
}
