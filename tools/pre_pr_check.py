#!/usr/bin/env python3
"""Unified local pre-PR fast gate mirroring GitHub Actions `pr-governance` and `quality-gate`.

Run before `git push` or `gh pr create` to catch formatting, OpenAPI/client generation
drift, baseline counts, ArchUnit/naming/migration-lock violations, and frontend/backend
contract parity errors locally instead of waiting for remote CI bounce-backs.
"""
from __future__ import annotations

import argparse
import dataclasses
import os
import pathlib
import shutil
import subprocess
import sys
import time
from typing import Sequence

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = pathlib.Path(__file__).resolve().parents[1]

TRACKED_GENERATED_ARTIFACTS = (
    "docs/api/openapi.json",
    "docs/api/command-registry.json",
    "clients/admin-web/src/generated/contracts.ts",
    "clients/mini-program/generated/commands.js",
    "tools/legacy-operator/contracts.js",
)


@dataclasses.dataclass(frozen=True)
class ChangeScope:
    java: bool = False
    api_or_contract: bool = False
    frontend: bool = False
    python_or_git: bool = False
    docs_or_migration: bool = False


@dataclasses.dataclass(frozen=True)
class GateStep:
    name: str
    command: tuple[str, ...]
    fix_hint: str
    advisory: bool = False


def normalize_path(raw: str) -> str:
    norm = raw.strip().replace("\\", "/")
    while norm.startswith("./"):
        norm = norm[2:]
    return norm.lstrip("/")


def classify_changes(paths: Sequence[str]) -> ChangeScope:
    java = False
    api_or_contract = False
    frontend = False
    python_or_git = False
    docs_or_migration = False

    for raw in paths:
        p = normalize_path(raw)
        if not p:
            continue
        if p.startswith("market-") or p == "pom.xml" or p.startswith("verification/java/"):
            java = True
        if (
            p.startswith("market-api/")
            or p.startswith("market-trigger/")
            or p.startswith("verification/java/")
            or p.startswith("docs/api/")
            or p in {"tools/generate_client_contracts.py", "tools/check_api_docs.py"}
        ):
            api_or_contract = True
        if p.startswith("clients/") or p.startswith("verification/js/") or p.startswith("docs/api/"):
            frontend = True
        if (
            p.startswith("tools/")
            or p.startswith(".githooks/")
            or p.startswith(".github/")
            or p.startswith("verification/python/")
            or p.startswith("db/migration/")
            or p == "db/migration.lock.json"
        ):
            python_or_git = True
        if p.startswith("docs/") or p == "AGENTS.md" or p.startswith("db/migration/") or p == "db/migration.lock.json":
            docs_or_migration = True

    return ChangeScope(
        java=java,
        api_or_contract=api_or_contract,
        frontend=frontend,
        python_or_git=python_or_git,
        docs_or_migration=docs_or_migration,
    )


def _resolve_tool(name: str, env: dict[str, str] | None = None) -> str:
    hit = shutil.which(name)
    if hit:
        return hit
    if name == "mvn":
        environ = env if env is not None else os.environ
        for home_var in ("MAVEN_HOME", "M2_HOME"):
            home = environ.get(home_var)
            if not home:
                continue
            bin_dir = pathlib.Path(home) / "bin"
            for candidate in ("mvn.cmd", "mvn.bat", "mvn"):
                exe = bin_dir / candidate
                if exe.is_file():
                    return str(exe)
    return name


