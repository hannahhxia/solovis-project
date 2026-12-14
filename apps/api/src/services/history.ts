/** One page of history, optionally for one plan or account (O11). */
import { MAX_SAFE_VALUE, type HistoryListQuery, type HistoryListResponse } from '@solovis/shared';
import type { createHistoryRepository } from '../persistence/history.js';

export type History =
  | { readonly status: 'ok'; readonly body: HistoryListResponse }
  | { readonly status: 'plan_not_found' | 'account_not_found' };

export function createHistoryService(repository: ReturnType<typeof createHistoryRepository>) {
  return {
    list({ subject, before, limit }: HistoryListQuery): History {
      // Subjects are fixed reference data, so checking first cannot race.
      if (subject !== null && !repository.subjectExists(subject)) {
        return { status: subject.kind === 'plan' ? 'plan_not_found' : 'account_not_found' };
      }
      const upper = before === null ? MAX_SAFE_VALUE : before - 1;
      const found = repository.entries(subject, upper, limit + 1);
      const items = found.slice(0, limit);
      const nextBefore = found.length > limit ? (items.at(-1)?.id ?? null) : null;
      return { status: 'ok', body: { items, nextBefore } };
    },
  };
}

export type HistoryService = ReturnType<typeof createHistoryService>;
