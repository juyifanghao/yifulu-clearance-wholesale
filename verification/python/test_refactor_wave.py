"""Unit and real-Git E2E tests for `tools/refactor_wave.py` (5-pillar wave refactoring engine)."""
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
if str(REPO_ROOT / "tools") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "tools"))

import git_policy  # noqa: E402
import refactor_wave  # noqa: E402
import worktree  # noqa: E402


def _run(cmd: list[str], cwd: pathlib.Path, check: bool = True) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        cmd,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if check and proc.returncode != 0:
        raise AssertionError(f"Command {cmd} failed ({proc.returncode}):\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
    return proc


class RefactorWavePlanValidationTests(unittest.TestCase):
    def test_repository_deep_refactor_plan_passes_all_gates(self) -> None:
        plan_path = REPO_ROOT / "docs" / "engineering" / "refactor-wave-plan.json"
        self.assertTrue(plan_path.is_file(), f"Missing wave plan: {plan_path}")
        plan = refactor_wave.load_plan(plan_path)
        report = refactor_wave.validate_plan(plan)
        self.assertTrue(report.ok, f"Unexpected validation errors: {report.errors}")
        self.assertGreaterEqual(report.active_slices, 5)
        self.assertGreaterEqual(report.deferred_slices, 2)
        self.assertGreater(report.pruned_hours, 0.0)

    def test_spec_first_gate_rejects_slice_without_executable_specs(self) -> None:
        plan = {
            "waves": [
                {
                    "id": "w-bad-spec",
                    "rollup_branch": "refactor/w-bad-spec-rollup",
                    "rollup_pr_title": "refactor(wave): 测试规格前置校验",
                    "slices": [
                        {
                            "id": "s1",
                            "priority": "P0_MUST",
                            "estimated_hours": 1.0,
                            "branch": "refactor/s1-no-specs",
                            "owner_paths": ["market-case/src/main/java/com/yifulu/market/cases"],
                            "acceptance_specs": [],
                        }
                    ],
                }
            ]
        }
        report = refactor_wave.validate_plan(plan)
        self.assertFalse(report.ok)
        self.assertTrue(any("Spec-First" in err for err in report.errors), report.errors)

    def test_parallel_wave_rejects_overlapping_owner_paths_and_hotspot_collisions(self) -> None:
        plan = {
            "waves": [
                {
                    "id": "w-conflict",
                    "rollup_branch": "refactor/w-conflict-rollup",
                    "rollup_pr_title": "refactor(wave): 测试并发边界冲突校验",
                    "slices": [
                        {
                            "id": "s-left",
                            "priority": "P0_MUST",
                            "estimated_hours": 1.0,
                            "branch": "refactor/s-left",
                            "owner_paths": ["clients/admin-web/src/domain"],
                            "allowed_hotspots": ["clients/admin-web/package.json"],
                            "acceptance_specs": [{"id": "a", "tier": "l1", "command": ["echo", "ok"]}],
                        },
                        {
                            "id": "s-right",
                            "priority": "P0_MUST",
                            "estimated_hours": 1.0,
                            "branch": "refactor/s-right",
                            "owner_paths": ["clients/admin-web/src/domain/orderModel.ts"],
                            "allowed_hotspots": ["clients/admin-web/package.json"],
                            "acceptance_specs": [{"id": "b", "tier": "l1", "command": ["echo", "ok"]}],
                        },
                    ],
                }
            ]
        }
        report = refactor_wave.validate_plan(plan)
        self.assertFalse(report.ok)
        self.assertTrue(any("parallel conflict" in err for err in report.errors), report.errors)
        self.assertTrue(any("hotspot collision" in err for err in report.errors), report.errors)

    def test_deferred_slice_is_pruned_and_ignored_unless_opted_in(self) -> None:
        plan = {
            "waves": [
                {
                    "id": "w-prune",
                    "rollup_branch": "refactor/w-prune-rollup",
                    "rollup_pr_title": "refactor(wave): 测试范围剪枝策略",
                    "slices": [
                        {
                            "id": "s-active",
                            "priority": "P0_MUST",
                            "estimated_hours": 1.5,
                            "branch": "refactor/s-active",
                            "owner_paths": ["clients/admin-web/src/domain"],
                            "acceptance_specs": [{"id": "ok", "tier": "l1", "command": ["echo", "ok"]}],
                        },
                        {
                            "id": "s-deferred",
                            "priority": "DEFERRED",
                            "estimated_hours": 6.0,
                            "branch": "refactor/s-deferred",
                            "owner_paths": ["clients/admin-web/src/domain/orderModel.ts"],
                            "acceptance_specs": [{"id": "ok2", "tier": "l1", "command": ["echo", "ok"]}],
                        },
                    ],
                }
            ]
        }
        default_report = refactor_wave.validate_plan(plan, include_deferred=False)
        self.assertTrue(default_report.ok, default_report.errors)
        self.assertEqual(default_report.active_slices, 1)
        self.assertEqual(default_report.deferred_slices, 1)
        self.assertEqual(default_report.pruned_hours, 6.0)

        opted_in = refactor_wave.validate_plan(plan, include_deferred=True)
        self.assertFalse(opted_in.ok)

    def test_node_modules_link_skips_empty_or_incomplete_source(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            primary = root / "primary"
            target = root / "target"
            (primary / "clients" / "admin-web" / "node_modules").mkdir(parents=True)
            (primary / "clients" / "admin-web" / "package-lock.json").write_text("{}", encoding="utf-8")
            (target / "clients" / "admin-web").mkdir(parents=True)
            (target / "clients" / "admin-web" / "package-lock.json").write_text("{}", encoding="utf-8")

            state = refactor_wave.maybe_link_admin_web_node_modules(primary, target)
            self.assertEqual(state, "skipped-incomplete-source")
            self.assertFalse((target / "clients" / "admin-web" / "node_modules").exists())

    def test_directory_contained_hotspot_collision_is_caught(self) -> None:
        plan = {
            "waves": [
                {
                    "id": "w-dir-hot",
                    "rollup_branch": "refactor/w-dir-hot-rollup",
                    "rollup_pr_title": "refactor(wave): 测试目录热点冲突检测",
                    "slices": [
                        {
                            "id": "s-dir",
                            "priority": "P0_MUST",
                            "estimated_hours": 1.0,
                            "branch": "refactor/s-dir",
                            "owner_paths": ["clients/admin-web/src/domain"],
                            "acceptance_specs": [{"id": "a", "tier": "l1", "command": ["python", "-c", "pass"]}],
                        },
                        {
                            "id": "s-other",
                            "priority": "P0_MUST",
                            "estimated_hours": 1.0,
                            "branch": "refactor/s-other",
                            "owner_paths": ["clients/mini-program"],
                            "allowed_hotspots": ["clients/admin-web/src/domain/errorCatalog.ts"],
                            "acceptance_specs": [{"id": "b", "tier": "l1", "command": ["python", "-c", "pass"]}],
                        },
                    ],
                }
            ]
        }
        report = refactor_wave.validate_plan(plan)
        self.assertFalse(report.ok)
        self.assertTrue(any("hotspot collision" in e and "errorCatalog.ts" in e for e in report.errors), report.errors)

    def test_resolve_spec_command_uses_current_python_and_resolved_tools(self) -> None:
        self.assertEqual(refactor_wave.resolve_spec_command(["python", "-V"]), [sys.executable, "-V"])
        self.assertEqual(refactor_wave.resolve_spec_command(["python3", "-V"]), [sys.executable, "-V"])

    def test_quality_gate_core_four_gates_and_caching(self) -> None:
        qg = (REPO_ROOT / ".github" / "workflows" / "quality-gate.yml").read_text(encoding="utf-8")
        for gate in ("gate-backend-unit:", "gate-frontend:", "gate-mysql-it:", "gate-docker-smoke:"):
            self.assertIn(gate, qg)
        self.assertIn("path: market-app/target/surefire-reports/", qg)
        self.assertIn("docker/build-push-action@v6", qg)
        self.assertIn("if: always() && !cancelled()", qg)
        self.assertGreaterEqual(qg.count("python -m pip install -r tools/requirements.txt"), 3)
        self.assertGreaterEqual(qg.count("cache: maven"), 2)
        self.assertNotIn("tools/verify.py", qg)
        self.assertNotIn(".build/", qg)


class RealGitWaveOrchestratorTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="yifulu-wave-e2e-")
        self.root = pathlib.Path(self._tmp.name)
        self.remote = self.root / "remote.git"
        self.repo = self.root / "workspace" / "repo"
        self.repo.parent.mkdir(parents=True, exist_ok=True)

        _run(["git", "init", "--bare", "--initial-branch=main", str(self.remote)], self.root)
        _run(["git", "clone", str(self.remote), str(self.repo)], self.root)
        _run(["git", "config", "user.name", "Wave Tester"], self.repo)
        _run(["git", "config", "user.email", "wave@example.com"], self.repo)

        (self.repo / "tools").mkdir()
        for tool_name in ("git_policy.py", "worktree.py", "pre_pr_check.py", "refactor_wave.py"):
            shutil.copy2(REPO_ROOT / "tools" / tool_name, self.repo / "tools" / tool_name)
        (self.repo / ".githooks").mkdir()
        for hook_name in ("pre-commit", "commit-msg", "pre-push"):
            dst = self.repo / ".githooks" / hook_name
            shutil.copy2(REPO_ROOT / ".githooks" / hook_name, dst)
            try:
                dst.chmod(0o755)
            except OSError:
                pass
        (self.repo / "module-a").mkdir()
        (self.repo / "module-b").mkdir()
        (self.repo / "module-a" / "a.txt").write_text("base-a\n", encoding="utf-8")
        (self.repo / "module-b" / "b.txt").write_text("base-b\n", encoding="utf-8")
        _run(["git", "add", "-A"], self.repo)
        _run(["git", "commit", "-m", "chore(repo): seed wave orchestrator test repo"], self.repo)
        _run(["git", "push", "-u", "origin", "main"], self.repo)

        self.assertEqual(worktree.main(["--cwd", str(self.repo), "setup-hooks"]), 0)

        self.plan_path = self.root / "wave-plan.json"
        self.plan_path.write_text(
            json.dumps(
                {
                    "schemaVersion": 1,
                    "waves": [
                        {
                            "id": "w-demo",
                            "goal": "并发改造 module-a 与 module-b 并合批交付",
                            "rollup_branch": "refactor/w-demo-rollup",
                            "rollup_pr_title": "refactor(w-demo): 合批交付模块A与模块B并行重构",
                            "slices": [
                                {
                                    "id": "slice-a",
                                    "priority": "P0_MUST",
                                    "estimated_hours": 1.0,
                                    "branch": "refactor/w-demo-slice-a",
                                    "summary": "更新模块 A 文件",
                                    "owner_paths": ["module-a"],
                                    "acceptance_specs": [{"id": "spec-a", "tier": "l1", "command": [sys.executable, "-c", "print('a')"]}],
                                },
                                {
                                    "id": "slice-b",
                                    "priority": "P0_MUST",
                                    "estimated_hours": 1.0,
                                    "branch": "refactor/w-demo-slice-b",
                                    "summary": "更新模块 B 文件",
                                    "owner_paths": ["module-b"],
                                    "acceptance_specs": [{"id": "spec-b", "tier": "l1", "command": [sys.executable, "-c", "print('b')"]}],
                                },
                            ],
                        }
                    ],
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_spawn_and_rollup_merges_clean_slices_and_rejects_overlap(self) -> None:
        rc_spawn = refactor_wave.main([
            "--cwd",
            str(self.repo),
            "spawn",
            str(self.plan_path),
            "--wave",
            "w-demo",
            "--base",
            "origin/main",
        ])
        self.assertEqual(rc_spawn, 0)

        wt_a = self.repo.parent / ".worktrees" / "refactor-w-demo-slice-a"
        wt_b = self.repo.parent / ".worktrees" / "refactor-w-demo-slice-b"
        self.assertTrue(wt_a.is_dir())
        self.assertTrue(wt_b.is_dir())

        # Commit disjoint changes in each isolated slice worktree
        (wt_a / "module-a" / "a.txt").write_text("refactored-a\n", encoding="utf-8")
        _run(["git", "add", "module-a/a.txt"], wt_a)
        _run(["git", "commit", "-m", "refactor(module-a): update slice a implementation"], wt_a)

        (wt_b / "module-b" / "b.txt").write_text("refactored-b\n", encoding="utf-8")
        _run(["git", "add", "module-b/b.txt"], wt_b)
        _run(["git", "commit", "-m", "refactor(module-b): update slice b implementation"], wt_b)

        # Verify Chinese filename inside owner_paths passes --enforce-scope (core.quotepath=false)
        (wt_a / "module-a" / "中文文档.md").write_text("ok\n", encoding="utf-8")
        _run(["git", "add", "module-a/中文文档.md"], wt_a)
        _run(["git", "commit", "-m", "refactor(module-a): add Chinese doc inside owner path"], wt_a)

        touched_a, errs_a = refactor_wave._collect_touched_files_strict(wt_a, "origin/main")
        self.assertEqual(errs_a, [])
        self.assertIn("module-a/中文文档.md", touched_a)
        self.assertTrue(refactor_wave.file_matches_owner_paths("module-a/中文文档.md", ["module-a"]))

        # Verify L2 tier runs BOTH l1 and l2 specs (not silently skipped)
        marker_file = self.root / "l2-ran.txt"
        sl_l2 = {
            "id": "slice-a",
            "owner_paths": ["module-a"],
            "allowed_hotspots": ["tools/pre_pr_check.py"],
            "acceptance_specs": [
                {"id": "s-l1", "tier": "l1", "command": ["python", "-c", "print('l1')"]},
                {
                    "id": "s-l2",
                    "tier": "l2",
                    "command": ["python", "-c", f"import pathlib; pathlib.Path({str(marker_file)!r}).write_text('ran')"],
                },
            ],
        }
        # Stub out pre_pr_check in the temp worktree so we verify spec execution cleanly without repo-wide gates
        (wt_a / "tools" / "pre_pr_check.py").write_text("import sys; sys.exit(0)\n", encoding="utf-8")
        res_l2 = refactor_wave._run_slice_verify(sl_l2, wt_a, tier="l2", base_ref="origin/main", enforce_scope=True, jobs=1)
        self.assertTrue(res_l2["ok"], res_l2)
        self.assertEqual(marker_file.read_text(encoding="utf-8"), "ran")
        _run(["git", "checkout", "--", "tools/pre_pr_check.py"], wt_a)

        # Roll up both slices into 1 wave PR worktree + Chinese PR body (with long realistic wave id!)
        pr_body_path = self.root / "wave-pr.md"
        rc_rollup = refactor_wave.main([
            "--cwd",
            str(self.repo),
            "rollup",
            str(self.plan_path),
            "--wave",
            "w-demo",
            "--base",
            "origin/main",
            "--pr-body-out",
            str(pr_body_path),
        ])
        self.assertEqual(rc_rollup, 0)

        rollup_wt = self.repo.parent / ".worktrees" / "refactor-w-demo-rollup"
        self.assertTrue(rollup_wt.is_dir())
        self.assertEqual((rollup_wt / "module-a" / "a.txt").read_text(encoding="utf-8"), "refactored-a\n")
        self.assertEqual((rollup_wt / "module-b" / "b.txt").read_text(encoding="utf-8"), "refactored-b\n")

        pr_body = pr_body_path.read_text(encoding="utf-8")
        self.assertEqual(git_policy.validate_pr_body(pr_body), [])
        self.assertIn("slice-a", pr_body)
        self.assertIn("slice-b", pr_body)

        # Counterexample: if slice-b now edits module-a/a.txt too, rollup dry-run must reject real overlap
        (wt_b / "module-a" / "a.txt").write_text("sneaky-overlap\n", encoding="utf-8")
        _run(["git", "add", "module-a/a.txt"], wt_b)
        _run(["git", "commit", "-m", "refactor(module-b): touch overlapping file"], wt_b)

        rc_overlap = refactor_wave.main([
            "--cwd",
            str(self.repo),
            "rollup",
            str(self.plan_path),
            "--wave",
            "w-demo",
            "--base",
            "origin/main",
            "--dry-run",
        ])
        self.assertNotEqual(rc_overlap, 0)


if __name__ == "__main__":
    unittest.main()
