// Test-only validators. `strictAjv` mirrors the Ajv options O03 requires the API
// to configure; `fastifyDefaultAjv` mirrors @fastify/ajv-compiler defaults and
// is used only as a negative control.
import { Ajv, type Options } from 'ajv';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';

export const STRICT_AJV_OPTIONS: Options = {
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
  allErrors: false,
  strict: true,
};

export const FASTIFY_DEFAULT_AJV_OPTIONS: Options = {
  coerceTypes: 'array',
  useDefaults: true,
  removeAdditional: true,
  allErrors: false,
};

export const strictAjv = new Ajv(STRICT_AJV_OPTIONS);
export const fastifyDefaultAjv = new Ajv(FASTIFY_DEFAULT_AJV_OPTIONS);

const compiled = new WeakMap<TSchema, (data: unknown) => boolean>();

/** Validate with Ajv as the API will. These options never mutate the input. */
export function ajvCheck(schema: TSchema, value: unknown): boolean {
  let validate = compiled.get(schema);
  if (validate === undefined) {
    const fn = strictAjv.compile(schema);
    validate = (data: unknown) => fn(data);
    compiled.set(schema, validate);
  }
  return validate(value);
}

/** Validate with TypeBox, as a browser client may. */
export function typeboxCheck(schema: TSchema, value: unknown): boolean {
  return Value.Check(schema, value);
}