def build_plan(
    scope: ChangeScope,
    *,
    run_all: bool = False,
    full: bool = False,
    skip_maven: bool = False,
    has_fe_node_modules: bool = True,
    base_ref: str | None = "origin/main",
    python_exe: str | None = None,
    mvn_exe: str | None = None,
    npm_exe: str | None = None,
    node_exe: str | None = None,
    git_exe: str = "git",
) -> list[GateStep]:
    py = python_exe or sys.executable
    mvn = mvn_exe or _resolve_tool("mvn")
    npm = npm_exe or _resolve_tool("npm")
    node = node_exe or _resolve_tool("node")

    want_all = run_all or full
    steps: list[GateStep] = []

    steps.append(
        GateStep(
            name="worktree-overlap",
            command=(py, "tools/worktree.py", "overlap"),
            fix_hint="Resolve overlapping edits across active worktrees before pushing.",
            advisory=True,
        )
    )

    if (want_all or scope.java) and not skip_maven:
        steps.append(
            GateStep(
                name="spotless-check",
                command=(mvn, "-B", "-ntp", "spotless:check"),
                fix_hint="Run `mvn -B -ntp spotless:apply` to fix Java formatting.",
            )
        )

    if want_all or scope.java or scope.api_or_contract:
        steps.append(
            GateStep(
                name="verify-contracts",
                command=(py, "tools/verify.py"),
                fix_hint="Sync ApiOperationDocs/ApiSchemaDocs and re-run `python tools/verify.py`.",
            )
        )
        steps.append(
            GateStep(
                name="generated-zero-drift",
                command=(git_exe, "diff", "--exit-code", "--", *TRACKED_GENERATED_ARTIFACTS),
                fix_hint="Stage and commit the regenerated contract/OpenAPI artifacts produced by `python tools/verify.py`.",
            )
        )

    steps.append(
        GateStep(
            name="baseline-counts",
            command=(py, "tools/generate_baseline.py", "--check"),
            fix_hint="Run `python tools/generate_baseline.py --write` to update documented baseline counts.",
        )
    )

    needs_readability_ratchet = want_all or scope.java or scope.frontend or scope.python_or_git
    needs_fe_deps = want_all or scope.frontend or scope.java or scope.python_or_git
    if needs_fe_deps and not has_fe_node_modules:
        steps.append(
            GateStep(
                name="fe-install",
                command=(npm, "--prefix", "clients/admin-web", "ci"),
                fix_hint="Install admin-web dependencies with `npm --prefix clients/admin-web ci` in this fresh worktree.",
            )
        )

    if want_all or scope.python_or_git:
        steps.append(
            GateStep(
                name="python-tests",
                command=(py, "-m", "unittest", "discover", "-s", "verification/python", "-p", "test_*.py", "-v"),
                fix_hint="Fix failing Python governance/tooling unit tests under `verification/python/`.",
            )
        )

    if needs_readability_ratchet:
        ratchet_cmd = [py, "tools/check_readability_ratchet.py"]
        if base_ref:
            ratchet_cmd.extend(["--base-ref", base_ref, "--allow-initial-baseline"])
        steps.append(
            GateStep(
                name="readability-ratchet",
                command=tuple(ratchet_cmd),
                fix_hint=(
                    "Fix readability regressions/new violations or tighten `tools/readability-ratchet.json` "
                    "via `python tools/check_readability_ratchet.py --shrink` (never expand the baseline)."
                ),
            )
        )

    if want_all or scope.frontend:
        steps.append(
            GateStep(
                name="fe-build",
                command=(py, "tools/build_console.py", "--skip-install"),
                fix_hint="Fix lint/TypeScript/Vite build errors in `clients/admin-web/`.",
            )
        )

    if want_all or scope.frontend or scope.java:
        # Also run on Java-only changes because `fe-backend-contract-parity.test.mjs`
        # verifies 100% of backend BusinessException codes exist in admin-web errorCatalog.ts.
        steps.append(
            GateStep(
                name="fe-gates-and-parity",
                command=(npm, "--prefix", "clients/admin-web", "run", "test:fe-all"),
                fix_hint="Fix frontend AST/checkJs/unit tests or add missing backend error codes to `clients/admin-web/src/domain/errorCatalog.ts`.",
            )
        )

    if want_all or scope.frontend or scope.api_or_contract:
        steps.append(
            GateStep(
                name="client-contracts",
                command=(node, "verification/js/client-verification.cjs"),
                fix_hint="Align mini-program / admin-web client contracts with OpenAPI and re-run `node verification/js/client-verification.cjs`.",
            )
        )

    if (want_all or scope.java) and not skip_maven:
        mvn_goal = ("clean", "verify") if full else ("test",)
        steps.append(
            GateStep(
                name="maven-verify" if full else "maven-test",
                command=(mvn, "-B", "-ntp", *mvn_goal),
                fix_hint="Fix failing Maven compilation, Surefire unit tests, or ArchitectureTest violations.",
            )
        )

    steps.append(
        GateStep(
            name="delivery-and-migration-lock",
            command=(py, "tools/check_delivery.py"),
            fix_hint="Fix failed delivery checks (V1-V5 migration lock, Java naming audit, response coverage, or API docs).",
        )
    )

    if full:
        steps.append(
            GateStep(
                name="http-acceptance",
                command=(py, "tools/http_acceptance.py", "--spawn"),
                fix_hint="Inspect HTTP host acceptance failures in `verification/results/`.",
            )
        )

    return steps


