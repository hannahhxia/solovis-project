/** Ready means the authoritative database answers now (O21). Nothing is cached. */
import type { createHealthRepository } from '../persistence/health.js';

export type Readiness =
  { readonly ready: true } | { readonly ready: false; readonly error: unknown };

export function createHealthService(repository: ReturnType<typeof createHealthRepository>) {
  return {
    check(): Readiness {
      try {
        if (repository.seeded()) return { ready: true };
        return { ready: false, error: new Error('the seed is missing') };
      } catch (error) {
        return { ready: false, error };
      }
    },
  };
}

export type HealthService = ReturnType<typeof createHealthService>;
