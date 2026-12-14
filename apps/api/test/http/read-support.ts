/** A demo database behind the whole application, with strict reply checks. */
import { expect } from 'vitest';
import { demoDatabase } from '../../../../tests/support/policy-db.js';
import { createApp } from '../../src/app.js';
import { createEvaluationRepository } from '../../src/persistence/evaluation.js';
import { createHistoryRepository } from '../../src/persistence/history.js';
import { createReadRepository } from '../../src/persistence/reads.js';
import { createEvaluationService } from '../../src/services/evaluation.js';
import { createHistoryService } from '../../src/services/history.js';
import { createManagementService } from '../../src/services/management.js';
import { createReadService } from '../../src/services/reads.js';

export const ACTORS = ['demo-admin-1', 'demo-admin-2'];

export function readHarness() {
  const demo = demoDatabase();
  const app = createApp({
    evaluation: createEvaluationService(createEvaluationRepository(demo.db)),
    management: createManagementService({
      db: demo.db,
      actors: ACTORS,
      clock: () => new Date('2026-12-14T01:02:03.456Z'),
    }),
    reads: createReadService({
      catalog: createReadRepository(demo.db),
      actors: ACTORS,
    }),
    history: createHistoryService(createHistoryRepository(demo.db, ACTORS)),
  });

  return {
    ...demo,
    app,
    async get(url: string) {
      const response = await app.inject(url);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
      return {
        status: response.statusCode,
        text: response.body,
        body: response.json<unknown>(),
      };
    },
    async shutdown(): Promise<void> {
      await app.close();
      demo.close();
    },
  };
}
