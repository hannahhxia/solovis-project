/**
 * Rejections Node makes before there is a request to route. They still use the
 * envelope and `no-store` (D14). Nothing was attempted on these.
 */
import { CACHE_CONTROL_NO_STORE, type ErrorCode } from '@solovis/shared';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { errorBody } from './errors.js';

function envelope(code: ErrorCode): string {
  const details =
    code === 'validation_failed'
      ? { issues: [{ path: '/headers', message: 'could not be read' }] }
      : {};
  return JSON.stringify(errorBody(code, details));
}

export function rejectConnection(error: NodeJS.ErrnoException, socket: Socket): void {
  if (error.code === 'ECONNRESET' || !socket.writable) {
    socket.destroy();
    return;
  }
  const [status, code]: [string, ErrorCode] =
    error.code === 'ERR_HTTP_REQUEST_TIMEOUT'
      ? ['408 Request Timeout', 'request_timeout']
      : error.code === 'HPE_HEADER_OVERFLOW'
        ? ['431 Request Header Fields Too Large', 'payload_too_large']
        : ['400 Bad Request', 'validation_failed'];
  const body = envelope(code);
  socket.end(
    `HTTP/1.1 ${status}\r\n` +
      'content-type: application/json; charset=utf-8\r\n' +
      `cache-control: ${CACHE_CONTROL_NO_STORE}\r\n` +
      `content-length: ${String(Buffer.byteLength(body))}\r\n` +
      `connection: close\r\n\r\n${body}`,
  );
}

/** Any `Expect` other than `100-continue`. */
export function rejectExpectation(_request: IncomingMessage, response: ServerResponse): void {
  response.writeHead(417, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': CACHE_CONTROL_NO_STORE,
    connection: 'close',
  });
  response.end(envelope('validation_failed'));
}
