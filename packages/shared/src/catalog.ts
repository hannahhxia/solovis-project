/**
 * Static reference data on the wire: capabilities, plans and accounts (D13, D14).
 */
import { Type, type Static } from 'typebox';
import {
  AccountId,
  CapabilityKey,
  Description,
  EnumOptions,
  Name,
  PlanId,
  strictObject,
} from './primitives.js';

export const CAPABILITY_TYPES = ['boolean', 'integer', 'enum'] as const;
export const CapabilityType = Type.Union([
  Type.Literal('boolean'),
  Type.Literal('integer'),
  Type.Literal('enum'),
]);
export type CapabilityType = Static<typeof CapabilityType>;

export const NullableDescription = Type.Union([Description, Type.Null()]);

/** Boolean capability. `enumOptions` is always `null`. */
export const BooleanCapability = strictObject({
  key: CapabilityKey,
  type: Type.Literal('boolean'),
  enumOptions: Type.Null(),
  description: NullableDescription,
});
export type BooleanCapability = Static<typeof BooleanCapability>;

/** Integer capability. `enumOptions` is always `null`. */
export const IntegerCapability = strictObject({
  key: CapabilityKey,
  type: Type.Literal('integer'),
  enumOptions: Type.Null(),
  description: NullableDescription,
});
export type IntegerCapability = Static<typeof IntegerCapability>;

/** Enum capability. `enumOptions` is a nonempty list of distinct options; the order has no meaning. */
export const EnumCapability = strictObject({
  key: CapabilityKey,
  type: Type.Literal('enum'),
  enumOptions: EnumOptions,
  description: NullableDescription,
});
export type EnumCapability = Static<typeof EnumCapability>;

/** Capability definition (D14 `Capability`), discriminated by `type`. */
export const Capability = Type.Union([BooleanCapability, IntegerCapability, EnumCapability]);
export type Capability = Static<typeof Capability>;

/** D14 `PlanSummary`. The description is read-only text, not policy. */
export const PlanSummary = strictObject({
  id: PlanId,
  name: Name,
  description: NullableDescription,
});
export type PlanSummary = Static<typeof PlanSummary>;

/** D14 `AccountSummary`. Account names need not be unique (D13). */
export const AccountSummary = strictObject({ id: AccountId, name: Name, planId: PlanId });
export type AccountSummary = Static<typeof AccountSummary>;
