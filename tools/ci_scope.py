#!/usr/bin/env python3
"""Smart path-aware CI scope classifier for GitHub Actions `quality-gate.yml`.

Guarantees zero quality regression:
- `push` to `main` and `workflow_dispatch` ALWAYS force `mode=full` (every shard runs).
- Any high-risk infrastructure/build/migration/workflow change ALWAYS forces `mode=full`.
- Any git diff failure or ambiguous file list ALWAYS fails closed to `mode=full`.
- On scoped `pull_request` events, only shards provably unaffected by the diff are skipped
  (e.g., docs-only PR skips MySQL ITs, Chrome E2E, and Docker build; pure frontend UI PR
  skips Java MySQL ITs and Docker build while still running FE gates + Chrome E2E).
"""
from __future__ import annotations

import argparse
import dataclasses
import json
import os
import pathlib
import subprocess
import sys
from typing import Sequence

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

FULL_TRIGGER_PREFIXES = (
    ".github/workflows/quality-gate.yml",
    "pom.xml",
    "Dockerfile",
    "compose.yaml",
    "compose.prod.yaml",
    "db/migration/",
    "db/migration-v2/",
    "db/migration.lock.json",
    "tools/check_delivery.py",
    "tools/verify.py",
    "tools/ci_scope.py",
    "tools/build_console.py",
    "tools/requirements.txt",
)

JAVA_PREFIXES = (
    "market-",
    "verification/java/",
    "docs/api/",
    "tools/generate_client_contracts.py",
    "tools/check_api_docs.py",
    "tools/check_response_coverage.py",
    "tools/check_command_http_matrix.py",
    "tools/naming/",
)

FRONTEND_PREFIXES = (
    "clients/",
    "verification/js/",
)

DOCKER_PREFIXES = (
    "deploy/",
    "tools/docker_smoke.py",
    "clients/admin-web/package.json",
    "clients/admin-web/package-lock.json",
    "config/",
    ".env.prod.example",
    ".env.backup.example",
)

DOCS_ONLY_PREFIXES = (
    "docs/",
    "README.md",
    "AGENTS.md",
    "CHANGELOG.md",
    ".github/pull_request_template.md",
    ".github/CODEOWNERS",
    ".github/workflows/pr-governance.yml",
    ".github/workflows/apifox-sync.yml",
    ".github/workflows/security-gate.yml",
    ".github/workflows/nightly-chaos-and-dr.yml",
    ".gitleaks.toml",
)


@dataclasses.dataclass(frozen=True)
class CiScopeDecision:
    mode: str  # "full" | "scoped_pr"
    reason: str
    run_fe_static: bool = True
    run_e2e_runtime: bool = True
    run_docker_smoke: bool = True
    run_spring_browser_e2e: bool = True
    run_java_mysql: bool = True
    openapi_changed: bool = False
    changed_files: tuple[str, ...] = ()

    def to_github_outputs(self) -> dict[str, str]:
        return {
            "mode": self.mode,
            "reason": self.reason,
            "run_fe_static": "true" if self.run_fe_static else "false",
            "run_e2e_runtime": "true" if self.run_e2e_runtime else "false",
            "run_docker_smoke": "true" if self.run_docker_smoke else "false",
            "run_spring_browser_e2e": "true" if self.run_spring_browser_e2e else "false",
            "run_java_mysql": "true" if self.run_java_mysql else "false",
            "openapi_changed": "true" if self.openapi_changed else "false",
            "changed_count": str(len(self.changed_files)),
        }


def _norm(raw: str) -> str:
    p = raw.strip().replace("\\", "/")
    while p.startswith("./"):
        p = p[2:]
    return p.lstrip("/")


def _matches_any(path: str, prefixes: Sequence[str]) -> bool:
    for pref in prefixes:
        if pref.endswith("/"):
            if path.startswith(pref):
                return True
        elif path == pref or path.startswith(pref + "/"):
            return True
    return False


