## Requirement and change scope

- Requirement IDs / authoritative baseline:
- Existing source/call chain inspected:
- User-visible outcome:

## Git and review hygiene

- Branch created from latest `origin/main`:
- This PR contains one reviewable slice:
- Commit types/scopes used:
- Formatting/refactor changes separated:
- Generated files produced by the documented generator:
- `docs/engineering/git-workflow.md` followed:

## Slice contract

| Boundary | This PR |
|---|---|
| Supported scenarios and actors | |
| Explicitly deferred | |
| Invariants that must remain true | |
| Unsupported requests: reject/disable/manual handling | |
| Affected API/DTO, domain, database, UI | |
| Historical compatibility / migration / recovery | |

## Adversarial check

- Preferred design and why it is minimal:
- Most credible counterexample or failure mode:
- Independent check that would catch a shared mistaken assumption:

## Verification performed (current commit SHA)

| Check | Exact command / environment | Actual result or reason not run |
|---|---|---|
| Build and targeted unit tests | | |
| API contract / client generation | | |
| Real MySQL / concurrency / tenant isolation (if relevant) | | |
| Browser or mini-program end-to-end (if relevant) | | |
| Payment/WMS/other live external test (if relevant) | | |

## Delivery truth and risks

- Coded / built / mock-tested / DB-tested / UI-tested / live-channel-tested:
- Breaking changes or compatibility risks:
- Unverified scenarios and blocked approvals:
- Rollback or forward-recovery plan (if state/data changed):

> CI green, mock success and PR merge do not imply deployment, business acceptance or real-money readiness.
