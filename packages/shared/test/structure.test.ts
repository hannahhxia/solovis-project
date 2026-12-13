// Structural meta-tests over every exported schema, plus negative controls
// showing why the API must not use Fastify's default Ajv options (O03).
import type { TSchema } from 'typebox';
import { describe, expect, it } from 'vitest';
import * as shared from '../src/index.js';
import { fastifyDefaultAjv, strictAjv } from './validators.js';

/** TypeBox 1.x marks every schema it builds with a non-enumerable `~kind`. */
function isTypeBoxSchema(value: unknown): value is TSchema {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, '~kind');
}

const exportedSchemas: Array<[string, TSchema]> = Object.entries(
  shared as Record<string, unknown>,
).filter((entry): entry is [string, TSchema] => isTypeBoxSchema(entry[1]));

/** Visit every subschema reachable through the keywords this contract uses. */
function visit(
  schema: unknown,
  path: string,
  onNode: (node: Record<string, unknown>, path: string) => void,
) {
  if (typeof schema !== 'object' || schema === null) return;
  const node = schema as Record<string, unknown>;
  onNode(node, path);
  const properties = node['properties'];
  if (typeof properties === 'object' && properties !== null) {
    for (const [key, child] of Object.entries(properties))
      visit(child, `${path}/properties/${key}`, onNode);
  }
  for (const keyword of ['anyOf', 'oneOf', 'allOf'] as const) {
    const branches = node[keyword];
    if (Array.isArray(branches))
      branches.forEach((b, i) => {
        visit(b, `${path}/${keyword}/${String(i)}`, onNode);
      });
  }
  if (node['items'] !== undefined) visit(node['items'], `${path}/items`, onNode);
}

const KNOWN_KEYWORDS = new Set([
  'type',
  'const',
  'properties',
  'required',
  'additionalProperties',
  'anyOf',
  'items',
  'minItems',
  'uniqueItems',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
]);

describe('exported schemas', () => {
  it('include the D14 contract surface', () => {
    const names = exportedSchemas.map(([name]) => name);
    expect(names).toEqual(
      expect.arrayContaining([
        'EvaluationResponse',
        'Capability',
        'CapabilityListResponse',
        'PlanListResponse',
        'PlanDetailResponse',
        'AccountListResponse',
        'AccountDetailResponse',
        'HistoryListResponse',
        'ActorListResponse',
        'PlanGrantPutRequest',
        'OverridePutRequest',
        'RemoveRequest',
        'PlanGrantMutationResponse',
        'OverrideMutationResponse',
        'RemoveMutationResponse',
        'ErrorResponse',
        'EvaluationParams',
        'PlanGrantParams',
        'OverrideParams',
        'AccountListQueryString',
        'HistoryListQueryString',
      ]),
    );
  });

  it.each(exportedSchemas)(
    '%s: every object, including union branches, rejects unknown properties',
    (_, schema) => {
      const loose: string[] = [];
      visit(schema, '#', (node, path) => {
        if (node['type'] === 'object' && node['additionalProperties'] !== false) loose.push(path);
      });
      expect(loose).toEqual([]);
    },
  );

  it.each(exportedSchemas)(
    '%s: uses only plain JSON Schema keywords (no defaults, formats or refs)',
    (_, schema) => {
      const unexpected: string[] = [];
      visit(schema, '#', (node, path) => {
        for (const key of Object.keys(node))
          if (!KNOWN_KEYWORDS.has(key)) unexpected.push(`${path}/${key}`);
      });
      expect(unexpected).toEqual([]);
    },
  );

  it.each(exportedSchemas)('%s: compiles under Ajv strict mode', (_, schema) => {
    expect(() => strictAjv.compile(schema)).not.toThrow();
  });

  it.each(exportedSchemas)('%s: is plain JSON (serializable without loss)', (_, schema) => {
    const roundTripped: unknown = JSON.parse(JSON.stringify(schema));
    expect(roundTripped).toEqual({ ...schema });
  });
});

describe('literal lists match their schemas', () => {
  const lists: Array<[string, readonly string[], TSchema]> = [
    ['CAPABILITY_TYPES', shared.CAPABILITY_TYPES, shared.CapabilityType],
    ['OVERRIDE_EFFECTS', shared.OVERRIDE_EFFECTS, shared.OverrideEffect],
    ['SUBJECT_KINDS', shared.SUBJECT_KINDS, shared.SubjectKind],
    ['HISTORY_OPERATIONS', shared.HISTORY_OPERATIONS, shared.HistoryOperation],
    ['EVALUATION_SOURCES', shared.EVALUATION_SOURCES, shared.EvaluationSource],
    ['MUTATION_OUTCOMES', shared.MUTATION_OUTCOMES, shared.MutationOutcome],
  ];

  it.each(lists)('%s lists exactly the union members', (_, list, schema) => {
    const branches = (schema as { anyOf: Array<{ const: string }> }).anyOf.map((b) => b.const);
    expect([...list].sort()).toEqual([...branches].sort());
  });

  it('every error code has a status and appears in the envelope schema', () => {
    const codes = [...shared.APPLICATION_ERROR_CODES, ...shared.PROTOCOL_ERROR_CODES];
    expect(Object.keys(shared.ERROR_STATUS).sort()).toEqual([...codes].sort());
    const minimalDetails: Partial<Record<string, object>> = {
      validation_failed: { issues: [{ path: '', message: 'x' }] },
      already_exists: {
        currentEntry: { capabilityKey: 'a', value: 1, revision: 1 },
        outcome: 'not_committed',
      },
      revision_conflict: { currentEntry: null, outcome: 'not_committed' },
    };
    for (const code of codes) {
      const body = { error: { code, message: 'x', details: minimalDetails[code] ?? {} } };
      const accepted = strictAjv.validate(shared.ErrorResponse, body);
      expect({ code, accepted }).toEqual({ code, accepted: true });
    }
  });
});

describe('negative controls: Fastify default Ajv options are unsafe for these bodies', () => {
  // These document why M2 must configure Ajv with coerceTypes/useDefaults/removeAdditional false.
  it('coerces a numeric string token that strict validation rejects', () => {
    const body: Record<string, unknown> = { expectedRevision: '3' };
    expect(strictAjv.validate(shared.RemoveRequest, { ...body })).toBe(false);
    expect(fastifyDefaultAjv.validate(shared.RemoveRequest, body)).toBe(true);
    expect(body['expectedRevision']).toBe(3);
  });

  it('silently strips an unknown property that strict validation rejects', () => {
    const body: Record<string, unknown> = { expectedRevision: 3, unexpected: true };
    expect(strictAjv.validate(shared.RemoveRequest, { ...body })).toBe(false);
    expect(fastifyDefaultAjv.validate(shared.RemoveRequest, body)).toBe(true);
    expect('unexpected' in body).toBe(false);
  });
});
