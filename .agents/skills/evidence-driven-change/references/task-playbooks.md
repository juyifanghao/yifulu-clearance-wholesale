# Opt-in task playbooks

Read only the playbook matching the task; do not run every checklist automatically.

## A. Root-cause bug fix

- Reproduce symptom with the smallest case and obtain logs/data/code-path evidence.
- Compare the true failure boundary with the user's suspected cause. Trace caller, transaction, persistence and external effects.
- Test a hypothesis that could refute the preferred fix. Fix the cause, not only the visible symptom.
- Add one focused regression test. Do not wrap every line in defensive fallbacks.

## B. Productization and high-fidelity UI

- Derive the user task and success criteria before copying pixels. Map references to current pages, routes, API payloads and roles.
- Identify confusing terms, unnecessary banners, excess clicks, missing empty/loading/error/unauthorized/retry states and accessibility problems.
- Separate **visual changes**, **interaction changes**, **API/DTO gaps**, and **new business capabilities**. Do not invent backend support or simulate action success.
- Implement a complete user path (entry -> action -> success/failure -> recovery) across frontend and backend before mass-redesigning unrelated pages.
- Verify with screenshots at defined viewports, real API data, role-based browser tasks and explicit unresolved discrepancies. Visual similarity alone is not product acceptance.

## C. Architecture and historical-debt audit

- Read current entrypoints and actual callers first. Check relevant Git commits/PRs only when explaining compatibility, intent or previous regressions.
- Identify accidental complexity by cost to change: duplicate source of truth, single-use factories, pass-through wrappers, abandoned toggles, unclear names or hidden coupling.
- Propose deletions only when usages, data migrations, rollback/restore and tests establish safety. Preserve historical business decisions, audit trails and already-applied database migrations.
- Evaluate cognitive load for a new engineer through the minimum files and decisions needed to trace one user action.

## D. PR risk review and independent falsification

- Review actual diff against the base branch, not a self-reported summary. Find affected invariants, privilege escalation, cross-module state and compatibility.
- Choose a negative test that does not rely on the implementation's own happy-path assertions. Ask: "If all reviewers agreed on the wrong assumption, what check would detect it?"
- State exact trigger, impact, severity, location and executable fix. Do not produce speculative lint or style findings.
- Report build/unit/integration/E2E/live external evidence separately. Avoid merging based solely on AI approval.

## E. Retrospective across bugs or PRs

- Set an explicit date range and collect actual PRs, bugs, incidents, rollbacks and retries from the repository/tracker.
- Group repeated failure mechanisms, not superficial symptoms. Compare before/after evidence and the true cost of mitigation.
- Convert a repeated failure into a regression test or static/contract check first; use AGENTS.md for stable boundaries; add a skill only if judgment-heavy workflow demonstrably repeats.
- Keep a concise outcome/owner/verification record; don't delete history to make a report cleaner.
