/**
 * Directories holding the independent reference model and checker (M1-T02,
 * M2-T04, M5-T03/T04, O26). Single source for eslint.config.js and the
 * transitive check in tests/tooling/oracle-independence.test.ts.
 */
export const ORACLE_DIRS = ['tests/reference', 'benchmarks/checker'] as const;
