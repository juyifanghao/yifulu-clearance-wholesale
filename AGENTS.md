# B2B repository agent rules

## Read before nontrivial changes

- `docs/HANDOFF.md` describes current source paths, API commands, generated files and executable checks.
- `docs/engineering/coding-and-api-conventions.md` is the concise authoritative card for layered DTO/VO/PO boundaries, API/command naming, money/time/enum rules, controlled `ErrorCode` & identifier governance, Java/TS hygiene boundaries, and local pre-PR fast gates.
- `docs/product/00-产品现状与规划.md` is the current product-direction entry. There is no signed business PRD yet.
- `docs/baseline/06-b2b-p0-prd-vnext-dev-baseline.md` is a candidate vNext scope, not an approved current commitment. Do not implement vNext-only features unless the user or a confirmed product document requests them.
- `docs/baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md` maps requirements to planned implementation and acceptance; proposal-only API entries are not live routes.
- Consult the affected SDD and actual source/SQL/tests. Current v2.1 behavior stays authoritative until a confirmed product decision changes it.

## When to use the local skill

For cross-module implementation, production-critical bug fixes, architectural changes, business-slice design, productization or PR risk review, use `$evidence-driven-change` from `.agents/skills/evidence-driven-change/SKILL.md`.

Use its six-step method: **understand -> falsify -> bound -> implement -> verify -> deliver**. Scale depth to risk. Trivial isolated changes need only focused understanding and an appropriate check; do not create six reports for a typo.

## Business invariants outrank slice shortcuts

- A slice can narrow the scenarios **currently supported**, but must never falsify a record's business meaning.
- Distinguish acting account, `BuyerRef(PERSONAL|ORGANIZATION)`, seller/merchant, payer/authorizer and actual channel payer. Every sensitive read/write must validate current membership, permission, resource ownership and status. A client-supplied organization ID is not proof of authority.
- One trade order belongs to exactly one actual seller and legal collection path. Multi-seller cart submission needs separate groups; do not silently drop items or invent a cross-seller payment order.
- Server is the pricing authority. Current quantities are integers; if decimal quantities are later confirmed, preserve exact decimal calculation, authoritative amounts in cents, historical snapshots and refund conservation.
- Local, WMS and supplier inventory have distinct authorities. Never double-reserve an asset, assume UNKNOWN means success, or pay for unconfirmed external stock.
- External payment request, bank receipt image, delivery, valid whole-order acceptance, settlement eligibility and actual payout are distinct facts. Real payment, automatic acceptance, automatic fee charging and payout remain gated by channel and business approvals.
- A limited slice must reject or visibly disable unsupported operations and preserve historical migration/audit data; it must not fake business success.

## Code and evidence

