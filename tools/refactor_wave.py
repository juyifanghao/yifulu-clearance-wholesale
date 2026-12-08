#!/usr/bin/env python3
"""High-throughput Wave Refactoring Orchestrator.

Operationalizes 5 zero-quality-loss acceleration disciplines for large refactors:
1. Scope Pruning (`priority`: P0_MUST / P1_NEXT / DEFERRED)
2. Spec-First Gate (every active slice MUST bind executable `acceptance_specs`)
3. Isolated Concurrency (static owner_paths + hotspot disjointness + parallel worktrees)
4. 3-Tier Test Funnel (`verify --tier l1|l2|l3` via `tools/pre_pr_check.py` + scope check)
5. Wave Rollup PR (`rollup` merges conflict-free wave slices into 1 clean PR + Chinese body)
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import dataclasses
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import time
from typing import Any, Sequence

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TOOLS_DIR = pathlib.Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import git_policy  # noqa: E402
import pre_pr_check  # noqa: E402
import worktree  # noqa: E402

VALID_PRIORITIES = frozenset({"P0_MUST", "P1_NEXT", "DEFERRED"})
VALID_TIERS = frozenset({"l1", "l2", "l3"})
TIER_ORDER = {"l1": 1, "l2": 2, "l3": 3}


@dataclasses.dataclass(frozen=True)
class ValidationReport:
    ok: bool
    errors: tuple[str, ...]
    warnings: tuple[str, ...]
    active_slices: int
    deferred_slices: int
    pruned_hours: float
    active_hours: float


def _norm_prefix(raw: str) -> str:
    norm = git_policy.normalize_repo_path(raw)
    return norm.rstrip("/")


def paths_overlap(left: str, right: str) -> bool:
    """Return True when two repo file/directory path rules can match the same file."""
    a = _norm_prefix(left)
    b = _norm_prefix(right)
    if not a or not b:
        return False
    return a == b or a.startswith(b + "/") or b.startswith(a + "/")


def file_matches_owner_paths(file_path: str, owner_paths: Sequence[str]) -> bool:
    norm = _norm_prefix(file_path)
    return any(paths_overlap(norm, owner) for owner in owner_paths)


def load_plan(plan_path: pathlib.Path) -> dict[str, Any]:
    raw = json.loads(plan_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("waves"), list):
        raise ValueError(f"{plan_path}: expected JSON object with a `waves` list")
    return raw


def _select_slices(wave: dict[str, Any], *, include_deferred: bool = False) -> list[dict[str, Any]]:
    slices = wave.get("slices", [])
    if include_deferred:
        return list(slices)
    return [s for s in slices if s.get("priority", "P0_MUST") != "DEFERRED"]


def validate_plan(plan: dict[str, Any], *, include_deferred: bool = False) -> ValidationReport:
    errors: list[str] = []
    warnings: list[str] = []
    seen_wave_ids: set[str] = set()
    seen_slice_ids: set[str] = set()
    seen_branches: set[str] = set()
    active_slices = 0
    deferred_slices = 0
    pruned_hours = 0.0
    active_hours = 0.0

    waves = plan.get("waves", [])
    if not waves:
        errors.append("plan must define at least one wave")

    for wave in waves:
        wave_id = str(wave.get("id", "")).strip()
        if not wave_id:
            errors.append("wave is missing required non-empty `id`")
            continue
        if wave_id in seen_wave_ids:
            errors.append(f"duplicate wave id `{wave_id}`")
        seen_wave_ids.add(wave_id)

        rollup_branch = str(wave.get("rollup_branch", f"refactor/{wave_id}-rollup")).strip()
        rollup_errs = git_policy.validate_branch_name(rollup_branch, allow_main=False)
        for err in rollup_errs:
            errors.append(f"wave `{wave_id}` rollup_branch: {err}")

        rollup_title = str(wave.get("rollup_pr_title", "")).strip()
        if rollup_title:
            title_errs, _ = git_policy.validate_commit_subject(
                rollup_title, allow_git_generated=False, require_chinese=True
            )
            for err in title_errs:
                errors.append(f"wave `{wave_id}` rollup_pr_title: {err}")

        slices = wave.get("slices", [])
        if not isinstance(slices, list) or not slices:
            errors.append(f"wave `{wave_id}` must define a non-empty `slices` list")
            continue

        wave_active: list[dict[str, Any]] = []
        for sl in slices:
            sid = str(sl.get("id", "")).strip()
            if not sid:
                errors.append(f"wave `{wave_id}` contains slice with missing `id`")
                continue
            if sid in seen_slice_ids:
                errors.append(f"duplicate slice id `{sid}`")
            seen_slice_ids.add(sid)

            priority = str(sl.get("priority", "")).strip()
            if priority not in VALID_PRIORITIES:
                errors.append(f"slice `{sid}` has invalid priority `{priority}` (expected one of {sorted(VALID_PRIORITIES)})")
                continue

            est_hours = float(sl.get("estimated_hours", 0.0) or 0.0)
            if priority == "DEFERRED" and not include_deferred:
                deferred_slices += 1
                pruned_hours += est_hours
                continue

            active_slices += 1
            active_hours += est_hours
            wave_active.append(sl)

            branch = str(sl.get("branch", "")).strip()
            branch_errs = git_policy.validate_branch_name(branch, allow_main=False)
            if not branch:
                errors.append(f"slice `{sid}` is missing required `branch`")
            elif branch_errs:
                for err in branch_errs:
                    errors.append(f"slice `{sid}` branch: {err}")
            elif branch in seen_branches:
                errors.append(f"duplicate branch `{branch}` across slices")
            else:
                seen_branches.add(branch)

            # Spec-First enforcement: every active slice MUST bind executable acceptance_specs.
            specs = sl.get("acceptance_specs", [])
            if not isinstance(specs, list) or not specs:
                errors.append(f"slice `{sid}` violates Spec-First gate: missing non-empty `acceptance_specs`")
            else:
                for idx, spec in enumerate(specs):
                    if not isinstance(spec, dict):
                        errors.append(f"slice `{sid}` acceptance_specs[{idx}] must be an object")
                        continue
                    spec_id = str(spec.get("id", "")).strip()
                    tier = str(spec.get("tier", "l1")).strip().lower()
                    cmd = spec.get("command")
                    if not spec_id:
                        errors.append(f"slice `{sid}` acceptance_specs[{idx}] missing `id`")
                    if tier not in VALID_TIERS:
                        errors.append(f"slice `{sid}` spec `{spec_id}` has invalid tier `{tier}`")
                    if not isinstance(cmd, list) or not cmd or not all(isinstance(x, str) and x.strip() for x in cmd):
                        errors.append(f"slice `{sid}` spec `{spec_id}` must provide non-empty string list `command`")

            # Scope ownership enforcement: every active slice MUST declare owner_paths.
            owners = sl.get("owner_paths", [])
            if not isinstance(owners, list) or not owners or not all(isinstance(p, str) and p.strip() for p in owners):
                errors.append(f"slice `{sid}` must declare non-empty string list `owner_paths`")

        # Pairwise conflict check inside the same concurrent wave.
        def _slice_hotspots(sl_obj: dict[str, Any]) -> set[str]:
            owned = [_norm_prefix(p) for p in sl_obj.get("owner_paths", []) if isinstance(p, str)]
            allowed = [_norm_prefix(p) for p in sl_obj.get("allowed_hotspots", []) if isinstance(p, str)]
            matched: set[str] = set()
            for hs in git_policy.SHARED_HOTSPOT_FILES:
                if any(paths_overlap(p, hs) for p in owned) or any(paths_overlap(p, hs) for p in allowed):
                    matched.add(hs)
            return matched

        for i in range(len(wave_active)):
            left = wave_active[i]
            left_id = str(left.get("id", ""))
            left_paths = [_norm_prefix(p) for p in left.get("owner_paths", []) if isinstance(p, str)]
            left_hotspots = _slice_hotspots(left)
            for j in range(i + 1, len(wave_active)):
                right = wave_active[j]
                right_id = str(right.get("id", ""))
                right_paths = [_norm_prefix(p) for p in right.get("owner_paths", []) if isinstance(p, str)]
                right_hotspots = _slice_hotspots(right)

                for lp in left_paths:
                    for rp in right_paths:
                        if paths_overlap(lp, rp):
                            errors.append(
                                f"wave `{wave_id}` parallel conflict: slice `{left_id}` (`{lp}`) "
                                f"overlaps slice `{right_id}` (`{rp}`)"
                            )
                shared_hot = sorted(left_hotspots & right_hotspots)
                if shared_hot:
                    errors.append(
                        f"wave `{wave_id}` hotspot collision between `{left_id}` and `{right_id}`: "
                        + ", ".join(shared_hot)
                    )

        if not wave_active and slices:
            warnings.append(f"wave `{wave_id}` has all {len(slices)} slice(s) pruned as DEFERRED")

    return ValidationReport(
        ok=not errors,
        errors=tuple(errors),
        warnings=tuple(warnings),
        active_slices=active_slices,
        deferred_slices=deferred_slices,
        pruned_hours=round(pruned_hours, 2),
        active_hours=round(active_hours, 2),
    )


def _find_wave(plan: dict[str, Any], wave_id: str) -> dict[str, Any]:
    for wave in plan.get("waves", []):
        if str(wave.get("id", "")) == wave_id:
            return wave
    known = [str(w.get("id", "")) for w in plan.get("waves", [])]
    raise ValueError(f"Wave `{wave_id}` not found in plan (available: {', '.join(known)})")


def _file_sha256(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _has_complete_admin_web_node_modules(nm: pathlib.Path) -> bool:
    if not (nm / "typescript" / "package.json").is_file():
        return False
    bin_suffix = ".cmd" if os.name == "nt" else ""
    return all((nm / ".bin" / f"{tool}{bin_suffix}").is_file() for tool in ("oxlint", "tsc", "vite"))


def maybe_link_admin_web_node_modules(primary: pathlib.Path, target: pathlib.Path) -> str:
    """Safely link primary's verified admin-web node_modules into a fresh worktree when lockfiles match."""
    src_lock = primary / "clients" / "admin-web" / "package-lock.json"
    dst_lock = target / "clients" / "admin-web" / "package-lock.json"
    src_nm = primary / "clients" / "admin-web" / "node_modules"
    dst_nm = target / "clients" / "admin-web" / "node_modules"

    if _has_complete_admin_web_node_modules(dst_nm):
        return "already-present"
    if dst_nm.exists() or dst_nm.is_symlink():
        return "skipped-incomplete-target"
    if not _has_complete_admin_web_node_modules(src_nm) or not src_lock.is_file() or not dst_lock.is_file():
        return "skipped-incomplete-source"
    if _file_sha256(src_lock) != _file_sha256(dst_lock):
        return "skipped-lockfile-mismatch"

    try:
        if os.name == "nt":
            if any(ch in str(dst_nm) + str(src_nm) for ch in ('&', '|', '^', '<', '>', '"')):
                return "skipped-unsafe-path"
            proc = subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(dst_nm), str(src_nm)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            if proc.returncode != 0:
                return f"skipped-junction-error({proc.returncode})"
            status = "linked-junction"
        else:
            os.symlink(str(src_nm), str(dst_nm), target_is_directory=True)
            status = "linked-symlink"
        # Align package-lock.json mtime with primary so `build_console.py --skip-install`
        # never mistakes fresh checkout mtime for a stale lockfile and runs `npm ci` on the shared link.
        src_stat = src_lock.stat()
        os.utime(dst_lock, (src_stat.st_atime, src_stat.st_mtime))
        return status
    except OSError as exc:
        return f"skipped-os-error({exc.errno})"


