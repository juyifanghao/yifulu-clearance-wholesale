## Requirement and change scope

- Linked Issues (`Closes #...` / `Refs #...`):
- Requirement IDs / authoritative baseline:
- Existing source/call chain inspected:
- User-visible outcome:

## Git and parallel collaboration hygiene

- [ ] Branch created in an isolated worktree from latest `origin/main` (`python tools/worktree.py new ...`)
- [ ] PR title follows Conventional Commits (`type(scope): summary`, used as Squash Merge subject on `main`)
- [ ] This PR contains one reviewable slice (manual source diff <= 600 lines, or atomicity justified below)
- [ ] Checked parallel worktree overlap (`python tools/worktree.py overlap`) and minimized shared hotspot edits
- [ ] If Stacked PR, base branch & merge order are explicitly declared (`Base: ...`, merge after `#...`)
- [ ] Generated files produced only by documented generators (`python tools/verify.py` / `build_console.py`)
- [ ] Any HTTP route, command, error code, or DTO change updated `ApiOperationDocs.java` / `ApiSchemaDocs.java`, passed `python tools/verify.py` (incl. `check_api_docs.py`), and ran `python tools/generate_baseline.py --check` (or `--write` when counts changed)
- [ ] `docs/engineering/git-workflow.md` followed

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
