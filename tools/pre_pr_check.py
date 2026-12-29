#!/usr/bin/env python3
"""Unified local pre-PR fast gate mirroring GitHub Actions `pr-governance` and `quality-gate`.

Supports a 3-tier verification funnel (`--tier l1|l2|l3`) and dependency-aware
parallel DAG execution (`--jobs N`) so iterative refactoring stays fast without
weakening any pre-merge quality bar:

- `l1` (dev inner loop, <=15s target): touched-module Maven compile/spotless,
  frontend lint + architecture/checkJs, and targeted Python unit tests.
- `l2` (default PR-ready local CI mirror): all diff-scoped CI mirror gates run
  concurrently respecting dependency edges.
- `l3` (pre-merge full verification, equivalent to `--full`): all gates plus
  `mvn clean verify` and `http_acceptance.py --spawn`.
"""
from __future__ import annotations

import argparse
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
import dataclasses
import json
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

GENERATED_API_DOCS = (
    "docs/api/openapi.json",
    "docs/api/command-registry.json",
)

TRACKED_GENERATED_ARTIFACTS = (
    *GENERATED_API_DOCS,
    "clients/admin-web/src/generated/contracts.ts",
    "clients/mini-program/generated/commands.js",
)

MAVEN_MODULES = (
    "market-types",
    "market-api",
    "market-domain",
    "market-case",
    "market-infrastructure",
    "market-trigger",
    "market-app",
)

TOOL_TO_PYTHON_TESTS: dict[str, tuple[str, ...]] = {
    "tools/pre_pr_check.py": ("verification/python/test_pre_pr_check.py",),
    "tools/git_policy.py": ("verification/python/test_git_collaboration.py",),
    "tools/worktree.py": ("verification/python/test_git_collaboration.py",),
    "tools/docker_smoke.py": ("verification/python/test_docker_smoke.py",),
    "tools/seed_demo.py": ("verification/python/test_seed_demo_idempotency.py",),
    "tools/build_console.py": ("verification/python/test_pre_pr_check.py",),
    "tools/check_delivery.py": ("verification/python/test_ci_scope_and_parallel.py",),
    "tools/check_prod_env.py": ("verification/python/test_check_prod_env.py",),
    "tools/dev_init.py": ("verification/python/test_dev_init.py",),
    "tools/backup_market.py": ("verification/python/test_backup_and_restore_dr.py",),
    "tools/restore_verify.py": ("verification/python/test_backup_and_restore_dr.py",),
    "tools/ci_scope.py": ("verification/python/test_ci_scope_and_parallel.py",),
    "tools/run_python_tests_parallel.py": ("verification/python/test_ci_scope_and_parallel.py",),
    ".github/workflows/quality-gate.yml": ("verification/python/test_docker_smoke.py", "verification/python/test_ci_scope_and_parallel.py"),
    ".github/workflows/pr-governance.yml": ("verification/python/test_docker_smoke.py",),
    ".github/workflows/security-gate.yml": ("verification/python/test_ci_scope_and_parallel.py",),
    ".github/workflows/nightly-chaos-and-dr.yml": ("verification/python/test_ci_scope_and_parallel.py",),
}


@dataclasses.dataclass(frozen=True)
class ChangeScope:
    java: bool = False
    api_or_contract: bool = False
    frontend: bool = False
    mini_program: bool = False
    python_or_git: bool = False
    docs_or_migration: bool = False
    java_modules: tuple[str, ...] = ()
    python_test_files: tuple[str, ...] = ()


@dataclasses.dataclass(frozen=True)
class GateStep:
    name: str
    command: tuple[str, ...]
    fix_hint: str
    advisory: bool = False
    depends_on: tuple[str, ...] = ()


@dataclasses.dataclass(frozen=True)
class StepResult:
    name: str
    status: str  # PASS | WARN | FAIL | SKIP
    elapsed: float
    returncode: int = 0
    output: str = ""
    fix_hint: str = ""


