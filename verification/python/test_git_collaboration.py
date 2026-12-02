"""Real-Git end-to-end verification of git_policy.py, worktree.py, and .githooks."""

from __future__ import annotations

import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tools"))

import git_policy  # noqa: E402
import worktree  # noqa: E402


def run(cmd: list[str], cwd: pathlib.Path, env: dict[str, str] | None = None, check: bool = True) -> subprocess.CompletedProcess[str]:
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)
    proc = subprocess.run(
        cmd,
        cwd=str(cwd),
        env=merged_env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if check and proc.returncode != 0:
        raise AssertionError(f"Command {cmd} failed ({proc.returncode}):\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
    return proc


class GitPolicyUnitTests(unittest.TestCase):
    def test_branch_name_validation(self) -> None:
        for ok in ("feat/buyer-order-115", "fix/invoice-history", "chore/git-collaboration-workflow", "docs/pr00-audit"):
            self.assertEqual(git_policy.validate_branch_name(ok), [], ok)
        for bad in ("main", "wip", "Feature/Upper", "random_branch", "fix/a..b", "feat/"):
            self.assertTrue(git_policy.validate_branch_name(bad), f"Expected rejection for {bad}")
        self.assertEqual(git_policy.validate_branch_name("main", allow_main=True), [])

    def test_commit_subject_validation(self) -> None:
        for ok in (
            "fix(buyer-contracts): eliminate backend-client contract drift for issues #115-#118",
            "feat(order): support payment exception reversal notice",
            "docs: document worktree collaboration policy",
            "refactor(admin-web)!: split error catalog chunk",
        ):
            errs, _ = git_policy.validate_commit_subject(ok, allow_git_generated=False)
            self.assertEqual(errs, [], ok)

        errs, _ = git_policy.validate_commit_subject("Merge branch 'main' into feat/foo", allow_git_generated=True)
        self.assertEqual(errs, [])
        errs_pr, _ = git_policy.validate_commit_subject("Merge branch 'main' into feat/foo", allow_git_generated=False)
        self.assertTrue(errs_pr)

        for bad in ("", "update", "fix: wip", "fix(order): fix bug", "fixed order bug", "feat(x): " + "a" * 100):
            errs, _ = git_policy.validate_commit_subject(bad, allow_git_generated=False)
            self.assertTrue(errs, f"Expected rejection for {bad}")

    def test_chinese_pr_title_and_body_validation(self) -> None:
        errs_ok, _ = git_policy.validate_commit_subject(
            "fix(timezone): 统一商家端时间显示为北京时间 (#134)", allow_git_generated=False, require_chinese=True
        )
        self.assertEqual(errs_ok, [])

        errs_en, _ = git_policy.validate_commit_subject(
            "fix(timezone): format timestamps in Shanghai timezone", allow_git_generated=False, require_chinese=True
        )
        self.assertTrue(errs_en)
        self.assertIn("must use Chinese", errs_en[0])

        self.assertEqual(
            git_policy.validate_pr_body("## 需求与改动范围\n- 关联 Issue：Closes #134\n- 统一商家与供应商端时间戳显示"),
            [],
        )
        self.assertTrue(git_policy.validate_pr_body(""))
        self.assertTrue(git_policy.validate_pr_body("<!-- 仅注释不应通过 -->\n   "))
        self.assertTrue(git_policy.validate_pr_body("Fixes timezone slicing bug across merchant pages. Closes #134."))

    def test_forbidden_paths_and_budget(self) -> None:
        for forbidden in (
            "runtime-data/demo/state.json",
            "verification/results/browser-1.json",
            "clients/admin-web/dist/index.html",
            "market-app/src/main/resources/static/console/index.html",
            ".env",
            "./.env",
            ".env.local",
            "sub/.env.production",
            ".DS_Store",
            "config/wechat-accounts.json",
            "secrets/cert.pem",
        ):
            self.assertIsNotNone(git_policy.is_forbidden_path(forbidden), forbidden)

        for allowed in (
            ".env.example",
            "config/wechat-accounts.example.json",
            "clients/admin-web/src/domain/errorCatalog.ts",
            "docs/api/openapi.json",
        ):
            self.assertIsNone(git_policy.is_forbidden_path(allowed), allowed)

        numstat = "\n".join(
            [
                "50\t10\tclients/admin-web/src/domain/buyerOrderView.ts",
                "1200\t800\tdocs/api/openapi.json",
                "400\t100\tclients/admin-web/src/generated/contracts.ts",
                "-\t-\tdocs/diagrams/flow.png",
            ]
        )
        manual, total = git_policy.compute_numstat_budget(numstat)
        self.assertEqual(manual, 60)
        self.assertEqual(total, 2560)


class RealGitHooksAndWorktreeTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="yifulu-git-collab-")
        self.root = pathlib.Path(self._tmp.name)
        self.remote = self.root / "remote.git"
        self.repo = self.root / "workspace" / "repo"
        self.repo.parent.mkdir(parents=True, exist_ok=True)

        run(["git", "init", "--bare", "--initial-branch=main", str(self.remote)], self.root)
        run(["git", "clone", str(self.remote), str(self.repo)], self.root)
        run(["git", "config", "user.name", "Test Dev"], self.repo)
        run(["git", "config", "user.email", "dev@example.com"], self.repo)

        # Copy tools and hooks from current repository into the temp test repo
        (self.repo / "tools").mkdir()
        shutil.copy2(REPO_ROOT / "tools" / "git_policy.py", self.repo / "tools" / "git_policy.py")
        shutil.copy2(REPO_ROOT / "tools" / "worktree.py", self.repo / "tools" / "worktree.py")
        (self.repo / ".githooks").mkdir()
        for hook_name in ("pre-commit", "commit-msg", "pre-push"):
            dst = self.repo / ".githooks" / hook_name
            shutil.copy2(REPO_ROOT / ".githooks" / hook_name, dst)
            try:
                dst.chmod(0o755)
            except OSError:
                pass
        (self.repo / "README.md").write_text("initial\n", encoding="utf-8")
        (self.repo / "shared.txt").write_text("base\n", encoding="utf-8")
        run(["git", "add", "-A"], self.repo)
        run(["git", "commit", "-m", "chore(repo): seed collaboration test repository"], self.repo)
        run(["git", "push", "-u", "origin", "main"], self.repo)

        # Enable versioned hooks across the repo and all worktrees
        rc = worktree.main(["--cwd", str(self.repo), "setup-hooks"])
        self.assertEqual(rc, 0)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_hooks_block_main_commit_bad_messages_forbidden_files_and_main_push(self) -> None:
        # 1. Direct commit on main is blocked by pre-commit hook
        (self.repo / "README.md").write_text("direct main edit\n", encoding="utf-8")
        run(["git", "add", "README.md"], self.repo)
        blocked_main = run(["git", "commit", "-m", "docs(readme): direct edit"], self.repo, check=False)
        self.assertNotEqual(blocked_main.returncode, 0)
        self.assertIn("direct work on `main` is blocked", blocked_main.stderr)

        # 2. Emergency override works for commit, then pre-push still blocks pushing main
        run(["git", "commit", "-m", "docs(readme): emergency test"], self.repo, env={"ALLOW_MAIN_COMMIT": "1"})
        blocked_push = run(["git", "push", "origin", "main"], self.repo, check=False)
        self.assertNotEqual(blocked_push.returncode, 0)
        self.assertIn("direct push to `main` is blocked", blocked_push.stderr)

        # Reset main back to origin/main so primary stays clean on main
        run(["git", "reset", "--hard", "origin/main"], self.repo)

        # 3. Create isolated feature worktree via worktree.py new
        rc = worktree.main(["--cwd", str(self.repo), "new", "fix/hook-smoke", "--no-fetch"])
        self.assertEqual(rc, 0)
        wt = self.repo.parent / ".worktrees" / "fix-hook-smoke"
        self.assertTrue(wt.is_dir())

        # 4. Forbidden runtime file blocked by pre-commit hook
        bad_file = wt / "runtime-data" / "secret.json"
        bad_file.parent.mkdir(parents=True, exist_ok=True)
        bad_file.write_text("{}", encoding="utf-8")
        run(["git", "add", "-f", "runtime-data/secret.json"], wt)
        blocked_file = run(["git", "commit", "-m", "fix(test): try forbidden file"], wt, check=False)
        self.assertNotEqual(blocked_file.returncode, 0)
        self.assertIn("forbidden runtime/build artifact directory", blocked_file.stderr)
        run(["git", "reset", "HEAD", "runtime-data/secret.json"], wt)
        shutil.rmtree(wt / "runtime-data")

        # 5. Bad commit subject blocked by commit-msg hook
        (wt / "feature.txt").write_text("hello\n", encoding="utf-8")
        run(["git", "add", "feature.txt"], wt)
        blocked_msg = run(["git", "commit", "-m", "fix bug"], wt, check=False)
        self.assertNotEqual(blocked_msg.returncode, 0)
        self.assertIn("must follow", blocked_msg.stderr)

        # 6. Valid commit and push to feature branch succeed
        run(["git", "commit", "-m", "fix(hooks): verify valid feature commit"], wt)
        run(["git", "push", "-u", "origin", "fix/hook-smoke"], wt)

    def test_worktree_overlap_status_and_safe_clean(self) -> None:
        self.assertEqual(worktree.main(["--cwd", str(self.repo), "new", "feat/session-a", "--no-fetch"]), 0)
        self.assertEqual(worktree.main(["--cwd", str(self.repo), "new", "fix/session-b", "--no-fetch"]), 0)
        self.assertEqual(worktree.main(["--cwd", str(self.repo), "new", "docs/merged-c", "--no-fetch"]), 0)

        wt_a = self.repo.parent / ".worktrees" / "feat-session-a"
        wt_b = self.repo.parent / ".worktrees" / "fix-session-b"
        wt_c = self.repo.parent / ".worktrees" / "docs-merged-c"

        # Both session A (committed) and session B (uncommitted) modify shared.txt -> overlap must catch it!
        (wt_a / "shared.txt").write_text("edit A\n", encoding="utf-8")
        run(["git", "add", "shared.txt"], wt_a)
        run(["git", "commit", "-m", "feat(a): touch shared file"], wt_a)

        (wt_b / "shared.txt").write_text("edit B uncommitted\n", encoding="utf-8")

        # Overlap detection
        ov_proc = run([sys.executable, str(self.repo / "tools" / "worktree.py"), "--cwd", str(wt_a), "overlap", "--json"], wt_a)
        ov_data = json.loads(ov_proc.stdout)
        self.assertEqual(len(ov_data["overlaps"]), 1)
        self.assertEqual(ov_data["overlaps"][0]["files"], ["shared.txt"])

        # Status classification: wt_c has 0 commits ahead of origin/main and clean tree -> MERGED_CLEAN
        st_proc = run([sys.executable, str(self.repo / "tools" / "worktree.py"), "--cwd", str(self.repo), "status", "--json"], self.repo)
        st_data = json.loads(st_proc.stdout)
        cats = {item["branch"]: item["category"] for item in st_data["worktrees"]}
        self.assertEqual(cats["main"], "PRIMARY")
        self.assertEqual(cats["feat/session-a"], "ACTIVE")
        self.assertEqual(cats["fix/session-b"], "ACTIVE")
        self.assertEqual(cats["docs/merged-c"], "MERGED_CLEAN")

        # Clean dry-run leaves everything untouched
        self.assertEqual(worktree.main(["--cwd", str(self.repo), "clean"]), 0)
        self.assertTrue(wt_c.exists())

        # Clean --apply removes ONLY MERGED_CLEAN (wt_c), preserving ACTIVE committed (wt_a) and ACTIVE dirty (wt_b)
        self.assertEqual(worktree.main(["--cwd", str(self.repo), "clean", "--apply", "--prune-branches"]), 0)
        self.assertFalse(wt_c.exists())
        self.assertTrue(wt_a.exists())
        self.assertTrue(wt_b.exists())
        self.assertTrue(self.repo.exists())

        # Simulate Squash Merge + GitHub auto-deleting remote branch for feat/session-a
        run(["git", "push", "-u", "origin", "feat/session-a"], wt_a)
        run(["git", "push", "origin", "--delete", "feat/session-a"], wt_a)
        run(["git", "fetch", "--prune", "origin"], self.repo)
        st_after = json.loads(
            run([sys.executable, str(self.repo / "tools" / "worktree.py"), "--cwd", str(self.repo), "status", "--json"], self.repo).stdout
        )
        cats_after = {item["branch"]: item["category"] for item in st_after["worktrees"]}
        self.assertEqual(cats_after["feat/session-a"], "UPSTREAM_GONE_CLEAN")
        self.assertEqual(
            worktree.main(["--cwd", str(self.repo), "clean", "--apply", "--include-gone", "--prune-branches"]),
            0,
        )
        self.assertFalse(wt_a.exists())
        self.assertTrue(wt_b.exists())

    def test_check_pr_cli_end_to_end(self) -> None:
        self.assertEqual(worktree.main(["--cwd", str(self.repo), "new", "feat/pr-check", "--no-fetch"]), 0)
        wt = self.repo.parent / ".worktrees" / "feat-pr-check"
        base_sha = run(["git", "rev-parse", "origin/main"], wt).stdout.strip()
        (wt / "clients" / "admin-web").mkdir(parents=True, exist_ok=True)
        (wt / "clients" / "admin-web" / "package.json").write_text("{}\n", encoding="utf-8")
        run(["git", "add", "clients/admin-web/package.json"], wt)
        run(["git", "commit", "-m", "feat(web): touch package manifest"], wt)
        head_sha = run(["git", "rev-parse", "HEAD"], wt).stdout.strip()

        proc = run(
            [
                sys.executable,
                str(self.repo / "tools" / "git_policy.py"),
                "--cwd",
                str(wt),
                "check-pr",
                "--title",
                "feat(web): 更新管理端依赖清单并补齐门禁",
                "--body-env",
                "PR_BODY",
                "--head-ref",
                "feat/pr-check",
                "--base-sha",
                base_sha,
                "--head-sha",
                head_sha,
                "--json",
            ],
            wt,
            env={"PR_BODY": "## 需求与改动范围\n- 更新管理端依赖清单并验证热点文件识别。"},
        )
        res = json.loads(proc.stdout)
        self.assertTrue(res["ok"])
        self.assertIn("clients/admin-web/package.json", res["classified"]["hotspots"])

        # Pure English PR title fails
        bad_en = run(
            [
                sys.executable,
                str(self.repo / "tools" / "git_policy.py"),
                "--cwd",
                str(wt),
                "check-pr",
                "--title",
                "feat(web): touch package manifest",
                "--body-env",
                "PR_BODY",
                "--head-ref",
                "feat/pr-check",
                "--base-sha",
                base_sha,
                "--head-sha",
                head_sha,
            ],
            wt,
            env={"PR_BODY": "## 需求与改动范围\n- 正常中文正文描述用于单独检验英文标题拦截。"},
            check=False,
        )
        self.assertNotEqual(bad_en.returncode, 0)

        # English-only PR body fails
        bad_body = run(
            [
                sys.executable,
                str(self.repo / "tools" / "git_policy.py"),
                "--cwd",
                str(wt),
                "check-pr",
                "--title",
                "feat(web): 更新管理端依赖清单",
                "--body-env",
                "PR_BODY",
                "--head-ref",
                "feat/pr-check",
                "--base-sha",
                base_sha,
                "--head-sha",
                head_sha,
            ],
            wt,
            env={"PR_BODY": "Only English PR body without Chinese description."},
            check=False,
        )
        self.assertNotEqual(bad_body.returncode, 0)

        # Bad PR title fails
        bad = run(
            [
                sys.executable,
                str(self.repo / "tools" / "git_policy.py"),
                "--cwd",
                str(wt),
                "check-pr",
                "--title",
                "update stuff",
                "--head-ref",
                "feat/pr-check",
                "--base-sha",
                base_sha,
                "--head-sha",
                head_sha,
            ],
            wt,
            check=False,
        )
        self.assertNotEqual(bad.returncode, 0)


if __name__ == "__main__":
    unittest.main()
