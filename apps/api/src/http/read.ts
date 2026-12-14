/**
 * Administration GETs (D14, O11). Query strings are taken literally: unknown,
 * repeated or badly encoded parameters are refused, not normalized.
 */
import {
  AccountDetailResponse,
  AccountListQueryString,
  AccountListResponse,
  AccountParams,
  ActorListResponse,
  CapabilityListResponse,
  PlanDetailResponse,
  PlanListResponse,
  PlanParams,
  ROUTES,
  ReadErrorResponse,
  parseAccountListQuery,
  strictObject,
} from '@solovis/shared';
import type { FastifyPluginCallbackTypebox } from '@fastify/type-provider-typebox';
import type { ReadService } from '../services/reads.js';
import { sendError } from './errors.js';
import { refuseBadEncoding } from './query.js';

const errors = {
  400: ReadErrorResponse,
  404: ReadErrorResponse,
  500: ReadErrorResponse,
  503: ReadErrorResponse,
};
const none = strictObject({});

export const readRoutes: FastifyPluginCallbackTypebox<{ service: ReadService }> = (
  app,
  { service },
  done,
) => {
  refuseBadEncoding(app);
  app.get(
    ROUTES.actors,
    { schema: { querystring: none, response: { 200: ActorListResponse, ...errors } } },
    () => ({ items: service.actors() }),
  );
  app.get(
    ROUTES.capabilities,
    { schema: { querystring: none, response: { 200: CapabilityListResponse, ...errors } } },
    () => ({ items: service.capabilities() }),
  );
  app.get(
    ROUTES.plans,
    { schema: { querystring: none, response: { 200: PlanListResponse, ...errors } } },
    () => ({ items: service.plans() }),
  );
  app.get(
    ROUTES.plan,
    {
      schema: {
        params: PlanParams,
        querystring: none,
        response: { 200: PlanDetailResponse, ...errors },
      },
    },
    (request, reply) => {
      const plan = service.plan(request.params.planId);
      if (plan !== null) return plan;
      sendError(reply, 'plan_not_found');
      return undefined;
    },
  );
  app.get(
    ROUTES.accounts,
    {
      schema: {
        querystring: AccountListQueryString,
        response: { 200: AccountListResponse, ...errors },
      },
    },
    (request, reply) => {
      const query = parseAccountListQuery(request.query);
      if (query.ok) return service.accounts(query.value);
      sendError(reply, 'validation_failed', { issues: query.issues });
      return undefined;
    },
  );
  app.get(
    ROUTES.account,
    {
      schema: {
        params: AccountParams,
        querystring: none,
        response: { 200: AccountDetailResponse, ...errors },
      },
    },
    (request, reply) => {
      const account = service.account(request.params.accountId);
      if (account !== null) return account;
      sendError(reply, 'account_not_found');
      return undefined;
    },
  );
  done();
};