def _resolve_slice_worktree(primary: pathlib.Path, branch: str) -> pathlib.Path:
    return (primary.parent / ".worktrees" / worktree.slugify_branch(branch)).resolve()


def cmd_validate(args: argparse.Namespace) -> int:
    plan = load_plan(pathlib.Path(args.plan))
    report = validate_plan(plan, include_deferred=args.include_deferred)
    if args.json:
        print(
            json.dumps(
                {
                    "ok": report.ok,
                    "active_slices": report.active_slices,
                    "deferred_slices": report.deferred_slices,
                    "active_hours": report.active_hours,
                    "pruned_hours": report.pruned_hours,
                    "warnings": list(report.warnings),
                    "errors": list(report.errors),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return 0 if report.ok else 1

    status = "PASS" if report.ok else "FAIL"
    print(f"[refactor-wave {status}] plan={args.plan}")
    print(
        f"  Active slices:   {report.active_slices} (~{report.active_hours:.1f}h serial; "
        f"parallel waves compress wall-clock time)"
    )
    print(f"  Pruned DEFERRED: {report.deferred_slices} (saved ~{report.pruned_hours:.1f}h)")
    for w in report.warnings:
        print(f"  [WARN] {w}")
    for e in report.errors:
        print(f"  [ERR ] {e}", file=sys.stderr)
    return 0 if report.ok else 1


def cmd_spawn(args: argparse.Namespace) -> int:
    plan = load_plan(pathlib.Path(args.plan))
    report = validate_plan(plan, include_deferred=args.include_deferred)
    if not report.ok:
        for e in report.errors:
            print(f"[refactor-wave BLOCK] {e}", file=sys.stderr)
        return 1

    wave = _find_wave(plan, args.wave)
    slices = _select_slices(wave, include_deferred=args.include_deferred)
    if not slices:
        print(f"[refactor-wave] Wave `{args.wave}` has 0 active slices (all pruned as DEFERRED).")
        return 0

    cwd = pathlib.Path(args.cwd).resolve()
    _, primary = worktree.resolve_repo_paths(cwd)
    base_ref = worktree.resolve_base_ref(primary, args.base)

    for sl in slices:
        sid = str(sl["id"])
        branch = str(sl["branch"])
        target = _resolve_slice_worktree(primary, branch)
        if target.exists():
            if args.resume:
                print(f"[refactor-wave REUSE] {sid} -> {branch} @ {target}")
                if args.share_node_modules and not args.dry_run:
                    link_state = maybe_link_admin_web_node_modules(primary, target)
                    print(f"  node_modules bootstrap ({sid}): {link_state}")
                continue
            print(f"[refactor-wave ERROR] target worktree already exists for `{sid}`: {target} (pass --resume to reuse)", file=sys.stderr)
            return 1

        if args.dry_run:
            print(f"[refactor-wave DRY-RUN] would create {sid} -> branch `{branch}` from `{base_ref}` @ {target}")
            continue

        rc = worktree.main(["--cwd", str(primary), "new", branch, "--base", base_ref, "--no-fetch"])
        if rc != 0:
            return rc
        if args.share_node_modules:
            link_state = maybe_link_admin_web_node_modules(primary, target)
            print(f"  node_modules bootstrap ({sid}): {link_state}")

    return 0


def resolve_spec_command(raw_cmd: Sequence[str]) -> list[str]:
    """Resolve portable tool executables (`python`/`npm`/`mvn`/`node`/`git`) across Windows & POSIX."""
    if not raw_cmd:
        return []
    head = raw_cmd[0]
    rest = list(raw_cmd[1:])
    if head in {"python", "python3"}:
        return [sys.executable, *rest]
    if head in {"npm", "npx", "mvn", "node", "git"}:
        return [pre_pr_check._resolve_tool(head), *rest]
    return [head, *rest]


def _collect_touched_files_strict(wt_path: pathlib.Path, base_ref: str) -> tuple[set[str], list[str]]:
    """Return (touched_repo_paths, errors) with UTF-8 unquoted git output and rename handling."""
    touched: set[str] = set()
    errors: list[str] = []

    diff_proc = git_policy.run_git(
        ["-c", "core.quotepath=false", "diff", "--name-only", f"{base_ref}...HEAD"],
        cwd=wt_path,
        check=False,
    )
    if diff_proc.returncode != 0:
        errors.append(f"git diff against `{base_ref}` failed: {diff_proc.stderr.strip()}")
        return touched, errors
    for ln in diff_proc.stdout.splitlines():
        if ln.strip():
            touched.add(git_policy.normalize_repo_path(ln))

    status_proc = git_policy.run_git(
        ["-c", "core.quotepath=false", "status", "--porcelain"],
        cwd=wt_path,
        check=False,
    )
    if status_proc.returncode != 0:
        errors.append(f"git status failed: {status_proc.stderr.strip()}")
        return touched, errors
    for row in status_proc.stdout.splitlines():
        if len(row) <= 3:
            continue
        payload = row[3:].strip()
        if " -> " in payload:
            old_p, new_p = payload.split(" -> ", 1)
            touched.add(git_policy.normalize_repo_path(old_p))
            touched.add(git_policy.normalize_repo_path(new_p))
        else:
            touched.add(git_policy.normalize_repo_path(payload))

    return {p for p in touched if p}, errors


def _run_slice_verify(
    sl: dict[str, Any],
    wt_path: pathlib.Path,
    *,
    tier: str,
    base_ref: str,
    enforce_scope: bool,
    jobs: int,
) -> dict[str, Any]:
    sid = str(sl["id"])
    t0 = time.monotonic()
    errors: list[str] = []

    if not wt_path.is_dir():
        return {"id": sid, "ok": False, "elapsed": 0.0, "errors": [f"worktree missing: {wt_path}"]}

    if enforce_scope:
        touched, git_errs = _collect_touched_files_strict(wt_path, base_ref)
        if git_errs:
            errors.extend(git_errs)
        else:
            allowed_paths = list(sl.get("owner_paths", [])) + list(sl.get("allowed_hotspots", []))
            out_of_scope = sorted(f for f in touched if not file_matches_owner_paths(f, allowed_paths))
            if out_of_scope:
                errors.append(
                    f"out-of-scope edits outside allowed paths ({allowed_paths}): " + ", ".join(out_of_scope[:10])
                )

    if not errors:
        max_tier_rank = TIER_ORDER[tier]
        specs = [
            sp
            for sp in sl.get("acceptance_specs", [])
            if TIER_ORDER.get(str(sp.get("tier", "l1")).lower(), 1) <= max_tier_rank
        ]
        for sp in specs:
            cmd = resolve_spec_command(sp["command"])
            try:
                proc = subprocess.run(cmd, cwd=wt_path, capture_output=True, text=True, encoding="utf-8", errors="replace")
            except OSError as exc:
                errors.append(f"spec `{sp['id']}` failed to launch `{cmd[0]}`: {exc}")
                break
            if proc.returncode != 0:
                tail = (proc.stdout + "\n" + proc.stderr).strip()[-1200:]
                errors.append(f"spec `{sp['id']}` failed ({proc.returncode}): {tail}")
                break

        if not errors:
            cmd = [
                sys.executable,
                str(wt_path / "tools" / "pre_pr_check.py"),
                "--cwd",
                str(wt_path),
                "--base",
                base_ref,
                "--tier",
                tier,
                "--jobs",
                str(jobs),
            ]
            try:
                proc = subprocess.run(cmd, cwd=wt_path, capture_output=True, text=True, encoding="utf-8", errors="replace")
            except OSError as exc:
                errors.append(f"pre_pr_check --tier {tier} failed to launch: {exc}")
            else:
                if proc.returncode != 0:
                    tail = (proc.stdout + "\n" + proc.stderr).strip()[-1500:]
                    errors.append(f"pre_pr_check --tier {tier} failed ({proc.returncode}): {tail}")

    return {"id": sid, "ok": not errors, "elapsed": round(time.monotonic() - t0, 2), "errors": errors}


def cmd_verify(args: argparse.Namespace) -> int:
    plan = load_plan(pathlib.Path(args.plan))
    report = validate_plan(plan, include_deferred=args.include_deferred)
    if not report.ok:
        for e in report.errors:
            print(f"[refactor-wave BLOCK] {e}", file=sys.stderr)
        return 1

    wave = _find_wave(plan, args.wave)
    slices = _select_slices(wave, include_deferred=args.include_deferred)
    cwd = pathlib.Path(args.cwd).resolve()
    _, primary = worktree.resolve_repo_paths(cwd)
    base_ref = worktree.resolve_base_ref(primary, args.base)

    t0 = time.monotonic()
    with ThreadPoolExecutor(max_workers=min(max(1, args.slice_jobs), max(1, len(slices)))) as pool:
        futs = [
            pool.submit(
                _run_slice_verify,
                sl,
                _resolve_slice_worktree(primary, str(sl["branch"])),
                tier=args.tier,
                base_ref=base_ref,
                enforce_scope=args.enforce_scope,
                jobs=args.gate_jobs,
            )
            for sl in slices
        ]
        results = [f.result() for f in futs]

    wall = round(time.monotonic() - t0, 2)
    failed = [r for r in results if not r["ok"]]
    for r in results:
        tag = "PASS" if r["ok"] else "FAIL"
        print(f"[refactor-wave {tag}] {r['id']} ({r['elapsed']:.1f}s)")
        for err in r["errors"]:
            print(f"  - {err}", file=sys.stderr)
    print(f"Wave `{args.wave}` tier={args.tier} finished in {wall:.1f}s ({len(results) - len(failed)}/{len(results)} passed).")
    return 1 if failed else 0


def build_rollup_pr_body(wave: dict[str, Any], slices: Sequence[dict[str, Any]], tier_note: str) -> str:
    wave_id = str(wave.get("id", "wave"))
    goal = str(wave.get("goal", "波次大重构合批交付"))
    lines = [
        "## 需求与改动范围",
        f"- 重构波次：`{wave_id}` — {goal}",
        f"- 合并策略：将本波次 {len(slices)} 个无冲突并行切片合批为单一波次 PR，统一执行一次全量 L3 终验与红队审查，消除碎片化 PR 排队等待。",
        "",
        "### 包含切片清单（规格前置 + 范围隔离）",
    ]
    for sl in slices:
        owners = ", ".join(f"`{p}`" for p in sl.get("owner_paths", []))
        specs = ", ".join(f"`{sp['id']}`" for sp in sl.get("acceptance_specs", []))
        lines.append(f"- **{sl['id']}**（`{sl['branch']}`）：{sl.get('summary', '')}")
        lines.append(f"  - 边界路径：{owners}")
        lines.append(f"  - 前置规格：{specs}")
    lines.extend([
        "",
        "## 验证与证据分级",
        f"- 漏斗执行：{tier_note}",
        "- 文件边界：已通过波次静态互斥校验与真实分支零重叠校验。",
        "",
        "## 回滚方式",
        "- 单次 Squash 合并，如线上发现回归可直接 `git revert <merge-sha>` 一键整波次安全回滚。",
    ])
    return "\n".join(lines) + "\n"


def cmd_rollup(args: argparse.Namespace) -> int:
    plan = load_plan(pathlib.Path(args.plan))
    report = validate_plan(plan, include_deferred=args.include_deferred)
    if not report.ok:
        for e in report.errors:
            print(f"[refactor-wave BLOCK] {e}", file=sys.stderr)
        return 1

    wave = _find_wave(plan, args.wave)
    slices = _select_slices(wave, include_deferred=args.include_deferred)
    if not slices:
        print(f"[refactor-wave ERROR] wave `{args.wave}` has no active slices to roll up", file=sys.stderr)
        return 1

    cwd = pathlib.Path(args.cwd).resolve()
    _, primary = worktree.resolve_repo_paths(cwd)
    base_ref = worktree.resolve_base_ref(primary, args.base)

    # Pre-check: every slice branch exists, has a clean worktree (if checked out), and has zero real file overlap.
    changed_by_slice: dict[str, set[str]] = {}
    slice_branches: list[tuple[str, str]] = []
    for sl in slices:
        sid = str(sl["id"])
        branch = str(sl["branch"])
        ref_check = git_policy.run_git(["show-ref", "--verify", "--quiet", f"refs/heads/{branch}"], cwd=primary, check=False)
        if ref_check.returncode != 0:
            print(f"[refactor-wave ERROR] slice `{sid}` branch `{branch}` does not exist locally", file=sys.stderr)
            return 1

        wt = _resolve_slice_worktree(primary, branch)
        if wt.is_dir():
            dirty = [ln for ln in git_policy.run_git(["status", "--porcelain"], cwd=wt).stdout.splitlines() if ln.strip()]
            if dirty:
                print(
                    f"[refactor-wave ERROR] slice `{sid}` worktree has {len(dirty)} uncommitted file(s); commit before rollup",
                    file=sys.stderr,
                )
                return 1

        diff_files = {
            git_policy.normalize_repo_path(ln)
            for ln in git_policy.run_git(
                ["-c", "core.quotepath=false", "diff", "--name-only", f"{base_ref}...{branch}"], cwd=primary
            ).stdout.splitlines()
            if ln.strip()
        }
        if not diff_files and not args.allow_empty_slice:
            print(
                f"[refactor-wave ERROR] slice `{sid}` (`{branch}`) has 0 changed files vs `{base_ref}` "
                "(commit work first or pass --allow-empty-slice)",
                file=sys.stderr,
            )
            return 1
        changed_by_slice[sid] = diff_files
        slice_branches.append((sid, branch))

    # Runtime file-overlap guard across actual committed diffs.
    ids = [sid for sid, _ in slice_branches]
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            overlap = sorted(changed_by_slice[ids[i]] & changed_by_slice[ids[j]])
            if overlap:
                print(
                    f"[refactor-wave ERROR] real diff overlap between `{ids[i]}` and `{ids[j]}`: " + ", ".join(overlap),
                    file=sys.stderr,
                )
                return 1

    rollup_branch = str(wave.get("rollup_branch", f"refactor/{args.wave}-rollup"))
    rollup_title = str(wave.get("rollup_pr_title", f"refactor({args.wave}): 合批交付波次重构切片"))
    rollup_wt = _resolve_slice_worktree(primary, rollup_branch)
    body = build_rollup_pr_body(
        wave,
        slices,
        tier_note="各切片已完成 L1/L2 校验；合批后执行统一 L3（`python tools/pre_pr_check.py --tier l3`）",
    )

    # Validate generated PR metadata with repo git_policy before touching git.
    title_errs, _ = git_policy.validate_commit_subject(rollup_title, allow_git_generated=False, require_chinese=True)
    body_errs = git_policy.validate_pr_body(body)
    if title_errs or body_errs:
        for err in (*title_errs, *body_errs):
            print(f"[refactor-wave ERROR] generated PR metadata invalid: {err}", file=sys.stderr)
        return 1

    if args.dry_run:
        print(f"[refactor-wave DRY-RUN] would roll up {len(slice_branches)} slice(s) into `{rollup_branch}` @ {rollup_wt}")
        for sid, br in slice_branches:
            print(f"  - {sid}: {br} ({len(changed_by_slice[sid])} changed file(s))")
        print(f"  PR Title: {rollup_title}")
        return 0

    rc = worktree.main(["--cwd", str(primary), "new", rollup_branch, "--base", base_ref, "--no-fetch"])
    if rc != 0:
        return rc

    for sid, br in slice_branches:
        merge_msg = f"Merge branch '{br}' into {rollup_branch}"
        proc = git_policy.run_git(["merge", "--no-ff", "-m", merge_msg, br], cwd=rollup_wt, check=False)
        if proc.returncode != 0:
            git_policy.run_git(["merge", "--abort"], cwd=rollup_wt, check=False)
            print(
                f"[refactor-wave ERROR] merge conflict merging `{sid}` (`{br}`) into `{rollup_branch}`; aborted cleanly:\n"
                f"{proc.stderr.strip() or proc.stdout.strip()}",
                file=sys.stderr,
            )
            return 1
        print(f"[refactor-wave MERGED] {sid} ({br}) -> {rollup_branch}")

    if args.pr_body_out:
        out_path = pathlib.Path(args.pr_body_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(body, encoding="utf-8")
        print(f"Wrote wave rollup PR body to: {out_path}")

    print(f"\nWave `{args.wave}` rollup ready:")
    print(f"  Worktree: {rollup_wt}")
    print(f"  Branch:   {rollup_branch}")
    print(f"  PR Title: {rollup_title}")
    print(f"  Next L3:  python tools/pre_pr_check.py --cwd \"{rollup_wt}\" --tier l3")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="High-throughput Wave Refactoring Orchestrator")
    parser.add_argument("--cwd", default=".", help="Git repository/worktree directory")
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate", help="Validate scope pruning, Spec-First specs, and conflict-free wave boundaries")
    p_val.add_argument("plan", help="Path to wave plan JSON")
    p_val.add_argument("--include-deferred", action="store_true", help="Include DEFERRED slices in validation")
    p_val.add_argument("--json", action="store_true", help="Emit JSON report")
    p_val.set_defaults(func=cmd_validate)

    p_spawn = sub.add_parser("spawn", help="Create isolated worktrees for all active slices in a wave")
    p_spawn.add_argument("plan", help="Path to wave plan JSON")
    p_spawn.add_argument("--wave", required=True, help="Wave id to spawn")
    p_spawn.add_argument("--base", default="origin/main", help="Base ref (default: origin/main)")
    p_spawn.add_argument("--include-deferred", action="store_true", help="Also spawn DEFERRED slices")
    p_spawn.add_argument("--resume", action="store_true", help="Reuse existing slice worktrees without error")
    p_spawn.add_argument("--share-node-modules", action="store_true", help="Link primary admin-web node_modules when package-lock matches")
    p_spawn.add_argument("--dry-run", action="store_true", help="Show planned worktrees without creating them")
    p_spawn.set_defaults(func=cmd_spawn)

    p_ver = sub.add_parser("verify", help="Run L1/L2/L3 funnel checks concurrently across wave slices")
    p_ver.add_argument("plan", help="Path to wave plan JSON")
    p_ver.add_argument("--wave", required=True, help="Wave id to verify")
    p_ver.add_argument("--tier", choices=("l1", "l2", "l3"), default="l1", help="Funnel tier (default: l1)")
    p_ver.add_argument("--base", default="origin/main", help="Base ref (default: origin/main)")
    p_ver.add_argument("--include-deferred", action="store_true", help="Include DEFERRED slices")
    p_ver.add_argument("--enforce-scope", action="store_true", help="Fail if any slice edited files outside owner_paths")
    p_ver.add_argument("--slice-jobs", type=int, default=3, help="Max concurrent slices verified in parallel")
    p_ver.add_argument("--gate-jobs", type=int, default=2, help="Max concurrent pre_pr_check steps inside each slice")
    p_ver.set_defaults(func=cmd_verify)

    p_roll = sub.add_parser("rollup", help="Merge all conflict-free wave slices into a single Wave Rollup PR worktree")
    p_roll.add_argument("plan", help="Path to wave plan JSON")
    p_roll.add_argument("--wave", required=True, help="Wave id to roll up")
    p_roll.add_argument("--base", default="origin/main", help="Base ref (default: origin/main)")
    p_roll.add_argument("--include-deferred", action="store_true", help="Include DEFERRED slices")
    p_roll.add_argument("--allow-empty-slice", action="store_true", help="Allow rolling up slices with 0 diff files")
    p_roll.add_argument("--pr-body-out", default="", help="Optional path to write generated Chinese PR body markdown")
    p_roll.add_argument("--dry-run", action="store_true", help="Validate and preview rollup without creating branches")
    p_roll.set_defaults(func=cmd_rollup)

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except (ValueError, RuntimeError) as exc:
        print(f"[refactor-wave ERROR] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
