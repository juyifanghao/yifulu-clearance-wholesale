---
name: evidence-driven-change
description: Use for nontrivial repository changes, debugging, architecture decisions, PR reviews, and full-stack productization when correct behavior must be grounded in current code, challenged with counterexamples, scoped into safe increments, and verified with actual evidence. Particularly relevant to transaction, inventory, payment, authorization, data migration, API, and cross-module changes. Skip this process for trivial text-only edits.
---

# Evidence-driven change

Make the smallest **correct** change after understanding the real system. Use repository facts and executable evidence, not plausible reports. Follow `AGENTS.md` and the project's authoritative business contracts; this skill does not override them.

## Risk-adaptive depth

- **Low**: isolated copy/layout or non-behavioral edit. Check the touched file and run the cheapest relevant check. Do not produce six ceremonial reports.
- **Medium**: behavior/API/UI change. Trace caller -> case/service -> domain/data -> consumer; enumerate changed and deferred scenarios, then verify happy and failure paths.
- **High**: identity, tenant scope, pricing, inventory, ordering, payment, refund, settlement, data migration, concurrency, or external side effects. Complete every phase below; include independently executed negative/concurrency/recovery evidence. Do not bypass blocked tests with mocks.

## Six-step protocol

1. **Understand.** Inspect repository rules, current source, relevant tests, API/DTO, and decisions. Trace the real call path. Distinguish observed facts, assumptions, and historical design. Ask only when an unresolved choice materially affects correctness or safety. Challenge whether the reported symptom is the real problem.
2. **Falsify.** State the preferred approach and what could disprove it. Check at least one meaningful counterexample; for high-risk work test permission, stale state, retries, concurrency, failure recovery, or money/inventory invariants as appropriate. For high-risk work, run the matching questions in `references/recurring-defect-lenses.md`. Consider downstream UX, other modules, compatibility, and maintenance. Compare alternatives only when a real trade-off exists.
3. **Bound.** Write a short slice contract: supported now, explicitly deferred, immutable business invariants, handling of unsupported requests, impacted files/contracts/migrations, acceptance tests and rollback/forward recovery. Read `references/slice-boundaries.md` for examples. Do not replace an unfinished capability with an incorrect business fact.
4. **Implement.** Reuse existing helpers, framework and ports before adding abstractions. Apply a narrowly scoped change. Never create a parallel source of truth to make the demonstration work. A UI action must call the real backend or be visibly disabled; fake success is not acceptable.
5. **Verify.** Run actual relevant commands and record results. Use independent checks capable of falsifying the implementation: database constraints, tenant-isolation tests, contract diff, browser E2E, state-transition checks, or reconciliations. Label simulated, skipped, unavailable, and real-channel tests distinctly. Do not claim a test passed unless executed and observed.
6. **Deliver.** Report changed behavior, files, evidence with commands/commit/SHA when available, what remains deferred, residual risks, and whether the change is only coded, tested, merged, deployed, or business-accepted. Preserve audit history and migrations; remove only temporary reasoning noise.

## Task-specific playbooks

Open `references/task-playbooks.md` only for the matching task:
- bug/root cause and failure recovery;
- productization/high-fidelity UI and API gap analysis;
- architecture simplification, Git-history audit, or retrospective;
- PR review where all reviewers may share a mistaken assumption.

## Mandatory decisions

- **Business contract vs implementation**: Challenge technical designs freely; if a frozen business rule appears contradictory, raise an explicit change proposal rather than silently rewriting it.
- **Slice vs invariant**: It is safe to reduce supported operations or actors. It is unsafe to misrepresent persisted ownership, money, stock authority, status, or transaction history. Unsupported operations must be rejected, not silently accepted or partially discarded.
- **Data and external systems**: Never equate a request/receipt/screenshot with an authoritative external result. An UNKNOWN outcome needs a query/reconciliation/recovery path, not blind retries or optimistic success.
- **Authority and tests**: An AI consensus or green CI is not proof of product readiness. Ask which **independent check** would catch the same error if every reviewer were wrong.
- **Stop condition**: Block only the unsafe part of a task when irreversible mutation, contract conflict, or unavailable verification would make the result unreliable. Continue safe, independently checkable work.

## Compact output for substantial tasks

Use this order without unnecessary prose: `Observed facts -> disproving cases/trade-off -> chosen slice -> implementation -> executed evidence -> deferred/risk`. When the user requests code directly, implement rather than stopping at a plan unless a safety-critical dependency is missing.
