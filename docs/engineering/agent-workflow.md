# Repository AI workflow and local Skill setup

This repo uses three separate controls: `AGENTS.md` for permanent operating constraints, `.agents/skills/evidence-driven-change/` for the on-demand six-step workflow, and `.github/pull_request_template.md` for review evidence. The authoritative B2B PRD/SDD remain under `docs/baseline/` and `docs/sdd/`.

## Codex project scope

When the repository is checked out locally, Codex can discover `.agents/skills/evidence-driven-change/SKILL.md` within this repo. Use it for substantial changes by mentioning `$evidence-driven-change`, for example:

> Use $evidence-driven-change to complete PR-01-B: connect BuyerRef across cart, checkout and trade orders. Respect the vNext business baseline, show the slice boundary, and run real MySQL tenant-isolation tests.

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

## First acceptance trial

Trial the workflow on PR-01-B's organization-buyer transaction chain. Compare the result with ordinary development on the same task scope: real bug catches, tenant and migration safety, actual executed tests, revision count and handoff clarity. Remove a Skill rule if it only increases prose without improving the observable outcome.
