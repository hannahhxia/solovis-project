/**
 * The built UI, served from the API's own origin (O04, D17). One route: files
 * under `assets/`, and `index.html` for every other address, so that direct
 * links and reloads work.
 */
import fastifyStatic from '@fastify/static';
import type { FastifyPluginCallback } from 'fastify';
import { sendError } from './errors.js';

export const PAGE_ROUTE = '/*';

/** Whether a path, without its leading slash, belongs to the API and so is never a page. */
export const isApiPath = (path: string): boolean =>
  // Leading slashes and dot segments are how a client spells the same address badly.
  /^(?:\.{0,2}\/)*(v1|health)(\/|$)/.test(path);

export const pageRoutes: FastifyPluginCallback<{ root: string }> = (app, { root }, done) => {
  // Only for `sendFile`. `no-store` stays on: its own caching headers are off.
  app.register(fastifyStatic, { root, serve: false, cacheControl: false });
  app.get<{ Params: { '*': string } }>(PAGE_ROUTE, (request, reply) => {
    const path = request.params['*'];
    if (isApiPath(path)) return sendError(reply, 'route_not_found');
    return reply.sendFile(path.startsWith('assets/') ? path : 'index.html');
  });
  done();
};