- Keep the existing Java 17 / Spring Boot seven-module monolith with Domain/Case/Port boundaries. Reuse the real call path and mature platform features; no speculative factories, general rule engines or new microservices.
- Use controlled `ErrorCode` enums (`CommonErrorCode`, `domain.*.model.valobj.*ErrorCode`, `TransportErrorCode`, `CodecErrorCode`, `PersistenceErrorCode`, `GatewayErrorCode`) mapped via explicit `ErrorCategory` in `HttpStatusMapper`; never add static raw-string `BusinessException("...")` or `require(..., "...")` in `market-{api,domain,case,trigger}` (`ErrorCodeGovernanceTest`). Reference `PermissionCatalog` constants for RBAC permissions and `CommandId` / `OutboxEventType` / `AuditAction` as single authoritative identifiers (`IdentifierAndEnumGovernanceTest`).
- Keep production Java sources (`market-*/src/main/java`) at zero wildcard imports (`import ...*;` and `import static ...*;` are blocked by `tools/check_delivery.py`). Keep all WeChat mini-program runtime files (`app.js`, `config.js`, `generated`, `utils`, `components`, `pages`) covered by `clients/mini-program/jsconfig.json` and passing `npm --prefix clients/admin-web run test:mp-checkjs`.
- Enforce the unified readability ratchet (`GUARD-21`–`GUARD-26` via `tools/check_readability_ratchet.py` and `tools/readability-ratchet.json`, wired into `tools/pre_pr_check.py` and `quality-gate.yml`): `frontend_file_lines <= 450`, `frontend_component_use_state <= 8`, `mini_app_wxss_lines <= 400`, `java_method_lines <= 65`, `java_control_depth <= 4`, `java_business_map = 0`, and `java_magic_string = 0`. Never bypass the gate by adding keys or raising ceilings in `tools/readability-ratchet.json` within a PR (tighten/remove only via `python tools/check_readability_ratchet.py --shrink`); collector failures must fail closed and never degrade to zero. Respect documented manual boundaries (permission-trimmed `DashboardQueryService.dashboard` map, historical idempotency `fingerprintFields`/`redFlushFingerprint`, and wire/observability adapters) and manually review uncovered smells (raw `Map`, `switch`/`Set.of` magic strings, semantic cohesion); see `docs/arch-governance/06-guardrails.md` and `docs/engineering/readability-campaign-tracker.md`.
- Follow `docs/engineering/git-workflow.md` for branches, commits, generated files, PR gates and squash merges. All PR titles must follow `type(scope): 中文简明摘要` and PR descriptions must be written in Chinese per `.github/pull_request_template.md` (enforced by `pr-governance`).
- Keep the primary repository checkout clean on `main`; always create an isolated Git worktree from latest `origin/main` via `python tools/worktree.py new <type>/<slug>` before editing so parallel human or AI sessions never collide.
- Before touching shared hotspot files (`package.json`, `storefront.css`, `BuyerCenterView.tsx`, `openapi.json`, `verify-fe-architecture.mjs`, `readability-ratchet.json`), check `python tools/worktree.py overlap` and prefer placing new logic in dedicated domain modules.
- Do not manually edit generated `clients/*/generated`, `clients/admin-web/dist`, `docs/api/openapi.json`, `docs/api/command-registry.json`, or `market-app/.../static/console`; use the generators listed in `docs/HANDOFF.md`.
- Whenever adding or modifying HTTP routes, commands, error codes, or request/response DTO fields, synchronize `verification/java/com/yifulu/market/verification/ApiOperationDocs.java` and `ApiSchemaDocs.java`, then run `python tools/verify.py` (which regenerates `docs/api/openapi.json` & client contracts and enforces `tools/check_api_docs.py`). If command/path/schema/migration/page counts change, also run `python tools/generate_baseline.py --write` and align documented counts before PR submission.
- Before pushing a branch or opening a PR, run `python tools/pre_pr_check.py` (or `--all` for full local CI mirror) so Spotless, generated-artifact zero-drift, ArchUnit/naming/migration locks, readability ratchet, and frontend/backend error-code parity are verified locally rather than bounced by Actions CI.
- For behavioral changes, run relevant checks from `docs/HANDOFF.md`; for high-risk storage/authorization changes, run real MySQL integration and negative/concurrency cases when an isolated test database is available.
- Explicitly separate **coded**, **build passed**, **mock passed**, **real MySQL passed**, **browser/WeChat tested**, **real funds verified**, **merged**, **deployed**, and **business accepted**. Never invent execution evidence or treat one status as another.
- Avoid broad cleanup in feature PRs. Preserve applied migrations, audit records and useful historical decisions. Keep handoff reports concise: changed scope, observed evidence, deferred work and risks.

## Recurrence prevention

- Green tests are not invariant evidence. For a P0/P1 fix in identity, money, inventory, fulfillment or migration, add a failing test that reproduces the business counterexample before fixing the cause. The test must assert the invariant, not the implementation's current output.
- Every new query or read path must state its authorization scope and production-shape cost (rows read, query count or plan at representative volume). A small-fixture happy path is not evidence.
- Keep one authoritative source per fact. Generated contracts and status counts must come from generators or be checked by a gate; historical snapshots stay banner-marked and must not be updated as current status.
- One PR delivers one falsifiable slice. Treat the ~600-line manual-change budget as a reviewability limit; split audit remediation by failure mechanism, not by module.
- Production-shaped conditions are part of done where the feature touches them: MySQL profile, legacy/migration adoption, restore verification, multi-instance/cursor behavior, concurrent contenders, and UNKNOWN external outcomes.
- The author cannot be the only reviewer for high-risk changes. Run an independent falsification pass from a separate context or worktree and record the check that would catch the defect if every reviewer were wrong.
- Convert each escaped defect into a regression test or static/contract gate. Add prose only for judgment-heavy residue; see `docs/engineering/retrospectives/2026-11-30-rework-retrospective.md` and `.agents/skills/evidence-driven-change/references/recurring-defect-lenses.md`.
