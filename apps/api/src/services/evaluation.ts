/**
 * One snapshot, the pure resolver, and that snapshot's revision (O12). Reads
 * only. Storage and data failures are thrown, never turned into a denial.
 */
import type { EvaluationResponse } from '@solovis/shared';
import { resolve } from '../domain/resolver.js';
import type { createEvaluationRepository } from '../persistence/evaluation.js';

export type Evaluation =
  | { readonly status: 'ok'; readonly body: EvaluationResponse }
  | { readonly status: 'capability_not_found' }
  | { readonly status: 'account_not_found' };

export interface EvaluationService {
  evaluate(accountId: string, capabilityKey: string): Evaluation;
}

export function createEvaluationService(
  repository: ReturnType<typeof createEvaluationRepository>,
): EvaluationService {
  return {
    evaluate(accountId, capabilityKey) {
      const found = repository.read(accountId, capabilityKey);
      if (found.status === 'unknown_capability') return { status: 'capability_not_found' };
      if (found.status === 'unknown_account') return { status: 'account_not_found' };
      const decision = resolve(found.input);
      return {
        status: 'ok',
        body: {
          accountId,
          capability: capabilityKey,
          policyRevision: found.policyRevision,
          ...decision,
        },
      };
    },
  };
}