def collect_changed_files(cwd: pathlib.Path, base_ref: str) -> list[str]:
    found: set[str] = set()
    commands = [
        ["git", "diff", "--name-only", f"{base_ref}...HEAD"],
        ["git", "diff", "--name-only"],
        ["git", "diff", "--cached", "--name-only"],
        ["git", "ls-files", "--others", "--exclude-standard"],
    ]
    for cmd in commands:
        proc = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if proc.returncode == 0:
            for line in proc.stdout.splitlines():
                norm = normalize_path(line)
                if norm:
                    found.add(norm)
    return sorted(found)


def check_githooks_lf(cwd: pathlib.Path) -> tuple[bool, str]:
    hooks_dir = cwd / ".githooks"
    if not hooks_dir.is_dir():
        return True, "no .githooks directory"
    bad: list[str] = []
    for hook in sorted(hooks_dir.iterdir()):
        if hook.is_file() and b"\r\n" in hook.read_bytes():
            bad.append(hook.name)
    if bad:
        return False, f"CRLF detected in .githooks: {', '.join(bad)}"
    return True, "all .githooks files use LF"


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run local pre-PR fast gates mirroring GitHub Actions CI.")
    parser.add_argument("--base", default="origin/main", help="Git base ref for changed-file detection (default: origin/main)")
    parser.add_argument("--all", action="store_true", dest="run_all", help="Run all fast local CI mirror gates regardless of diff scope")
    parser.add_argument("--full", action="store_true", help="Run all gates plus `mvn clean verify` and `http_acceptance.py --spawn`")
    parser.add_argument("--skip-maven", action="store_true", help="Skip Maven spotless/test steps")
    parser.add_argument("--dry-run", action="store_true", help="Print detected scope and planned steps without running commands")
    parser.add_argument("--cwd", default=str(ROOT), help="Repository/worktree directory (default: script repo root)")
    args = parser.parse_args(argv)

    cwd = pathlib.Path(args.cwd).resolve()
    changed = collect_changed_files(cwd, args.base)
    scope = classify_changes(changed)
    has_fe_node_modules = (cwd / "clients" / "admin-web" / "node_modules").is_dir()
    plan = build_plan(
        scope,
        run_all=args.run_all,
        full=args.full,
        skip_maven=args.skip_maven,
        has_fe_node_modules=has_fe_node_modules,
        base_ref=args.base,
    )

    print(f"[pre-pr] cwd={cwd}")
    print(f"[pre-pr] base={args.base} changed_files={len(changed)} scope={scope}")
    if args.dry_run:
        for idx, step in enumerate(plan, 1):
            print(f"  {idx:2d}. {step.name}: {' '.join(step.command)}")
        return 0

    ok_hooks, hook_msg = check_githooks_lf(cwd)
    if not ok_hooks:
        print(f"[pre-pr FAIL] githooks-lf: {hook_msg}", file=sys.stderr)
        print("[pre-pr HINT] Convert .githooks/* to LF line endings before pushing.", file=sys.stderr)
        return 1
    print(f"[pre-pr PASS] githooks-lf ({hook_msg})")

    summary: list[tuple[str, str, float]] = []
    for step in plan:
        print(f"\n[pre-pr RUN ] {step.name} -> {' '.join(step.command)}")
        t0 = time.monotonic()
        proc = subprocess.run(list(step.command), cwd=cwd)
        elapsed = time.monotonic() - t0
        if proc.returncode != 0:
            if step.advisory:
                summary.append((step.name, "WARN", elapsed))
                print(f"[pre-pr WARN] {step.name} exited {proc.returncode} ({elapsed:.1f}s) — {step.fix_hint}", file=sys.stderr)
                continue
            summary.append((step.name, "FAIL", elapsed))
            print(f"[pre-pr FAIL] {step.name} exited {proc.returncode} ({elapsed:.1f}s)", file=sys.stderr)
            print(f"[pre-pr HINT] {step.fix_hint}", file=sys.stderr)
            _print_summary(summary)
            return proc.returncode
        summary.append((step.name, "PASS", elapsed))
        print(f"[pre-pr PASS] {step.name} ({elapsed:.1f}s)")

    _print_summary(summary)
    return 0


def _print_summary(summary: Sequence[tuple[str, str, float]]) -> None:
    print("\n=== pre-pr summary ===")
    for name, status, secs in summary:
        print(f"  {status:4s}  {secs:6.1f}s  {name}")


if __name__ == "__main__":
    raise SystemExit(main())
