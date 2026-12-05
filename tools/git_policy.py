#!/usr/bin/env python3
"""Single-source Git and PR collaboration policy engine.

Shared by local `.githooks/*` (via `git config core.hooksPath .githooks`) and
GitHub Actions `.github/workflows/pr-governance.yml` so local checks and remote
CI enforce identical rules without duplicated shell/YAML logic.
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import subprocess
import sys
from typing import Iterable, Sequence

ALLOWED_COMMIT_TYPES = (
    "feat",
    "fix",
    "test",
    "docs",
    "refactor",
    "chore",
    "perf",
    "ci",
    "revert",
)

ALLOWED_BRANCH_PREFIXES = (
    "feat",
    "feature",
    "fix",
    "test",
    "docs",
    "refactor",
    "chore",
    "perf",
    "ci",
    "revert",
    "audit",
    "bench",
    "verify",
    "integration",
)

BANNED_SUBJECTS = frozenset(
    {
        "update",
        "updates",
        "change",
        "changes",
        "fix",
        "fix bug",
        "bugfix",
        "final",
        "wip",
        "test",
        "tmp",
        "temp",
        "misc",
        "cleanup",
        "asdf",
    }
)

COMMIT_HEADER_RE = re.compile(
    rf"^(?P<type>{'|'.join(ALLOWED_COMMIT_TYPES)})"
    r"(?:\((?P<scope>[a-z0-9][a-z0-9._/-]{0,39})\))?"
    r"(?P<breaking>!)?: "
    r"(?P<summary>.+)$"
)

BRANCH_NAME_RE = re.compile(
    rf"^(?P<prefix>{'|'.join(ALLOWED_BRANCH_PREFIXES)})/"
    r"(?P<slug>[a-z0-9][a-z0-9._/-]{1,78})$"
)

FORBIDDEN_PATH_PREFIXES = (
    "runtime-data/",
    "verification/results/",
    "clients/admin-web/dist/",
    "market-app/src/main/resources/static/console/",
    "target/",
    ".build/",
)

FORBIDDEN_EXTENSIONS = (".pem", ".key", ".p12", ".pfx", ".jks", ".enc", ".tmp", ".bak")

FORBIDDEN_BASENAMES = frozenset(
    {
        ".DS_Store",
        "demo-accounts.json",
        "demo-bootstrap.json",
        "wechat-accounts.json",
        "project.private.config.json",
    }
)

HIGH_RISK_PREFIXES = (
    "db/migration/",
    "market-app/src/main/flyway/",
    "market-domain/src/main/java/",
    "market-case/src/main/java/com/yifulu/market/cases/ReadAccessPolicy.java",
    "market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java",
    "market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java",
    ".github/workflows/",
)

SHARED_HOTSPOT_FILES = frozenset(
    {
        "clients/admin-web/package.json",
        "clients/admin-web/package-lock.json",
        "clients/admin-web/src/storefront.css",
        "clients/admin-web/src/pages/storefront/BuyerCenterView.tsx",
        "clients/admin-web/src/pages/storefront/StorefrontApp.tsx",
        "clients/admin-web/src/domain/errorCatalog.ts",
        "clients/admin-web/scripts/verify-fe-architecture.mjs",
        "clients/admin-web/src/services/api.ts",
        "docs/api/openapi.json",
        "docs/api/command-registry.json",
        "tools/readability-ratchet.json",
        "pom.xml",
    }
)

GENERATED_OR_EXCLUDED_BUDGET_PREFIXES = (
    "docs/api/openapi.json",
    "docs/api/command-registry.json",
    "clients/admin-web/src/generated/",
    "clients/mini-program/generated/",
    "tools/legacy-operator/contracts.js",
    "db/migration/",
    "clients/admin-web/package-lock.json",
)

MANUAL_SOURCE_LINE_BUDGET = 600
RECOMMENDED_HEADER_MAX = 72
HARD_HEADER_MAX = 100
CJK_RE = re.compile(r"[\u4e00-\u9fff]")
HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
MIN_PR_BODY_CJK_CHARS = 10


def run_git(args: Sequence[str], cwd: pathlib.Path | None = None, check: bool = True) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=str(cwd) if cwd else None,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if check and proc.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed ({proc.returncode}): {proc.stderr.strip()}")
    return proc


def normalize_repo_path(raw: str) -> str:
    norm = raw.strip().replace("\\", "/")
    while norm.startswith("./"):
        norm = norm[2:]
    return norm.lstrip("/")


def is_forbidden_path(path_str: str) -> str | None:
    norm = normalize_repo_path(path_str)
    if not norm:
        return None
    for prefix in FORBIDDEN_PATH_PREFIXES:
        if norm.startswith(prefix):
            return f"forbidden runtime/build artifact directory ({prefix})"
    base = norm.rsplit("/", 1)[-1]
    if base in FORBIDDEN_BASENAMES:
        return f"forbidden local/secret file ({base})"
    if base == ".env" or (base.startswith(".env.") and ".example" not in base):
        return f"forbidden environment secret file ({base})"
    lower = base.lower()
    for ext in FORBIDDEN_EXTENSIONS:
        if lower.endswith(ext):
            return f"forbidden secret/temp extension ({ext})"
    return None


def validate_branch_name(branch: str, allow_main: bool = False) -> list[str]:
    errors: list[str] = []
    name = branch.strip()
    if not name or name == "HEAD":
        return errors
    if name == "main":
        if not allow_main:
            errors.append(
                "direct work on `main` is blocked by tools/git_policy.py; "
                "create an isolated worktree branch with `python tools/worktree.py new <type>/<slug>`"
            )
        return errors
    if not BRANCH_NAME_RE.match(name) or ".." in name or name.endswith("/") or "//" in name:
        errors.append(
            f"branch `{name}` does not match `<type>/<slug>` "
            f"(allowed prefixes: {', '.join(ALLOWED_BRANCH_PREFIXES)}; lowercase a-z/0-9/._-)"
        )
    return errors


def validate_commit_subject(
    subject: str, *, allow_git_generated: bool = True, require_chinese: bool = False
) -> tuple[list[str], list[str]]:
    """Return (errors, warnings) for a commit or PR subject line."""
    errors: list[str] = []
    warnings: list[str] = []
    line = subject.strip()
    if not line:
        return (["commit/PR subject line must not be empty"], warnings)

    if allow_git_generated and (
        line.startswith("Merge ")
        or line.startswith("Revert \"")
        or line.startswith("fixup! ")
        or line.startswith("squash! ")
    ):
        return (errors, warnings)

    match = COMMIT_HEADER_RE.match(line)
    if not match:
        errors.append(
            f"subject `{line}` must follow `type(scope): concise summary` "
            f"(allowed types: {', '.join(ALLOWED_COMMIT_TYPES)})"
        )
        return (errors, warnings)

    summary = match.group("summary").strip()
    if summary.lower() in BANNED_SUBJECTS or len(summary) < 4:
        errors.append(
            f"summary `{summary}` is too vague or banned; describe the concrete change intent"
        )
    elif require_chinese and not CJK_RE.search(summary):
        errors.append(
            f"PR title summary `{summary}` must use Chinese (e.g. `fix(order): 修复购物车数量同步 (#126)`)"
        )

    if len(line) > HARD_HEADER_MAX:
        errors.append(f"subject length {len(line)} exceeds hard limit of {HARD_HEADER_MAX} chars")
    elif len(line) > RECOMMENDED_HEADER_MAX:
        warnings.append(f"subject length {len(line)} exceeds recommended {RECOMMENDED_HEADER_MAX} chars")

    return (errors, warnings)


def validate_pr_body(body: str) -> list[str]:
    """Validate that a PR description is non-empty and written in Chinese."""
    cleaned = HTML_COMMENT_RE.sub("", body or "").strip()
    if not cleaned:
        return ["PR description body must not be empty; fill out `.github/pull_request_template.md` in Chinese"]
    cjk_count = len(CJK_RE.findall(cleaned))
    if cjk_count < MIN_PR_BODY_CJK_CHARS:
        return [
            f"PR description body must be written in Chinese (>= {MIN_PR_BODY_CJK_CHARS} Chinese chars, got {cjk_count}); "
            "follow `.github/pull_request_template.md`"
        ]
    return []


def validate_paths(paths: Iterable[str]) -> list[str]:
    violations: list[str] = []
    for raw in paths:
        norm = normalize_repo_path(raw)
        reason = is_forbidden_path(norm)
        if reason:
            violations.append(f"{norm}: {reason}")
    return violations


def classify_changed_files(paths: Iterable[str]) -> dict[str, list[str]]:
    high_risk: list[str] = []
    hotspots: list[str] = []
    generated: list[str] = []
    for raw in paths:
        norm = normalize_repo_path(raw)
        if not norm:
            continue
        if any(norm == p or norm.startswith(p) for p in HIGH_RISK_PREFIXES):
            high_risk.append(norm)
        if norm in SHARED_HOTSPOT_FILES:
            hotspots.append(norm)
        if any(norm == p or norm.startswith(p) for p in GENERATED_OR_EXCLUDED_BUDGET_PREFIXES):
            generated.append(norm)
    return {
        "high_risk": sorted(set(high_risk)),
        "hotspots": sorted(set(hotspots)),
        "generated": sorted(set(generated)),
    }


def is_budget_excluded(path_str: str) -> bool:
    norm = normalize_repo_path(path_str)
    if any(norm == p or norm.startswith(p) for p in GENERATED_OR_EXCLUDED_BUDGET_PREFIXES):
        return True
    lower = norm.lower()
    return lower.endswith((".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".pdf", ".ico"))


def compute_numstat_budget(numstat_output: str) -> tuple[int, int]:
    """Return (manual_changed_lines, total_changed_lines) from `git diff --numstat`."""
    manual = 0
    total = 0
    for row in numstat_output.splitlines():
        parts = row.split("\t")
        if len(parts) < 3:
            continue
        added_s, deleted_s, path_str = parts[0], parts[1], parts[-1]
        if added_s == "-" or deleted_s == "-":
            continue
        delta = int(added_s) + int(deleted_s)
        total += delta
        if not is_budget_excluded(path_str):
            manual += delta
    return (manual, total)


def is_primary_worktree(cwd: pathlib.Path) -> tuple[bool, int]:
    """Return (is_primary_checkout, total_worktree_count)."""
    top = pathlib.Path(run_git(["rev-parse", "--show-toplevel"], cwd=cwd).stdout.strip()).resolve()
    proc = run_git(["worktree", "list", "--porcelain"], cwd=cwd)
    worktrees = [
        pathlib.Path(line[len("worktree ") :].strip()).resolve()
        for line in proc.stdout.splitlines()
        if line.startswith("worktree ")
    ]
    if not worktrees:
        return (True, 1)
    return (top == worktrees[0], len(worktrees))


def cmd_pre_commit(args: argparse.Namespace) -> int:
    cwd = pathlib.Path(args.cwd).resolve()
    allow_main = os.environ.get("ALLOW_MAIN_COMMIT") == "1"
    branch = run_git(["symbolic-ref", "--short", "HEAD"], cwd=cwd, check=False).stdout.strip()
    errors: list[str] = []
    warnings: list[str] = []

    if branch == "main":
        errors.extend(validate_branch_name(branch, allow_main=allow_main))
    elif branch:
        # Warn rather than hard-block legacy non-standard branch names during local commit,
        # while PR governance enforces strict naming on new PRs.
        branch_issues = validate_branch_name(branch, allow_main=allow_main)
        warnings.extend(branch_issues)

    staged = run_git(["diff", "--cached", "--name-only", "--diff-filter=ACMR"], cwd=cwd).stdout.splitlines()
    errors.extend(validate_paths(staged))

    try:
        is_primary, wt_count = is_primary_worktree(cwd)
        if is_primary and branch and branch != "main" and wt_count > 1:
            warnings.append(
                "committing on a feature branch inside the primary checkout while other worktrees exist; "
                "prefer keeping primary checkout on `main` and using `python tools/worktree.py new`"
            )
    except RuntimeError:
        pass

    for warn in warnings:
        print(f"[git-policy WARN] {warn}", file=sys.stderr)
    if errors:
        for err in errors:
            print(f"[git-policy BLOCK] {err}", file=sys.stderr)
        return 1
    return 0


def cmd_commit_msg(args: argparse.Namespace) -> int:
    msg_file = pathlib.Path(args.file)
    raw_lines = msg_file.read_text(encoding="utf-8", errors="replace").splitlines()
    subject = ""
    for line in raw_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        subject = stripped
        break

    errors, warnings = validate_commit_subject(subject, allow_git_generated=True)
    for warn in warnings:
        print(f"[git-policy WARN] {warn}", file=sys.stderr)
    if errors:
        for err in errors:
            print(f"[git-policy BLOCK] {err}", file=sys.stderr)
        print(
            "[git-policy HINT] Expected format: `type(scope): concise summary` "
            "(e.g. `fix(order): display payment exception notice`)",
            file=sys.stderr,
        )
        return 1
    return 0


def cmd_pre_push(args: argparse.Namespace) -> int:
    allow_main = os.environ.get("ALLOW_MAIN_PUSH") == "1"
    stdin_text = args.stdin_lines if args.stdin_lines is not None else sys.stdin.read()
    errors: list[str] = []
    for raw in stdin_text.splitlines():
        parts = raw.strip().split()
        if len(parts) < 4:
            continue
        local_ref, _local_sha, remote_ref, _remote_sha = parts[:4]
        if remote_ref == "refs/heads/main" and not allow_main:
            if local_ref == "(delete)":
                errors.append("deleting remote `main` is strictly forbidden")
            else:
                errors.append(
                    "direct push to `main` is blocked by tools/git_policy.py; "
                    "push a feature branch and merge via Squash PR (override only in emergency with ALLOW_MAIN_PUSH=1)"
                )
    if errors:
        for err in errors:
            print(f"[git-policy BLOCK] {err}", file=sys.stderr)
        return 1
    return 0


def cmd_check_pr(args: argparse.Namespace) -> int:
    cwd = pathlib.Path(args.cwd).resolve()
    errors: list[str] = []
    warnings: list[str] = []

    title_errors, title_warnings = validate_commit_subject(
        args.title, allow_git_generated=False, require_chinese=not args.allow_non_chinese_title
    )
    errors.extend(title_errors)
    warnings.extend(title_warnings)

    body_checked = False
    body_errors: list[str] = []
    if args.body_env or args.body_file:
        body_checked = True
        if args.body_file:
            body_text = pathlib.Path(args.body_file).read_text(encoding="utf-8", errors="replace")
        else:
            body_text = os.environ.get(args.body_env, "")
        body_errors = validate_pr_body(body_text)
        errors.extend(body_errors)

    if args.head_ref:
        errors.extend(validate_branch_name(args.head_ref, allow_main=False))

    files: list[str] = []
    manual_lines = 0
    total_lines = 0
    if args.base_sha and args.head_sha:
        files_proc = run_git(["diff", "--name-only", "--diff-filter=ACMR", f"{args.base_sha}...{args.head_sha}"], cwd=cwd)
        files = [line for line in files_proc.stdout.splitlines() if line.strip()]
        numstat = run_git(["diff", "--numstat", f"{args.base_sha}...{args.head_sha}"], cwd=cwd).stdout
        manual_lines, total_lines = compute_numstat_budget(numstat)
    elif args.files:
        files = list(args.files)

    errors.extend(validate_paths(files))
    classified = classify_changed_files(files)
    if manual_lines > MANUAL_SOURCE_LINE_BUDGET:
        warnings.append(
            f"manual source diff is {manual_lines} lines (guideline <= {MANUAL_SOURCE_LINE_BUDGET}); "
            "verify whether this PR can be split or explain why atomicity requires keeping it together"
        )

    summary_lines = [
        "### PR Governance Summary",
        "",
        f"- **PR Title**: `{args.title}` ({'PASS' if not title_errors else 'FAIL'})",
    ]
    if body_checked:
        summary_lines.append(f"- **PR Body (Chinese)**: {'PASS' if not body_errors else 'FAIL'}")
    summary_lines.extend([
        f"- **Head Branch**: `{args.head_ref or '(unspecified)'}`",
        f"- **Changed Files**: {len(files)} (manual lines: **{manual_lines}**, total lines: {total_lines})",
    ])
    if classified["high_risk"]:
        summary_lines.append(f"- **High-Risk Areas ({len(classified['high_risk'])})**: " + ", ".join(f"`{p}`" for p in classified["high_risk"][:12]))
    if classified["hotspots"]:
        summary_lines.append(f"- **Shared Hotspot Files ({len(classified['hotspots'])})**: " + ", ".join(f"`{p}`" for p in classified["hotspots"]))
    if warnings:
        summary_lines.append("")
        summary_lines.append("#### Warnings")
        summary_lines.extend(f"- {w}" for w in warnings)
    if errors:
        summary_lines.append("")
        summary_lines.append("#### Blocking Violations")
        summary_lines.extend(f"- {e}" for e in errors)

    summary_md = "\n".join(summary_lines) + "\n"
    if args.summary_file:
        with open(args.summary_file, "a", encoding="utf-8") as fh:
            fh.write(summary_md)

    if args.json:
        print(
            json.dumps(
                {
                    "ok": not errors,
                    "errors": errors,
                    "warnings": warnings,
                    "manual_lines": manual_lines,
                    "total_lines": total_lines,
                    "classified": classified,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        print(summary_md, end="")

    return 1 if errors else 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Git & PR collaboration policy checker")
    parser.add_argument("--cwd", default=".", help="Git repository/worktree directory")
    sub = parser.add_subparsers(dest="command", required=True)

    p_pre = sub.add_parser("pre-commit", help="Run pre-commit policy checks")
    p_pre.set_defaults(func=cmd_pre_commit)

    p_msg = sub.add_parser("commit-msg", help="Validate commit message file")
    p_msg.add_argument("file", help="Path to commit message file")
    p_msg.set_defaults(func=cmd_commit_msg)

    p_push = sub.add_parser("pre-push", help="Validate pushed refs from stdin")
    p_push.add_argument("--stdin-lines", default=None, help="Explicit ref lines for testing")
    p_push.set_defaults(func=cmd_pre_push)

    p_pr = sub.add_parser("check-pr", help="Validate PR title, body, branch name, and changed files")
    p_pr.add_argument("--title", required=True, help="Pull request title")
    p_pr.add_argument("--body-env", default="", help="Environment variable name holding PR body text to validate")
    p_pr.add_argument("--body-file", default="", help="Optional file path holding PR body text to validate")
    p_pr.add_argument("--allow-non-chinese-title", action="store_true", help="Disable Chinese PR title requirement (testing only)")
    p_pr.add_argument("--head-ref", default="", help="PR head branch name")
    p_pr.add_argument("--base-sha", default="", help="Base commit SHA")
    p_pr.add_argument("--head-sha", default="", help="Head commit SHA")
    p_pr.add_argument("--files", nargs="*", default=[], help="Explicit file list when SHA diff unavailable")
    p_pr.add_argument("--summary-file", default="", help="Optional markdown summary output path (e.g. GITHUB_STEP_SUMMARY)")
    p_pr.add_argument("--json", action="store_true", help="Emit JSON result")
    p_pr.set_defaults(func=cmd_check_pr)

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except BrokenPipeError:
        return 0


if __name__ == "__main__":
    sys.exit(main())