def normalize_path(raw: str) -> str:
    norm = raw.strip().replace("\\", "/")
    while norm.startswith("./"):
        norm = norm[2:]
    return norm.lstrip("/")


def classify_changes(paths: Sequence[str]) -> ChangeScope:
    java = False
    api_or_contract = False
    frontend = False
    admin_web = False
    mini_program_touched = False
    python_or_git = False
    docs_or_migration = False
    touched_modules: set[str] = set()
    targeted_py_tests: set[str] = set()
    broad_python_change = False

    for raw in paths:
        p = normalize_path(raw)
        if not p:
            continue
        if p.startswith("market-") or p == "pom.xml":
            java = True
            for mod in MAVEN_MODULES:
                if p == mod or p.startswith(f"{mod}/"):
                    touched_modules.add(mod)
        if (
            p.startswith("market-api/")
            or p.startswith("market-trigger/")
            or p in GENERATED_API_DOCS
            or p == "tools/generate_client_contracts.py"
        ):
            api_or_contract = True
        if p.startswith("clients/mini-program/"):
            frontend = True
            mini_program_touched = True
        elif p.startswith("clients/") or p in GENERATED_API_DOCS:
            frontend = True
            admin_web = True
        if p in TOOL_TO_PYTHON_TESTS:
            python_or_git = True
            targeted_py_tests.update(TOOL_TO_PYTHON_TESTS[p])
        elif (
            p.startswith("tools/")
            or p.startswith(".githooks/")
            or p.startswith(".github/")
            or p.startswith("verification/python/")
            or p.startswith("db/migration-v2/")
            or p == "db/migration.lock.json"
        ):
            python_or_git = True
            if p.startswith("verification/python/test_") and p.endswith(".py"):
                targeted_py_tests.add(p)
            else:
                broad_python_change = True
        if p.startswith("docs/") or p == "AGENTS.md" or p.startswith("db/migration-v2/") or p == "db/migration.lock.json":
            docs_or_migration = True

    ordered_modules = tuple(m for m in MAVEN_MODULES if m in touched_modules)
    ordered_py_tests = () if broad_python_change else tuple(sorted(targeted_py_tests))

    return ChangeScope(
        java=java,
        api_or_contract=api_or_contract,
        frontend=frontend,
        mini_program=mini_program_touched and not admin_web,
        python_or_git=python_or_git,
        docs_or_migration=docs_or_migration,
        java_modules=ordered_modules,
        python_test_files=ordered_py_tests,
    )


