# Repository AI workflow and local Skill setup

This repo uses three separate controls: `AGENTS.md` for permanent operating constraints, `.agents/skills/evidence-driven-change/` for the on-demand six-step workflow, and `.github/pull_request_template.md` for review evidence. Current product priorities and engineering contracts live in `docs/product/00-产品现状与规划.md`, `docs/HANDOFF.md`, `docs/sdd/SDD-000`–`014`, and live code/OpenAPI exports; `docs/baseline/04`–`07` and `SDD-015/016` are **candidate vNext designs**, not active pilot commitments (see `docs/README.md`).

## Codex project scope

When the repository is checked out locally, Codex can discover `.agents/skills/evidence-driven-change/SKILL.md` within this repo. Use it for substantial changes by mentioning `$evidence-driven-change`, for example:

> Use $evidence-driven-change to wire production WeChat Pay DIRECT verification (Stage 3 Slice P2): verify `LIVE_MODE=true` fail-fast guards, callback signature/decryption, and out-of-transaction external calls against real MySQL tests.

*(Note: earlier examples referenced `PR-01-B (BuyerRef)`, which was deferred to Phase 2 and archived at Git tag `archive/buyer-org-rbac-v2`.)*

No additional installation is needed for project-scoped use. Start a new Codex session if the Skill is not discovered.

## Codex personal scope on Windows PowerShell

To make a standalone copy usable in other repositories, first clone or download this repository. From the repository root:

```powershell
$source = Join-Path (Get-Location) '.agents/skills/evidence-driven-change'
$destination = Join-Path $HOME '.agents/skills/evidence-driven-change'
if (Test-Path $destination) { throw 'Destination exists; review/update it instead of overwriting.' }
New-Item -ItemType Directory -Force (Split-Path $destination) | Out-Null
Copy-Item -Recurse $source $destination
```

Do not install duplicate copies into personal and project scope unless you intentionally need separate versions. For Claude Code, the common project/personal Skill directories are `.claude/skills/` and `~/.claude/skills/`; actual discovery depends on the installed agent version.

## What not to do

- Do not copy the 19 prompt snippets wholesale into AGENTS.md.
- Do not run Git-history audits or 3-option architecture debates for every typo.
- Do not delete migrations, ADRs, or financial audit trails as alleged context noise.
- Do not enable payment, fee charging, acceptance automation or settlement solely because mock tests passed.

## Workflow evaluation criteria

When evaluating the workflow on any nontrivial change (e.g., production channel cutover, persistence hardening, or Phase 2 domain slices), compare real bug catches, authorization/migration safety, actual executed tests, revision count, and handoff clarity. Remove a Skill rule if it only increases prose without improving observable outcomes. *(Historical note: the initial trial targeted `PR-01-B`, now archived at `archive/buyer-org-rbac-v2`.)*
