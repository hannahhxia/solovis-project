/** Read-only administration: catalog, details and account search (D14, O11). */
import type {
  AccountDetailResponse,
  AccountListQuery,
  AccountListResponse,
  ActorId,
} from '@solovis/shared';
import { resolve } from '../domain/resolver.js';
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
    /** With what the account gets now, decided by the same resolver as a check. */
    account(accountId: string): AccountDetailResponse | null {
      const found = catalog.account(accountId);
      if (found === null) return null;
      const { inputs, ...detail } = found;
      return {
        ...detail,
        current: inputs.map((input) => {
          const { allowed, value, explanation } = resolve(input);
          const capabilityKey = input.capability.key;
          return { capabilityKey, source: explanation.source, allowed, value };
        }),
      };
    },

    accounts({ search, limit, offset }: AccountListQuery): AccountListResponse {
      const { found, total } = catalog.accounts(search, limit, offset);
      const more = found.length > limit;
      return { items: found.slice(0, limit), nextOffset: more ? offset + limit : null, total };
    },
  };
}

export type ReadService = ReturnType<typeof createReadService>;
