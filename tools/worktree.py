#!/usr/bin/env python3
"""Safe multi-person / multi-session Git worktree orchestrator.

Commands:
  new <branch>       Create an isolated worktree branched from origin/main
  status             Inspect primary, active, merged, upstream-gone (squash-merged), detached, and prunable worktrees
  overlap            Detect file-level collisions across active local worktrees
  clean              Dry-run (default) or safely remove clean merged/gone worktrees (--apply)
  sync               Check behind/ahead status against origin/main and optionally rebase/merge
  setup-hooks        Configure `core.hooksPath .githooks` (shared across all worktrees)
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import dataclasses
import json
import pathlib
import re
import sys
from typing import Sequence

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import git_policy  # noqa: E402


@dataclasses.dataclass
class WorktreeInfo:
    path: pathlib.Path
    head: str
    branch: str  # empty when detached
    prunable: bool
    bare: bool
    is_primary: bool
    is_current: bool
    exists: bool
    dirty_count: int = 0
    ahead: int = 0
    behind: int = 0
    merged_into_base: bool = False
    upstream_gone: bool = False
    category: str = "ACTIVE"


def slugify_branch(branch: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", branch.strip()).strip("-.")
    return slug or "worktree"


def resolve_repo_paths(cwd: pathlib.Path) -> tuple[pathlib.Path, pathlib.Path]:
    """Return (current_toplevel, primary_worktree_path)."""
    current = pathlib.Path(git_policy.run_git(["rev-parse", "--show-toplevel"], cwd=cwd).stdout.strip()).resolve()
    porcelain = git_policy.run_git(["worktree", "list", "--porcelain"], cwd=cwd).stdout
    for line in porcelain.splitlines():
        if line.startswith("worktree "):
            primary = pathlib.Path(line[len("worktree ") :].strip()).resolve()
            return (current, primary)
    return (current, current)


def resolve_base_ref(cwd: pathlib.Path, preferred: str = "origin/main") -> str:
    for candidate in (preferred, "main", "HEAD"):
        proc = git_policy.run_git(["rev-parse", "--verify", "--quiet", candidate], cwd=cwd, check=False)
        if proc.returncode == 0:
            return candidate
    return "HEAD"


def load_gone_branches(cwd: pathlib.Path) -> set[str]:
    """Identify local branches whose tracked upstream branch was deleted (e.g. after Squash Merge)."""
    proc = git_policy.run_git(
        ["for-each-ref", "--format=%(refname:short)\t%(upstream:track)", "refs/heads/"],
        cwd=cwd,
        check=False,
    )
    gone: set[str] = set()
    if proc.returncode != 0:
        return gone
    for line in proc.stdout.splitlines():
        parts = line.split("\t")
        if len(parts) == 2 and parts[1].strip() == "[gone]":
            gone.add(parts[0].strip())
    return gone


def _inspect_worktree(info: WorktreeInfo, cwd: pathlib.Path, base_ref: str) -> WorktreeInfo:
    if info.exists and not info.bare and not info.prunable:
        status_proc = git_policy.run_git(["status", "--porcelain"], cwd=info.path, check=False)
        if status_proc.returncode == 0:
            info.dirty_count = len([ln for ln in status_proc.stdout.splitlines() if ln.strip()])

        if info.head and base_ref:
            anc = git_policy.run_git(["merge-base", "--is-ancestor", info.head, base_ref], cwd=cwd, check=False)
            info.merged_into_base = anc.returncode == 0
            counts = git_policy.run_git(["rev-list", "--left-right", "--count", f"{base_ref}...{info.head}"], cwd=cwd, check=False)
            if counts.returncode == 0:
                parts = counts.stdout.strip().split()
                if len(parts) == 2:
                    info.behind = int(parts[0])
                    info.ahead = int(parts[1])

    if info.is_primary:
        info.category = "PRIMARY"
    elif info.prunable:
        info.category = "PRUNABLE"
    elif not info.branch:
        info.category = "DETACHED_DIRTY" if info.dirty_count > 0 else "DETACHED_CLEAN"
    elif info.dirty_count == 0 and info.merged_into_base and info.branch != "main":
        info.category = "MERGED_CLEAN"
    elif info.dirty_count == 0 and info.upstream_gone and info.branch != "main":
        info.category = "UPSTREAM_GONE_CLEAN"
    else:
        info.category = "ACTIVE"
    return info


def parse_worktrees(cwd: pathlib.Path, base_ref: str) -> list[WorktreeInfo]:
    current, primary = resolve_repo_paths(cwd)
    gone_branches = load_gone_branches(primary)
    porcelain = git_policy.run_git(["worktree", "list", "--porcelain"], cwd=cwd).stdout
    blocks = [b.strip() for b in porcelain.strip().split("\n\n") if b.strip()]
    skeletons: list[WorktreeInfo] = []

    for idx, block in enumerate(blocks):
        wt_path: pathlib.Path | None = None
        head = ""
        branch = ""
        prunable = False
        bare = False
        for line in block.splitlines():
            if line.startswith("worktree "):
                wt_path = pathlib.Path(line[len("worktree ") :].strip()).resolve()
            elif line.startswith("HEAD "):
                head = line[len("HEAD ") :].strip()
            elif line.startswith("branch "):
                ref = line[len("branch ") :].strip()
                branch = ref[len("refs/heads/") :] if ref.startswith("refs/heads/") else ref
            elif line.startswith("prunable"):
                prunable = True
            elif line == "bare":
                bare = True
        if wt_path is None:
            continue

        exists = wt_path.exists()
        skeletons.append(
            WorktreeInfo(
                path=wt_path,
                head=head,
                branch=branch,
                prunable=prunable or not exists,
                bare=bare,
                is_primary=(idx == 0 or wt_path == primary),
                is_current=(wt_path == current),
                exists=exists,
                upstream_gone=branch in gone_branches,
            )
        )

    if len(skeletons) <= 2:
        return [_inspect_worktree(item, primary, base_ref) for item in skeletons]

    with ThreadPoolExecutor(max_workers=min(8, len(skeletons))) as pool:
        return list(pool.map(lambda item: _inspect_worktree(item, primary, base_ref), skeletons))


def worktree_changed_files(wt: WorktreeInfo, base_ref: str) -> set[str]:
    if not wt.exists or wt.prunable or wt.bare:
        return set()
    files: set[str] = set()
    committed = git_policy.run_git(["diff", "--name-only", f"{base_ref}...HEAD"], cwd=wt.path, check=False)
    if committed.returncode == 0:
        files.update(git_policy.normalize_repo_path(ln) for ln in committed.stdout.splitlines() if ln.strip())
    staged = git_policy.run_git(["diff", "--cached", "--name-only"], cwd=wt.path, check=False)
    if staged.returncode == 0:
        files.update(git_policy.normalize_repo_path(ln) for ln in staged.stdout.splitlines() if ln.strip())
    unstaged = git_policy.run_git(["diff", "--name-only"], cwd=wt.path, check=False)
    if unstaged.returncode == 0:
        files.update(git_policy.normalize_repo_path(ln) for ln in unstaged.stdout.splitlines() if ln.strip())
    untracked = git_policy.run_git(["ls-files", "--others", "--exclude-standard"], cwd=wt.path, check=False)
    if untracked.returncode == 0:
        files.update(git_policy.normalize_repo_path(ln) for ln in untracked.stdout.splitlines() if ln.strip())
    return {f for f in files if f and git_policy.is_forbidden_path(f) is None}


def cmd_new(args: argparse.Namespace) -> int:
    cwd = pathlib.Path(args.cwd).resolve()
    branch_errors = git_policy.validate_branch_name(args.branch, allow_main=False)
    if branch_errors:
        for err in branch_errors:
            print(f"[worktree ERROR] {err}", file=sys.stderr)
        return 1

    _, primary = resolve_repo_paths(cwd)
    if not args.no_fetch:
        fetch = git_policy.run_git(["fetch", "origin", "main"], cwd=primary, check=False)
        if fetch.returncode != 0:
            print(f"[worktree WARN] `git fetch origin main` failed: {fetch.stderr.strip()}", file=sys.stderr)

    base_ref = resolve_base_ref(primary, args.base)
    if args.dir:
        target = pathlib.Path(args.dir).resolve()
    else:
        target = (primary.parent / ".worktrees" / slugify_branch(args.branch)).resolve()

    if target.exists():
        print(f"[worktree ERROR] target directory already exists: {target}", file=sys.stderr)
        return 1

    target.parent.mkdir(parents=True, exist_ok=True)
    exists_branch = git_policy.run_git(["show-ref", "--verify", "--quiet", f"refs/heads/{args.branch}"], cwd=primary, check=False)
    if exists_branch.returncode == 0:
        print(f"[worktree ERROR] local branch `{args.branch}` already exists; choose a new branch name", file=sys.stderr)
        return 1

    git_policy.run_git(["worktree", "add", "-b", args.branch, str(target), base_ref], cwd=primary)
    head_sha = git_policy.run_git(["rev-parse", "--short", "HEAD"], cwd=target).stdout.strip()
    print(f"Created isolated worktree:\n  path:   {target}\n  branch: {args.branch}\n  base:   {base_ref} ({head_sha})")

    siblings = [w for w in parse_worktrees(primary, base_ref) if w.category == "ACTIVE" and w.path != target]
    if siblings:
        print(f"\nActive parallel worktrees ({len(siblings)}):")
        for w in siblings[:15]:
            print(f"  - {w.branch} (ahead {w.ahead}, dirty {w.dirty_count}) @ {w.path}")
        if len(siblings) > 15:
            print(f"  ... and {len(siblings) - 15} more (run `python tools/worktree.py status` for full list)")
    return 0


def cmd_status(args: argparse.Namespace) -> int:
    cwd = pathlib.Path(args.cwd).resolve()
    base_ref = resolve_base_ref(cwd, args.base)
    items = parse_worktrees(cwd, base_ref)

    if args.json:
        payload = [
            {
                "path": str(w.path),
                "head": w.head[:8],
                "branch": w.branch or "(detached)",
                "category": w.category,
                "is_primary": w.is_primary,
                "is_current": w.is_current,
                "dirty_count": w.dirty_count,
                "ahead": w.ahead,
                "behind": w.behind,
                "merged_into_base": w.merged_into_base,
                "upstream_gone": w.upstream_gone,
                "prunable": w.prunable,
            }
            for w in items
        ]
        print(json.dumps({"base": base_ref, "worktrees": payload}, ensure_ascii=False, indent=2))
        return 0

    groups = [
        "PRIMARY",
        "ACTIVE",
        "MERGED_CLEAN",
        "UPSTREAM_GONE_CLEAN",
        "DETACHED_DIRTY",
        "DETACHED_CLEAN",
        "PRUNABLE",
    ]
    print(f"Base reference: {base_ref} (total worktrees: {len(items)})")
    for group in groups:
        members = [w for w in items if w.category == group]
        if not members:
            continue
        print(f"\n== {group} ({len(members)}) ==")
        for w in members:
            marker = "*" if w.is_current else " "
            label = w.branch or "(detached)"
            meta = "missing" if w.prunable else f"ahead {w.ahead}, behind {w.behind}, dirty {w.dirty_count}"
            warn = ""
            if w.is_primary and (w.branch != "main" or w.dirty_count > 0):
                warn = "  [WARN: primary checkout should stay clean on `main`]"
            print(f" {marker} {label:<44} [{meta}] {w.path}{warn}")
    return 0


def cmd_overlap(args: argparse.Namespace) -> int:
    cwd = pathlib.Path(args.cwd).resolve()
    base_ref = resolve_base_ref(cwd, args.base)
    items = parse_worktrees(cwd, base_ref)
    active = [
        w
        for w in items
        if w.category in ("PRIMARY", "ACTIVE", "DETACHED_DIRTY")
        and w.exists
        and not (w.is_primary and w.branch == "main" and w.dirty_count == 0)
    ]

    with ThreadPoolExecutor(max_workers=min(8, max(1, len(active)))) as pool:
        file_sets = list(pool.map(lambda w: worktree_changed_files(w, base_ref), active))

    changed_by_wt = {w.path: files for w, files in zip(active, file_sets) if files}
    by_path = {w.path: w for w in active}
    pairs: list[dict[str, object]] = []

    if args.all:
        paths = list(changed_by_wt.keys())
        for i in range(len(paths)):
            for j in range(i + 1, len(paths)):
                shared = sorted(changed_by_wt[paths[i]] & changed_by_wt[paths[j]])
                if shared:
                    pairs.append(
                        {
                            "left_branch": by_path[paths[i]].branch or "(detached)",
                            "left_path": str(paths[i]),
                            "right_branch": by_path[paths[j]].branch or "(detached)",
                            "right_path": str(paths[j]),
                            "files": shared,
                            "hotspots": [f for f in shared if f in git_policy.SHARED_HOTSPOT_FILES],
                        }
                    )
    else:
        current, _ = resolve_repo_paths(cwd)
        mine = changed_by_wt.get(current, set())
        for other_path, other_files in changed_by_wt.items():
            if other_path == current:
                continue
            shared = sorted(mine & other_files)
            if shared:
                pairs.append(
                    {
                        "left_branch": by_path[current].branch if current in by_path else "(current)",
                        "left_path": str(current),
                        "right_branch": by_path[other_path].branch or "(detached)",
                        "right_path": str(other_path),
                        "files": shared,
                        "hotspots": [f for f in shared if f in git_policy.SHARED_HOTSPOT_FILES],
                    }
                )

    if args.json:
        print(json.dumps({"base": base_ref, "overlaps": pairs}, ensure_ascii=False, indent=2))
        return 0

    if not pairs:
        print(f"No file overlaps detected across active worktrees (base: {base_ref}).")
        return 0

    print(f"Detected {len(pairs)} worktree overlap pair(s) against {base_ref}:")
    for pair in pairs:
        print(f"\n- {pair['left_branch']} <-> {pair['right_branch']} ({len(pair['files'])} shared file(s)):")
        for f in pair["files"]:
            tag = " [HOTSPOT]" if f in git_policy.SHARED_HOTSPOT_FILES else ""
            print(f"    * {f}{tag}")
    return 0


def _unlink_linked_node_modules(wt_path: pathlib.Path) -> None:
    """Safely detach any symlinked/junctioned admin-web node_modules before removing a worktree."""
    nm = wt_path / "clients" / "admin-web" / "node_modules"
    try:
        st = nm.lstat()
    except OSError:
        return
    is_junction = bool(getattr(st, "st_reparse_tag", 0))
    if nm.is_symlink():
        nm.unlink()
    elif is_junction:
        nm.rmdir()


def cmd_clean(args: argparse.Namespace) -> int:
    cwd = pathlib.Path(args.cwd).resolve()
    _, primary = resolve_repo_paths(cwd)
    base_ref = resolve_base_ref(primary, args.base)
    items = parse_worktrees(cwd, base_ref)

    reclaimable: list[WorktreeInfo] = []
    prunable: list[WorktreeInfo] = []
    skipped_active: list[WorktreeInfo] = []

    for w in items:
        if w.is_primary or w.is_current:
            continue
        if w.prunable:
            prunable.append(w)
        elif w.category == "MERGED_CLEAN":
            reclaimable.append(w)
        elif w.category == "UPSTREAM_GONE_CLEAN" and args.include_gone:
            reclaimable.append(w)
        elif w.category == "DETACHED_CLEAN" and args.include_detached:
            reclaimable.append(w)
        else:
            skipped_active.append(w)

    mode = "APPLY" if args.apply else "DRY-RUN"
    print(f"Worktree cleanup ({mode}) against {base_ref}:")
    print(f"  Reclaimable clean worktrees: {len(reclaimable)}")
    print(f"  Prunable missing entries:    {len(prunable)}")
    print(f"  Preserved active/other:      {len(skipped_active)}")

    for w in reclaimable:
        label = w.branch or "(detached)"
        print(f"  - [{'REMOVE' if args.apply else 'WOULD REMOVE'}] {label} [{w.category}] @ {w.path}")
        if args.apply:
            # Detach shared node_modules junction/symlink first so Windows never follows or errors.
            _unlink_linked_node_modules(w.path)
            # Never pass --force: Git itself provides a second safety net if anything became dirty.
            git_policy.run_git(["worktree", "remove", str(w.path)], cwd=primary)
            if args.prune_branches and w.branch and w.branch != "main":
                delete_flag = "-D" if w.category == "UPSTREAM_GONE_CLEAN" else "-d"
                git_policy.run_git(["branch", delete_flag, w.branch], cwd=primary, check=False)

    if prunable:
        for w in prunable:
            print(f"  - [{'PRUNE' if args.apply else 'WOULD PRUNE'}] {w.branch or '(detached)'} @ {w.path}")
        if args.apply:
            git_policy.run_git(["worktree", "prune"], cwd=primary)

    if not args.apply and (reclaimable or prunable):
        print("\nRun with `--apply` to remove the clean reclaimable worktrees listed above.")
    return 0


def cmd_sync(args: argparse.Namespace) -> int:
    cwd = pathlib.Path(args.cwd).resolve()
    current, _ = resolve_repo_paths(cwd)
    branch = git_policy.run_git(["symbolic-ref", "--short", "HEAD"], cwd=current, check=False).stdout.strip()
    if not branch:
        print("[worktree ERROR] detached HEAD cannot be synced automatically", file=sys.stderr)
        return 1

    dirty = [ln for ln in git_policy.run_git(["status", "--porcelain"], cwd=current).stdout.splitlines() if ln.strip()]
    if dirty:
        print(f"[worktree ERROR] working tree has {len(dirty)} uncommitted change(s); commit or stash first", file=sys.stderr)
        return 1

    if not args.no_fetch:
        git_policy.run_git(["fetch", "origin", "main"], cwd=current)
    base_ref = resolve_base_ref(current, args.base)
    counts = git_policy.run_git(["rev-list", "--left-right", "--count", f"{base_ref}...HEAD"], cwd=current).stdout.strip().split()
    behind, ahead = int(counts[0]), int(counts[1])
    print(f"Branch `{branch}` vs `{base_ref}`: ahead {ahead}, behind {behind}")
    if behind == 0:
        print("Already up to date.")
        return 0

    cmd = ["merge", "--no-edit", base_ref] if args.mode == "merge" else ["rebase", base_ref]
    if not args.apply:
        print(f"Dry-run: would run `git {' '.join(cmd)}` in {current}. Pass `--apply` to execute.")
        return 0
    git_policy.run_git(cmd, cwd=current)
    print(f"Synced `{branch}` with `{base_ref}` using {args.mode}.")
    return 0


def cmd_setup_hooks(args: argparse.Namespace) -> int:
    cwd = pathlib.Path(args.cwd).resolve()
    current, primary = resolve_repo_paths(cwd)
    if args.uninstall:
        git_policy.run_git(["config", "--unset", "core.hooksPath"], cwd=primary, check=False)
        print("Unset `core.hooksPath` (restored default Git hooks directory).")
        return 0
    hooks_dir = primary / ".githooks" if (primary / ".githooks").is_dir() else current / ".githooks"
    if not hooks_dir.is_dir():
        print(f"[worktree ERROR] `.githooks` directory not found in {primary} or {current}", file=sys.stderr)
        return 1
    for hook in hooks_dir.iterdir():
        if hook.is_file():
            try:
                hook.chmod(0o755)
            except OSError:
                pass
    git_policy.run_git(["config", "core.hooksPath", ".githooks"], cwd=primary)
    print("Configured `core.hooksPath = .githooks` (applies to primary repo and all worktrees).")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Safe multi-session Git worktree manager")
    parser.add_argument("--cwd", default=".", help="Working directory inside the Git repository")
    sub = parser.add_subparsers(dest="command", required=True)

    p_new = sub.add_parser("new", help="Create an isolated worktree branched from origin/main")
    p_new.add_argument("branch", help="New branch name (e.g. feat/order-export)")
    p_new.add_argument("--base", default="origin/main", help="Base ref (default: origin/main)")
    p_new.add_argument("--dir", default="", help="Custom target directory")
    p_new.add_argument("--no-fetch", action="store_true", help="Skip `git fetch origin main`")
    p_new.set_defaults(func=cmd_new)

    p_status = sub.add_parser("status", help="Show categorized status of all worktrees")
    p_status.add_argument("--base", default="origin/main", help="Base ref for merge/ahead/behind checks")
    p_status.add_argument("--json", action="store_true", help="Emit JSON output")
    p_status.set_defaults(func=cmd_status)

    p_ov = sub.add_parser("overlap", help="Detect file overlaps across active worktrees")
    p_ov.add_argument("--base", default="origin/main", help="Base ref for diff comparison")
    p_ov.add_argument("--all", action="store_true", help="Check all pairs of active worktrees")
    p_ov.add_argument("--json", action="store_true", help="Emit JSON output")
    p_ov.set_defaults(func=cmd_overlap)

    p_clean = sub.add_parser("clean", help="Safely remove clean merged/gone worktrees (dry-run by default)")
    p_clean.add_argument("--base", default="origin/main", help="Base ref to verify merge status")
    p_clean.add_argument("--apply", action="store_true", help="Actually remove reclaimable worktrees")
    p_clean.add_argument("--include-gone", action="store_true", help="Also reclaim clean worktrees whose remote branch was deleted (Squash Merge)")
    p_clean.add_argument("--include-detached", action="store_true", help="Also reclaim clean detached worktrees")
    p_clean.add_argument("--prune-branches", action="store_true", help="Also delete reclaimed local branches")
    p_clean.set_defaults(func=cmd_clean)

    p_sync = sub.add_parser("sync", help="Sync current clean branch against origin/main")
    p_sync.add_argument("--base", default="origin/main", help="Base ref (default: origin/main)")
    p_sync.add_argument("--mode", choices=("rebase", "merge"), default="rebase", help="Sync mode")
    p_sync.add_argument("--apply", action="store_true", help="Execute sync instead of dry-run")
    p_sync.add_argument("--no-fetch", action="store_true", help="Skip `git fetch origin main`")
    p_sync.set_defaults(func=cmd_sync)

    p_hooks = sub.add_parser("setup-hooks", help="Enable versioned `.githooks` across all worktrees")
    p_hooks.add_argument("--uninstall", action="store_true", help="Restore default Git hooks path")
    p_hooks.set_defaults(func=cmd_setup_hooks)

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
