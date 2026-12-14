/** A faked API: each request waits until the test answers it. */
import { vi } from 'vitest';

export interface Sent {
  readonly url: string;
  readonly method: string;
  readonly redirect: RequestRedirect | undefined;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly aborted: () => boolean;
  readonly answer: (status: number, body: unknown) => void;
  readonly garble: (status: number) => void;
  readonly drop: () => void;
  /** Headers arrive; the body never does. */
  readonly stall: (status: number) => void;
}

export function fakeServer({ honourAbort = true } = {}) {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    return new Promise<Response>((settle, fail) => {
      const signal = init.signal ?? undefined;
      if (honourAbort) {
        signal?.addEventListener('abort', () => {
          fail(new DOMException('aborted', 'AbortError'));
        });
      }
      sent.push({
        url,
        method: init.method ?? 'GET',
        redirect: init.redirect,
        headers: (init.headers ?? {}) as Record<string, string>,
        body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
        aborted: () => signal?.aborted === true,
        answer: (status, body) => {
          settle(new Response(JSON.stringify(body), { status }));
        },
        garble: (status) => {
          settle(new Response('<html>proxy</html>', { status }));
        },
        drop: () => {
          fail(new TypeError('connection reset'));
        },
        stall: (status) => {
          const body = new ReadableStream({
            start: (controller) => {
              signal?.addEventListener('abort', () => {
                controller.error(new DOMException('aborted', 'AbortError'));
              });
            },
          });
          settle(new Response(body, { status }));
        },
      });
    });
  });
  return {
    sent,
    last: (): Sent => {
      const request = sent.at(-1);
      if (request === undefined) throw new Error('nothing was sent');
      return request;
    },
    edits: () => sent.filter((request) => request.method !== 'GET'),
  };
}

export const refusal = (code: string, details: object = {}) => ({
  error: { code, message: 'no', details },
});
