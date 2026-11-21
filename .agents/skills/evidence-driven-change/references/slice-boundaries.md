# Safe vertical-slice contract

Read this reference when reducing a final product requirement to an earlier deliverable.

## One-page contract

| Field | What to specify |
|---|---|
| Source | Stable requirement IDs, authority file, and revision |
| Supported now | Exact actors, scenario, entrypoints, side effects, success state |
| Deferred | Explicitly unsupported actors, scenarios, integrations, automation |
| Invariants | Facts that must remain true for *all* persisted records, even in the small slice |
| Unsupported behavior | Safe rejection, hidden/disabled entrypoint, or manual process; no fake success |
| Future compatibility | Stable identity, money units, ownership, state version, necessary migration hook |
| Evidence | Positive, negative, concurrency, authorization, data-compatibility tests |
| Uncertainty | Missing live external ability or business sign-off; production flag remains off |

## Decide what to build now

Classify a candidate change into one of these buckets:

1. **Required now**: needed to keep current persisted facts true, secure, and recoverable. Implement in this slice.
2. **Stable boundary now**: semantic field, unique constraint, or existing Port that will let later functionality connect without reinterpreting past business facts. Keep it minimal.
3. **Deferred**: full policy engines, integrations, rules, UI, strategies, and orchestration for scenarios this slice does not execute. Avoid speculative code.

A slice is **invalid** if it makes later stages reinterpret a person's order as an organization's order, invents paid state from a request, assigns a single-seller order to multiple actual sellers, duplicates inventory authority, discards unprocessed cart groups, loses a money/stock audit trail, or claims an external call succeeded after timeout.

## Example: B2B buyer organization checkout

- **Supported now**: authorized buyer organization, one actual seller, one transaction group, correct server-calculated price and existing local reservation path.
- **Deferred**: multi-seller submission/recovery and production employee payment approval.
- **Invariant**: `BuyerRef` points to the organization rather than the acting employee; `actorId`, buyer, seller and future payment actor are not interchangeable; authorization is checked on actual resources and current state.
- **Unsupported behavior**: multi-seller checkout returns an explicit not-supported/invalid-group response without creating hidden orders or dropping line items. Real payment remains off until channel readiness.
- **Verification**: buyer org A vs B, revoked member, idempotent replay, old personal-order compatibility, one seller only, actual MySQL when changing persistence.

## Example: pricing and inventory

- A narrow PUBLIC-price slice may omit VERIFIED/INQUIRY workflows but must not leak restricted price in DTO/search/cache.
- Integer-only product demos must not write ambiguous values where a documented SKU supports 0-3 decimal quantity and up to 6 decimal price; use explicit decimal semantics and verified rounding rules in the real payment path.
- LOCAL stock may be supported before supplier/WMS integration; never label external/UNKNOWN stock as confidently reserved. Require seller confirmation before payment if an external source has no reliable hold.

## Review questions

- If this slice were deployed now, could it create an incorrect *permanent* business fact?
- If a deferred feature were enabled later, would old records have to be falsified or silently reowned?
- Does an unsupported request fail visibly without half-writing data?
- Which independent database, API, or end-to-end test proves the answers?
