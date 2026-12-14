/**
 * Capability-specific value rules (D2). Pure: no SQL, HTTP, clock or logging.
 */
import type { BenefitValue, Capability } from '@solovis/shared';

/**
 * Whether `value` is a valid benefit for `capability`: exactly `true` for a
 * boolean, a safe integer from 0 for an integer, or an exact, case-sensitive
 * member of an enum's unordered options.
 */
export function isValidBenefit(capability: Capability, value: unknown): value is BenefitValue {
  switch (capability.type) {
    case 'boolean':
      return value === true;
    case 'integer':
      // `-0` is not a canonical stored or wire value.
      return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= 0 &&
        !Object.is(value, -0)
      );
    case 'enum':
      return typeof value === 'string' && capability.enumOptions.includes(value);
  }
}