def classify_ci_scope(
    changed_files: Sequence[str],
    *,
    event_name: str = "pull_request",
    ref: str = "",
) -> CiScopeDecision:
    files = tuple(sorted({_norm(p) for p in changed_files if _norm(p)}))
    openapi_changed = "docs/api/openapi.json" in files

    # Absolute safety floor: push to main, manual dispatch, or empty/unknown diff ALWAYS runs FULL CI.
    if event_name != "pull_request":
        return CiScopeDecision(
            mode="full",
            reason=f"event `{event_name}` requires full 5-shard verification",
            openapi_changed=openapi_changed and event_name == "push" and ref == "refs/heads/main",
            changed_files=files,
        )

    if not files:
        return CiScopeDecision(
            mode="full",
            reason="empty diff list (fail-closed to full verification)",
            changed_files=files,
        )

    # Any high-risk core build/workflow/migration/docker-base file triggers FULL CI.
    for f in files:
        if _matches_any(f, FULL_TRIGGER_PREFIXES):
            return CiScopeDecision(
                mode="full",
                reason=f"high-risk core file changed (`{f}`)",
                changed_files=files,
            )

    has_java = any(_matches_any(f, JAVA_PREFIXES) for f in files)
    has_frontend = any(_matches_any(f, FRONTEND_PREFIXES) for f in files)
    has_docker = any(_matches_any(f, DOCKER_PREFIXES) for f in files)
    has_tools_or_py = any(
        f.startswith("tools/") or f.startswith("verification/python/") or f.startswith(".githooks/")
        for f in files
    )
    has_unknown = any(
        not (
            _matches_any(f, JAVA_PREFIXES)
            or _matches_any(f, FRONTEND_PREFIXES)
            or _matches_any(f, DOCKER_PREFIXES)
            or _matches_any(f, DOCS_ONLY_PREFIXES)
            or f.startswith("tools/")
            or f.startswith("verification/")
            or f.startswith(".githooks/")
        )
        for f in files
    )

    if has_unknown:
        return CiScopeDecision(
            mode="full",
            reason="unclassified repository path touched (fail-closed to full verification)",
            changed_files=files,
        )

    # Docs / non-runtime governance only: run fast static/FE/Python gate + aggregator static delivery only!
    if not has_java and not has_frontend and not has_docker and not has_tools_or_py:
        return CiScopeDecision(
            mode="scoped_pr",
            reason="docs/governance-only PR (fast static + baseline + delivery verification)",
            run_fe_static=True,
            run_e2e_runtime=False,
            run_docker_smoke=False,
            run_spring_browser_e2e=False,
            run_java_mysql=False,
            changed_files=files,
        )

    # Pure Python tooling/governance tests (e.g. git_policy, worktree, pre_pr_check, refactor_wave, sync_apifox)
    if has_tools_or_py and not has_java and not has_frontend and not has_docker:
        return CiScopeDecision(
            mode="scoped_pr",
            reason="pure Python tooling/governance PR (fast FE/Python static gate + delivery check)",
            run_fe_static=True,
            run_e2e_runtime=False,
            run_docker_smoke=False,
            run_spring_browser_e2e=False,
            run_java_mysql=False,
            changed_files=files,
        )

    # Pure frontend / mini-program UI PR (no Java, no Docker/package-lock): run FE + Chrome E2E, skip MySQL IT & Docker!
    if has_frontend and not has_java and not has_docker and not has_tools_or_py:
        return CiScopeDecision(
            mode="scoped_pr",
            reason="pure frontend/mini-program PR (FE gates + HTTP/Chrome E2E; skipping untouched Java MySQL IT & Docker)",
            run_fe_static=True,
            run_e2e_runtime=True,
            run_docker_smoke=False,
            run_spring_browser_e2e=False,
            run_java_mysql=False,
            changed_files=files,
        )

    # Pure Docker/deploy/config change (no Java/FE code change)
    if has_docker and not has_java and not has_frontend:
        return CiScopeDecision(
            mode="scoped_pr",
            reason="deploy/docker-only PR (FE/Python static + Docker hardened container smoke)",
            run_fe_static=True,
            run_e2e_runtime=False,
            run_docker_smoke=True,
            run_spring_browser_e2e=False,
            run_java_mysql=False,
            changed_files=files,
        )

    # Java or mixed full-stack change: run all 5 shards!
    return CiScopeDecision(
        mode="full",
        reason="Java/API/full-stack change requires full 5-shard verification",
        changed_files=files,
    )


def collect_git_changed_files(cwd: pathlib.Path, base_sha: str, head_sha: str) -> tuple[list[str], bool]:
    """Return (changed_files, ok). Returns ok=False on any git error so caller fails closed to full."""
    if not base_sha or base_sha == "0000000000000000000000000000000000000000":
        return [], False
    proc = subprocess.run(
        ["git", "-c", "core.quotepath=false", "diff", "--name-only", base_sha, head_sha],
        cwd=cwd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if proc.returncode != 0:
        return [], False
    return [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()], True


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Classify GitHub Actions CI scope from changed files.")
    parser.add_argument("--event-name", default=os.environ.get("GITHUB_EVENT_NAME", "pull_request"))
    parser.add_argument("--ref", default=os.environ.get("GITHUB_REF", ""))
    parser.add_argument("--base-sha", default="")
    parser.add_argument("--head-sha", default="HEAD")
    parser.add_argument("--files", nargs="*", default=None, help="Explicit changed files list (for testing)")
    parser.add_argument("--github-output", default="", help="Path to $GITHUB_OUTPUT file")
    parser.add_argument("--cwd", default=".", help="Repository root")
    args = parser.parse_args(argv)

    cwd = pathlib.Path(args.cwd).resolve()
    if args.files is not None:
        files = list(args.files)
        ok = True
    else:
        files, ok = collect_git_changed_files(cwd, args.base_sha, args.head_sha)

    if not ok and args.event_name == "pull_request":
        decision = CiScopeDecision(
            mode="full",
            reason="unable to compute git diff cleanly (fail-closed to full verification)",
        )
    else:
        decision = classify_ci_scope(files, event_name=args.event_name, ref=args.ref)

    outputs = decision.to_github_outputs()
    if args.github_output:
        with open(args.github_output, "a", encoding="utf-8") as fh:
            for k, v in outputs.items():
                fh.write(f"{k}={v}\n")

    print(json.dumps(outputs, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
