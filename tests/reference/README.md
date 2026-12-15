# Independent reference model (M1-T02, O26)

Written from the technical design, not from production code. Imports from
`@solovis/shared` are type-only; nothing under `apps/` is used.

- `model.ts`: `new ReferenceModel(manifest, actors)` (the configured simulated
  identities), `evaluate(accountId, capabilityKey)`
  and `apply(edit, historyId)`. History IDs may have gaps, so pass the ID the
  server committed (the acknowledged `policyRevision`); it is ignored when the
  model expects a no-op or a rejection. Compare the returned result with the
  response. To check reads by revision, replay the edits in revision order.
- `manifest.ts`: `parseSeedManifest(json)` and `readSeedManifest(path)`.

## Seed manifest, format version 1

One UTF-8 JSON object describing a freshly seeded database. Every entry has
revision 0 and there is no history, so neither appears.
`fixtures/hand.manifest.json` is a complete example. All properties are
required and no others are allowed.

| Property | Content |
| --- | --- |
| `format`, `formatVersion` | `"solovis-seed-manifest"`, `1` |
| `identity` | `{generatorVersion, seed, profile}`; `seed` is a non-negative safe integer |
| `capabilities` | `{key, type, enumOptions, description}`; `enumOptions` is `null` unless `type` is `enum`; `description` may be `null` |
| `plans` | `{id, name}` or `{id, name, description}`; names unique; a description is nonblank text |
| `accounts` | `[accountId, name, planId]` |
| `planGrants` | `[planId, capabilityKey, value]` |
| `overrides` | `[accountId, capabilityKey, "grant", value]` or `[accountId, capabilityKey, "revoke"]` |

Accounts, grants and overrides are tuples to keep 100,000 accounts compact.
Identifiers, text limits and values follow D2 and D13. Duplicates, unknown
references and values that do not fit the capability are rejected. Array order
has no meaning. The document holds no hash of itself; fingerprint the file if
one is needed.
