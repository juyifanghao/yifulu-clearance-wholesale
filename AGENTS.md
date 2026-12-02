# B2B repository agent rules

## Read before nontrivial changes

- `docs/HANDOFF.md` describes current source paths, API commands, generated files and executable checks.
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
- Follow `docs/engineering/git-workflow.md` for branches, commits, generated files, PR gates and squash merges.
- Keep the primary repository checkout clean on `main`; always create an isolated Git worktree from latest `origin/main` via `python tools/worktree.py new <type>/<slug>` before editing so parallel human or AI sessions never collide.
- Before touching shared hotspot files (`package.json`, `storefront.css`, `BuyerCenterView.tsx`, `openapi.json`, `verify-fe-architecture.mjs`), check `python tools/worktree.py overlap` and prefer placing new logic in dedicated domain modules.
- Do not manually edit generated `clients/*/generated`, `clients/admin-web/dist`, `docs/api/openapi.json`, `docs/api/command-registry.json`, or `market-app/.../static/console`; use the generators listed in `docs/HANDOFF.md`.
- Whenever adding or modifying HTTP routes, commands, error codes, or request/response DTO fields, synchronize `verification/java/com/yifulu/market/verification/ApiOperationDocs.java` and `ApiSchemaDocs.java`, then run `python tools/verify.py` (which regenerates `docs/api/openapi.json` & client contracts and enforces `tools/check_api_docs.py`). If command/path/schema/migration/page counts change, also run `python tools/generate_baseline.py --write` and align documented counts before PR submission.
- For behavioral changes, run relevant checks from `docs/HANDOFF.md`; for high-risk storage/authorization changes, run real MySQL integration and negative/concurrency cases when an isolated test database is available.
- Explicitly separate **coded**, **build passed**, **mock passed**, **real MySQL passed**, **browser/WeChat tested**, **real funds verified**, **merged**, **deployed**, and **business accepted**. Never invent execution evidence or treat one status as another.
- Avoid broad cleanup in feature PRs. Preserve applied migrations, audit records and useful historical decisions. Keep handoff reports concise: changed scope, observed evidence, deferred work and risks.
