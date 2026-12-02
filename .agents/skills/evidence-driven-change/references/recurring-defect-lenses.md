# Recurring defect lenses

Use this reference for **high-risk** changes: identity, authorization, money, inventory, fulfillment, migration/restore, external channels, concurrency, and scale-sensitive reads. It is a falsification checklist, not a six-report ritual. For each lens, ask the counterexample question and require evidence that could fail.

A green happy-path suite is not evidence. The minimum evidence is a check that would fail if the implementation encoded the wrong business fact.

## 1. Authority and replay

**Ask:** Can a replayed idempotency key return data or perform an effect after the caller lost permission, membership, ownership or status? Can a client-supplied `merchantId`, organization ID or role become authority? Is the re-check inside the same transaction/read snapshot as the effect?

**Counterexamples:** revoked user replays an old key; employee joins a merchant and replays a receipt; cross-tenant resource ID; suspended merchant still mutates stock; approver approves their own request.

**Evidence:** negative tests for revoked permission, changed membership, cross-tenant ID and stale replay; assert no data leak and no side effect. Record where the live guard runs, not only where the happy path checks it.

## 2. Money, inventory and fulfillment conservation

**Ask:** Can the same asset be sold twice? Can a refund and a delivery both succeed? Does every cent and every unit have exactly one owner? Do partial refunds, freight, return-restock quota and supplier cost conserve? Can a refund grant restock rights for goods the buyer keeps?

**Counterexamples:** in-transit refund plus receipt completes the order; `TAKE_ALL` lot resold after refund; one bank receipt settles two refunds; refund budget released twice; freight locked after all unshipped goods are refunded.

**Evidence:** algebraic conservation test across two or three operations with exact cents/units; held/released refund budget; unique claim for external references; no double-spend under retry.

## 3. State-machine exits

**Ask:** Does every non-terminal state have a legal exit on success, failure, timeout and abandonment? Can a budget, reservation, shipment or case stay locked forever? Is the timeout boundary inclusive or exclusive, and is it tested at equality?

**Counterexamples:** pickup code expires with no extension/void; after-sales stuck in `RETURN_REQUIRED`; zero-payout refund never cancellable; `PAYMENT_EXCEPTION` keeps stock reserved.

**Evidence:** controlled-clock timeout test, abandon/withdraw/cancel path, boundary test at `now == deadline`, and an assertion that holdings are released and a terminal state is reachable.

## 4. Historical facts and snapshot isolation

**Ask:** Can a later master-data change rewrite a historical order's price, seller type, supplier cost, address or invoice? Can a new read path leak live values into a historical snapshot? Are old snapshots still readable after a format change?

**Counterexamples:** merchant changes seller type after order; supplier cost falls back to live offer; invoice second red-flush overwrites the first PDF; order reads live listing price; old payload without a new field fails to decode.

**Evidence:** mutate master data after the order and assert the historical record is unchanged; upcaster/old-snapshot compatibility test; immutable history list for invoices/receipts.

## 5. External facts and UNKNOWN

**Ask:** Is a request, receipt image, screenshot or callback being treated as final success? What happens on timeout, duplicate callback, abnormal refund, or an unknown commit result? Is there a query/cancel/compensate path that preserves the original key?

**Counterexamples:** bank voucher treated as received funds; WeChat `ABNORMAL` refund settled offline under the wrong channel namespace; waybill issued after the order was refunded; UNKNOWN result releases stock or ships goods.

**Evidence:** simulated timeout, duplicate callback and abnormal-state tests; assert no release, delivery or payout on UNKNOWN; assert the reconciliation/compensation path and the preserved original receipt.

## 6. Concurrency, lock order and idempotency

**Ask:** Is there a global lock order for shared aggregates? Can two paths acquire the same aggregates in reverse order? Is the version/CAS check done on the same connection and snapshot? Can duplicate claims or concurrent first login produce a user-visible conflict instead of an idempotent read?

**Counterexamples:** listing revise locks stock then listing while suspend locks listing then stock; stale snapshot overwrites a newer tracking number; two threads create the same WeChat identity and one gets 409; deadlock retry re-executes a non-idempotent callback.

**Evidence:** two-connection real MySQL test with `CyclicBarrier`; deadlock retry test; duplicate-claim test; stale-version CAS test. Do not substitute an in-memory unit test for a real row-lock test.

## 7. Migration, legacy and restore

**Ask:** Can a manually migrated legacy DB with a same-named but wrong-column index be adopted? Can an old writer overwrite a future payload format? Does restore verify physical columns against decoded payload, references, claims and business conservation? Are applied migrations immutable?

**Counterexamples:** `ix_owner_updated` renamed to a single-column index still passes adoption; old writer rewrites payload version 99 to 2 and drops unknown fields; restore accepts physical version 77 with payload version 1; a migration file is edited after release.

**Evidence:** negative adoption test (wrong index/missing version/history gap), old-writer overwrite test, restore with injected version/claim mismatch, and a migration hash lock.

## 8. Scale, read projection and scope

**Ask:** At representative volume, how many rows, queries and bytes does one page read? Is the query bounded by the caller's authorization scope and page size? Can a weak permission read all-tenant financial data? Does an export leak supplier cost or retail price?

**Counterexamples:** one merchant page reads 90,000 active pickup points with 901 SQL and 32.5 MB; dashboard readable with catalog-only permission; supplier reconciliation includes retail refund amounts; catalog search scans the full table per row.

**Evidence:** query count/plan and row/byte budget at 10k/1M fixtures; scope negative test; response projection test. If the volume fixture is unavailable, label the path unverified rather than extrapolating from a small fixture.

## Evidence standard

For each lens, record one of:

- **Verified:** executed check with command/commit and the failure mode it would catch.
- **Unverified:** environment or fixture missing; state what is missing and who owns it.
- **Not applicable:** the feature does not touch this fact; say why.

Do not convert "no test failed" into "verified". Do not add a generic rule engine or defensive fallback for a single case.
