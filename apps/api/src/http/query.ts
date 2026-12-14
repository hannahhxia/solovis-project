/** Query strings are taken literally on administration reads (O11). */
import type { FastifyInstance } from 'fastify';
import { sendError } from './errors.js';

/** The query parser keeps a broken escape as literal text. */
function isDecodable(url: string): boolean {
  // The query parser also starts a query at `#`.
  const start = url.search(/[?#]/);
  if (start === -1) return true;
  try {
    decodeURIComponent(url.slice(start + 1));
    return true;
  } catch {
    return false;
  }
}

/** Refuses badly encoded queries on the routes of the plugin that calls this. */
export function refuseBadEncoding(app: Pick<FastifyInstance, 'addHook'>): void {
  app.addHook('preValidation', (request, reply, next) => {
    if (isDecodable(request.url)) {
      next();
      return;
    }
    const issues = [{ path: '/query', message: 'is not validly percent-encoded' }];
    void sendError(reply, 'validation_failed', { issues });
  });
}
