import { describe, expect, it } from 'vitest';
import { SUITES } from './fixtures.js';
import { ajvCheck, typeboxCheck } from './validators.js';

describe.each(SUITES)('$name', ({ schema, cases }) => {
  it.each(cases)('$label → valid: $valid', ({ value, valid }) => {
    expect({ ajv: ajvCheck(schema, value), typebox: typeboxCheck(schema, value) }).toEqual({
      ajv: valid,
      typebox: valid,
    });
  });
});

describe('fixture coverage', () => {
  it('every suite has accepted and rejected examples', () => {
    for (const suite of SUITES) {
      const valid = suite.cases.filter((c) => c.valid).length;
      const invalid = suite.cases.length - valid;
      expect({ suite: suite.name, hasValid: valid > 0, hasInvalid: invalid > 0 }).toEqual({
        suite: suite.name,
        hasValid: true,
        hasInvalid: true,
      });
    }
  });
});
