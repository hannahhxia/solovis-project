/** Read-only administration: catalog, details and account search (D14, O11). */
import type { AccountListQuery, AccountListResponse, ActorId } from '@solovis/shared';
import type { createReadRepository } from '../persistence/reads.js';

export function createReadService(options: {
  readonly catalog: ReturnType<typeof createReadRepository>;
  readonly actors: readonly ActorId[];
}) {
  const { catalog, actors } = options;
  return {
    actors: (): ActorId[] => [...actors],
    capabilities: () => catalog.capabilities(),
    plans: () => catalog.plans(),
    plan: (planId: string) => catalog.plan(planId),
    account: (accountId: string) => catalog.account(accountId),

    accounts({ search, limit, offset }: AccountListQuery): AccountListResponse {
      const found = catalog.accounts(search, limit, offset);
      const more = found.length > limit;
      return { items: found.slice(0, limit), nextOffset: more ? offset + limit : null };
    },
  };
}

export type ReadService = ReturnType<typeof createReadService>;