def _discover_mp_tests(cwd: pathlib.Path) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Discover all Node (.test.mjs) and Vitest (.test.ts/.tsx) suites covering mini-program."""
    tests_dir = cwd / "clients" / "admin-web" / "tests"
    if not tests_dir.is_dir():
        return (), ()
    node_tests: list[str] = []
    vitest_tests: list[str] = []
    for path in sorted(tests_dir.iterdir()):
        if not path.is_file() or not path.name.endswith((".test.mjs", ".test.ts", ".test.tsx")):
            continue
        matched = "mp-" in path.name or "-mp." in path.name
        if not matched:
            try:
                text = path.read_text(encoding="utf-8", errors="ignore").lower()
                matched = "mini-program" in text or "mini_program" in text
            except OSError:
                continue
        if matched:
            (node_tests if path.name.endswith(".test.mjs") else vitest_tests).append(f"tests/{path.name}")
    return tuple(node_tests), tuple(vitest_tests)


def _resolve_tool(name: str, env: dict[str, str] | None = None) -> str:
    hit = shutil.which(name)
    if hit:
        return hit
    if name == "mvn":
        environ = env if env is not None else os.environ
        candidates = ("mvn.cmd", "mvn.bat", "mvn") if os.name == "nt" else ("mvn", "mvn.cmd", "mvn.bat")
        for home_var in ("MAVEN_HOME", "M2_HOME"):
            home = environ.get(home_var)
            if not home:
                continue
            bin_dir = pathlib.Path(home) / "bin"
            for candidate in candidates:
                exe = bin_dir / candidate
                if exe.is_file():
                    return str(exe)
    return name


def _build_l1_plan(
    scope: ChangeScope,
    *,
    run_all: bool,
    skip_maven: bool,
    has_fe_node_modules: bool,
    py: str,
    mvn: str,
    npm: str,
) -> list[GateStep]:
    """Build ultra-fast inner-loop (L1) checks scoped strictly to touched slices."""
    steps: list[GateStep] = [
        GateStep(
            name="worktree-overlap",
            command=(py, "tools/worktree.py", "overlap"),
            fix_hint="Resolve overlapping edits across active worktrees before pushing.",
            advisory=True,
        )
    ]

    if (run_all or scope.java) and not skip_maven:
        pl_args = ("-pl", ",".join(scope.java_modules)) if scope.java_modules else ()
        steps.append(
            GateStep(
                name="spotless-l1-check",
                command=(mvn, "-B", "-ntp", *pl_args, "spotless:check"),
                fix_hint="Run `mvn -B -ntp spotless:apply` to fix Java formatting.",
            )
        )
        compile_pl = ("-pl", ",".join(scope.java_modules), "-am") if scope.java_modules else ()
        steps.append(
            GateStep(
                name="maven-l1-compile",
                command=(mvn, "-B", "-ntp", *compile_pl, "test-compile"),
                fix_hint="Fix Java compilation errors in touched modules before running L2.",
                depends_on=("spotless-l1-check",),
            )
        )

    if run_all or scope.frontend:
        fe_deps: tuple[str, ...] = ()
        if not has_fe_node_modules:
            steps.append(
                GateStep(
                    name="fe-install",
                    command=(py, "tools/build_console.py", "--install-only"),
                    fix_hint="Install admin-web dependencies via `python tools/build_console.py --install-only`.",
                )
            )
            fe_deps = ("fe-install",)
        if not (scope.mini_program and not run_all):
            steps.append(
                GateStep(
                    name="fe-l1-lint",
                    command=(npm, "--prefix", "clients/admin-web", "run", "lint"),
                    fix_hint="Fix oxlint warnings/errors in `clients/admin-web/src/`.",
                    depends_on=fe_deps,
                )
            )
            steps.append(
                GateStep(
                    name="fe-l1-arch",
                    command=(npm, "--prefix", "clients/admin-web", "run", "test:arch"),
                    fix_hint="Fix frontend architecture boundary violations.",
                    depends_on=fe_deps,
                )
            )
        steps.append(
            GateStep(
                name="fe-l1-mp-checkjs",
                command=(npm, "--prefix", "clients/admin-web", "run", "test:mp-checkjs"),
                fix_hint="Fix mini-program JS type check errors.",
                depends_on=fe_deps,
            )
        )

    if run_all or scope.python_or_git:
        if scope.python_test_files and not run_all:
            py_cmd = (py, "-m", "unittest", "-v", *scope.python_test_files)
        else:
            py_cmd = (py, "-m", "unittest", "discover", "-s", "verification/python", "-p", "test_*.py", "-v")
        steps.append(
            GateStep(
                name="python-l1-tests",
                command=py_cmd,
                fix_hint="Fix failing targeted Python governance/tooling unit tests.",
            )
        )

    return steps


def build_plan(
    scope: ChangeScope,
    *,
    run_all: bool = False,
    full: bool = False,
    tier: str = "l2",
    skip_maven: bool = False,
    has_fe_node_modules: bool = True,
    base_ref: str | None = "origin/main",
    cwd: pathlib.Path | None = None,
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

    effective_tier = "l3" if full else tier.lower()
    if effective_tier not in {"l1", "l2", "l3"}:
        raise ValueError(f"Unsupported verification tier: {tier!r} (expected l1, l2, or l3)")

    if effective_tier == "l1":
        return _build_l1_plan(
            scope,
            run_all=run_all,
            skip_maven=skip_maven,
            has_fe_node_modules=has_fe_node_modules,
            py=py,
            mvn=mvn,
            npm=npm,
        )

    is_l3 = effective_tier == "l3"
    want_all = run_all or is_l3
    steps: list[GateStep] = []
    scheduled: set[str] = set()

    def add(step: GateStep) -> None:
        steps.append(step)
        scheduled.add(step.name)

    add(
        GateStep(
            name="worktree-overlap",
            command=(py, "tools/worktree.py", "overlap"),
            fix_hint="Resolve overlapping edits across active worktrees before pushing.",
            advisory=True,
        )
    )

    if (want_all or scope.java) and not skip_maven:
        add(
            GateStep(
                name="spotless-check",
                command=(mvn, "-B", "-ntp", "spotless:check"),
                fix_hint="Run `mvn -B -ntp spotless:apply` to fix Java formatting.",
            )
        )

    if (want_all or scope.java or scope.api_or_contract) and not skip_maven:
        verify_deps = ("spotless-check",) if "spotless-check" in scheduled else ()
        add(
            GateStep(
                name="verify-contracts",
                command=(
                    mvn,
                    "-B",
                    "-ntp",
                    "-pl",
                    "market-app",
                    "-am",
                    "-Dsurefire.failIfNoSpecifiedTests=false",
                    "-Dtest=OpenApiExportRunnerTest",
                    "test",
                ),
                fix_hint=(
                    "Run `mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false "
                    "-Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test`."
                ),
                depends_on=verify_deps,
            )
        )
        add(
            GateStep(
                name="generated-zero-drift",
                command=(git_exe, "diff", "--exit-code", "--", *TRACKED_GENERATED_ARTIFACTS),
                fix_hint="Stage and commit regenerated OpenAPI/contract artifacts.",
                depends_on=("verify-contracts",),
            )
        )

    needs_fe_deps = want_all or scope.frontend
    fe_install_deps: tuple[str, ...] = ()
    if needs_fe_deps and not has_fe_node_modules:
        add(
            GateStep(
                name="fe-install",
                command=(py, "tools/build_console.py", "--install-only"),
                fix_hint="Install admin-web dependencies via `python tools/build_console.py --install-only` in this fresh worktree.",
            )
        )
        fe_install_deps = ("fe-install",)

    if want_all or scope.python_or_git:
        add(
            GateStep(
                name="python-tests",
                command=(py, "tools/run_python_tests_parallel.py"),
                fix_hint="Fix failing Python governance/tooling unit tests under `verification/python/`.",
                depends_on=fe_install_deps,
            )
        )

    if want_all or scope.frontend:
        # `verify-contracts` runs without `-Dmarket.export.openapi=true` (strictly read-only),
        # so frontend build/tests only depend on `fe-install` and run concurrently with Maven.
        if scope.mini_program and not want_all:
            mp_node_tests, mp_vitest_tests = _discover_mp_tests(cwd or ROOT)
            node_cmd = (
                (node, "--test", "--test-concurrency=4", *(f"clients/admin-web/{t}" for t in mp_node_tests))
                if mp_node_tests else (npm, "--prefix", "clients/admin-web", "run", "test:unit")
            )
            add(GateStep("mp-checkjs", (npm, "--prefix", "clients/admin-web", "run", "test:mp-checkjs"),
                         "Fix mini-program JS type check errors.", depends_on=fe_install_deps))
            add(GateStep("mp-unit-tests", node_cmd,
                         "Fix failing mini-program Node unit tests in `clients/admin-web/tests/`.", depends_on=fe_install_deps))
            add(GateStep("mp-vitest", (npm, "--prefix", "clients/admin-web", "run", "test:vitest", "--", "--maxWorkers=4", *mp_vitest_tests),
                         "Fix failing mini-program Vitest tests in `clients/admin-web/tests/`.", depends_on=fe_install_deps))
        else:
            for name, cmd, hint in (
                ("fe-build", (py, "tools/build_console.py", "--skip-install"), "Fix lint/TypeScript/Vite build errors in `clients/admin-web/`."),
                ("fe-arch", (npm, "--prefix", "clients/admin-web", "run", "test:arch"), "Fix frontend architecture boundary violations."),
                ("fe-mp-checkjs", (npm, "--prefix", "clients/admin-web", "run", "test:mp-checkjs"), "Fix mini-program JS type check errors."),
                ("fe-unit", (npm, "--prefix", "clients/admin-web", "run", "test:unit"), "Fix failing Node unit tests in `clients/admin-web/tests/`."),
                ("fe-gates-and-parity", (npm, "--prefix", "clients/admin-web", "run", "test:vitest", "--", "--maxWorkers=4"), "Fix failing Vitest tests in `clients/admin-web/tests/`."),
            ):
                add(GateStep(name, cmd, hint, depends_on=fe_install_deps))

    if (want_all or scope.java) and not skip_maven:
        mvn_goal = ("clean", "verify") if is_l3 else ("test",)
        mvn_deps = tuple(d for d in ("spotless-check", "verify-contracts", "fe-build") if d in scheduled)
        add(
            GateStep(
                name="maven-verify" if is_l3 else "maven-test",
                command=(mvn, "-B", "-ntp", *mvn_goal),
                fix_hint="Fix failing Maven compilation, Surefire unit tests, or ArchitectureTest violations.",
                depends_on=mvn_deps,
            )
        )

    if is_l3:
        http_deps = tuple(
            d for d in ("verify-contracts", "fe-build", "maven-verify") if d in scheduled
        )
        add(
            GateStep(
                name="http-acceptance",
                command=(py, "tools/http_acceptance.py", "--spawn"),
                fix_hint="Inspect HTTP host acceptance failures in `verification/results/`.",
                depends_on=http_deps,
            )
        )

    delivery_deps = tuple(
        d
        for d in (
            "fe-install",
            "verify-contracts",
            "fe-build",
            "spotless-check",
            "maven-test",
            "maven-verify",
            "http-acceptance",
        )
        if d in scheduled
    )
    add(
        GateStep(
            name="delivery-and-migration-lock",
            command=(py, "tools/check_delivery.py"),
            fix_hint="Fix failed delivery checks (V1-V5 migration lock, Java naming audit, response coverage, or API docs).",
            depends_on=delivery_deps,
        )
    )

    return steps


def collect_changed_files(cwd: pathlib.Path, base_ref: str) -> list[str]:
    found: set[str] = set()
    commands = [
        ["git", "-c", "core.quotepath=false", "diff", "--name-only", f"{base_ref}...HEAD"],
        ["git", "-c", "core.quotepath=false", "diff", "--name-only"],
        ["git", "-c", "core.quotepath=false", "diff", "--cached", "--name-only"],
        ["git", "-c", "core.quotepath=false", "ls-files", "--others", "--exclude-standard"],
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


def _run_one_step(step: GateStep, cwd: pathlib.Path, *, capture: bool) -> StepResult:
    t0 = time.monotonic()
    try:
        if capture:
            proc = subprocess.run(
                list(step.command),
                cwd=cwd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            output = proc.stdout or ""
        else:
            proc = subprocess.run(list(step.command), cwd=cwd)
            output = ""
        rc = proc.returncode
    except OSError as exc:
        output = f"Failed to launch `{step.command[0]}`: {exc}"
        rc = 127
    elapsed = time.monotonic() - t0
    if rc != 0:
        status = "WARN" if step.advisory else "FAIL"
        return StepResult(
            name=step.name,
            status=status,
            elapsed=elapsed,
            returncode=rc,
            output=output,
            fix_hint=step.fix_hint,
        )
    return StepResult(name=step.name, status="PASS", elapsed=elapsed, returncode=0, output=output, fix_hint=step.fix_hint)


def execute_plan(plan: Sequence[GateStep], cwd: pathlib.Path, *, jobs: int = 1) -> tuple[int, list[StepResult], float]:
    """Execute planned steps serially (`jobs<=1`) or as a dependency-respecting parallel DAG (`jobs>1`)."""
    t_wall0 = time.monotonic()
    if jobs <= 1 or len(plan) <= 1:
        results: list[StepResult] = []
        for step in plan:
            print(f"\n[pre-pr RUN ] {step.name} -> {' '.join(step.command)}")
            res = _run_one_step(step, cwd, capture=False)
            results.append(res)
            if res.status == "FAIL":
                print(f"[pre-pr FAIL] {step.name} exited {res.returncode} ({res.elapsed:.1f}s)", file=sys.stderr)
                print(f"[pre-pr HINT] {step.fix_hint}", file=sys.stderr)
                return res.returncode, results, time.monotonic() - t_wall0
            if res.status == "WARN":
                print(f"[pre-pr WARN] {step.name} exited {res.returncode} ({res.elapsed:.1f}s) — {step.fix_hint}", file=sys.stderr)
            else:
                print(f"[pre-pr PASS] {step.name} ({res.elapsed:.1f}s)")
        return 0, results, time.monotonic() - t_wall0

    known_names = {s.name for s in plan}
    pending: dict[str, GateStep] = {s.name: s for s in plan}
    completed: dict[str, StepResult] = {}
    ordered_results: list[StepResult] = []
    running: dict[Future[StepResult], GateStep] = {}
    first_fail_rc = 0

    with ThreadPoolExecutor(max_workers=min(jobs, len(plan))) as pool:
        while pending or running:
            # Schedule all ready steps unless a blocking failure already happened.
            if first_fail_rc == 0:
                ready = [
                    step
                    for step in plan
                    if step.name in pending
                    and all(
                        (dep not in known_names) or (dep in completed and completed[dep].status in {"PASS", "WARN"})
                        for dep in step.depends_on
                    )
                ]
                for step in ready:
                    del pending[step.name]
                    print(f"[pre-pr RUN ] {step.name} -> {' '.join(step.command)}", flush=True)
                    running[pool.submit(_run_one_step, step, cwd, capture=True)] = step

            if not running:
                # Remaining pending steps are blocked either by a prior failure or a dependency cycle.
                blocked_names = [step.name for step in plan if step.name in pending]
                if first_fail_rc == 0 and blocked_names:
                    first_fail_rc = 1
                    print(
                        f"[pre-pr FAIL] unresolvable/cyclic step dependencies blocked execution: {', '.join(blocked_names)}",
                        file=sys.stderr,
                    )
                for step in plan:
                    if step.name in pending:
                        res = StepResult(name=step.name, status="SKIP", elapsed=0.0, returncode=0, fix_hint=step.fix_hint)
                        completed[step.name] = res
                        ordered_results.append(res)
                pending.clear()
                break

            done, _ = wait(list(running.keys()), return_when=FIRST_COMPLETED)
            for fut in done:
                step = running.pop(fut)
                res = fut.result()
                completed[step.name] = res
                ordered_results.append(res)
                if res.status == "FAIL":
                    if first_fail_rc == 0:
                        first_fail_rc = res.returncode or 1
                    print(f"\n[pre-pr FAIL] {step.name} exited {res.returncode} ({res.elapsed:.1f}s)", file=sys.stderr)
                    if res.output.strip():
                        print(res.output.rstrip(), file=sys.stderr)
                    print(f"[pre-pr HINT] {step.fix_hint}", file=sys.stderr)
                elif res.status == "WARN":
                    print(f"[pre-pr WARN] {step.name} exited {res.returncode} ({res.elapsed:.1f}s) — {step.fix_hint}", file=sys.stderr)
                else:
                    print(f"[pre-pr PASS] {step.name} ({res.elapsed:.1f}s)", flush=True)

    return first_fail_rc, ordered_results, time.monotonic() - t_wall0


def _print_summary(results: Sequence[StepResult], wall_secs: float) -> None:
    cumulative = sum(r.elapsed for r in results)
    speedup = (cumulative / wall_secs) if wall_secs > 0.05 else 1.0
    print("\n=== pre-pr summary ===")
    for res in results:
        print(f"  {res.status:4s}  {res.elapsed:6.1f}s  {res.name}")
    print(f"  TOTAL wall={wall_secs:.1f}s (cumulative={cumulative:.1f}s, speedup={speedup:.2f}x)")


def main(argv: Sequence[str] | None = None) -> int:
    default_jobs = min(4, max(1, os.cpu_count() or 2))
    parser = argparse.ArgumentParser(description="Run local pre-PR fast gates mirroring GitHub Actions CI.")
    parser.add_argument("--base", default="origin/main", help="Git base ref for changed-file detection (default: origin/main)")
    parser.add_argument(
        "--tier",
        choices=("l1", "l2", "l3"),
        default="l2",
        help="Verification funnel tier: l1 (<=15s inner loop), l2 (PR mirror, default), l3 (full pre-merge)",
    )
    parser.add_argument("--all", action="store_true", dest="run_all", help="Run all fast local CI mirror gates regardless of diff scope")
    parser.add_argument("--full", action="store_true", help="Alias for `--tier l3` (`mvn clean verify` + `http_acceptance.py --spawn`)")
    parser.add_argument("--skip-maven", action="store_true", help="Skip Maven spotless/test steps")
    parser.add_argument(
        "-j",
        "--jobs",
        type=int,
        default=default_jobs,
        help=f"Max concurrent independent gate steps (default: {default_jobs}; use 1 for serial)",
    )
    parser.add_argument("--dry-run", action="store_true", help="Print detected scope and planned steps without running commands")
    parser.add_argument("--json-summary", default="", help="Optional path to write machine-readable gate summary JSON")
    parser.add_argument("--cwd", default=str(ROOT), help="Repository/worktree directory (default: script repo root)")
    args = parser.parse_args(argv)

    tools_dir = str(pathlib.Path(__file__).resolve().parent)
    if tools_dir not in sys.path:
        sys.path.insert(0, tools_dir)
    from build_console import _node_modules_fresh

    cwd = pathlib.Path(args.cwd).resolve()
    changed = collect_changed_files(cwd, args.base)
    scope = classify_changes(changed)
    has_fe_node_modules = _node_modules_fresh(cwd / "clients" / "admin-web")
    effective_tier = "l3" if args.full else args.tier
    plan = build_plan(
        scope,
        run_all=args.run_all,
        full=args.full,
        tier=effective_tier,
        skip_maven=args.skip_maven,
        has_fe_node_modules=has_fe_node_modules,
        base_ref=args.base,
        cwd=cwd,
    )

    print(f"[pre-pr] cwd={cwd}")
    print(f"[pre-pr] tier={effective_tier} jobs={args.jobs} base={args.base} changed_files={len(changed)} scope={scope}")
    if args.dry_run:
        for idx, step in enumerate(plan, 1):
            deps = f" [after: {', '.join(step.depends_on)}]" if step.depends_on else ""
            print(f"  {idx:2d}. {step.name}{deps}: {' '.join(step.command)}")
        return 0

    ok_hooks, hook_msg = check_githooks_lf(cwd)
    if not ok_hooks:
        print(f"[pre-pr FAIL] githooks-lf: {hook_msg}", file=sys.stderr)
        print("[pre-pr HINT] Convert .githooks/* to LF line endings before pushing.", file=sys.stderr)
        return 1
    print(f"[pre-pr PASS] githooks-lf ({hook_msg})")

    rc, results, wall_secs = execute_plan(plan, cwd, jobs=max(1, args.jobs))
    _print_summary(results, wall_secs)

    if args.json_summary:
        out_path = pathlib.Path(args.json_summary)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(
            json.dumps(
                {
                    "ok": rc == 0,
                    "tier": effective_tier,
                    "jobs": max(1, args.jobs),
                    "wall_seconds": round(wall_secs, 3),
                    "cumulative_seconds": round(sum(r.elapsed for r in results), 3),
                    "changed_files": changed,
                    "steps": [
                        {"name": r.name, "status": r.status, "elapsed_seconds": round(r.elapsed, 3), "returncode": r.returncode}
                        for r in results
                    ],
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )

    return rc


if __name__ == "__main__":
    raise SystemExit(main())
