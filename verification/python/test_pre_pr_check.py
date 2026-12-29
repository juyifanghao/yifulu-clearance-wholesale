"""Unit tests for `tools/pre_pr_check.py` scope detection and CI-mirror planning."""
from __future__ import annotations

import json
import os
import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
if str(ROOT / "tools") not in sys.path:
    sys.path.insert(0, str(ROOT / "tools"))

import build_console  # noqa: E402
import pre_pr_check  # noqa: E402


class PrePrCheckTest(unittest.TestCase):
    def test_docs_only_change_runs_minimal_fast_gates(self) -> None:
        scope = pre_pr_check.classify_changes(["docs/README.md", "AGENTS.md"])
        self.assertFalse(scope.java)
        self.assertFalse(scope.frontend)
        self.assertFalse(scope.api_or_contract)
        self.assertTrue(scope.docs_or_migration)

        names = [s.name for s in pre_pr_check.build_plan(scope)]
        self.assertEqual(names, ["worktree-overlap", "delivery-and-migration-lock"])

    def test_java_only_change_triggers_maven_and_generated_drift_without_fe_checks(self) -> None:
        scope = pre_pr_check.classify_changes([
            "market-case/src/main/java/com/yifulu/market/cases/OrderCases.java",
        ])
        self.assertTrue(scope.java)
        self.assertFalse(scope.frontend)

        names = [s.name for s in pre_pr_check.build_plan(scope)]
        self.assertIn("spotless-check", names)
        self.assertIn("verify-contracts", names)
        self.assertIn("generated-zero-drift", names)
        self.assertNotIn("fe-gates-and-parity", names)
        self.assertIn("maven-test", names)
        self.assertNotIn("fe-build", names)
        self.assertLess(names.index("verify-contracts"), names.index("generated-zero-drift"))

    def test_api_dto_change_triggers_verify_contracts_and_zero_drift(self) -> None:
        scope = pre_pr_check.classify_changes([
            "market-api/src/main/java/com/yifulu/market/api/dto/TradeOrderResponseDTO.java",
        ])
        self.assertTrue(scope.java)
        self.assertTrue(scope.api_or_contract)

        names = [s.name for s in pre_pr_check.build_plan(scope)]
        self.assertIn("verify-contracts", names)
        self.assertIn("generated-zero-drift", names)
        self.assertNotIn("client-contracts", names)

    def test_frontend_change_skips_maven_and_runs_fe_build_and_unit_tests(self) -> None:
        scope = pre_pr_check.classify_changes([
            "clients/admin-web/src/pages/merchant/InquiriesPage.tsx",
        ])
        self.assertFalse(scope.java)
        self.assertTrue(scope.frontend)

        names = [s.name for s in pre_pr_check.build_plan(scope)]
        self.assertNotIn("spotless-check", names)
        self.assertNotIn("maven-test", names)
        self.assertIn("fe-build", names)
        self.assertIn("fe-gates-and-parity", names)
        self.assertNotIn("client-contracts", names)

    def test_migration_and_tools_changes_trigger_python_and_delivery_gates(self) -> None:
        scope = pre_pr_check.classify_changes(["db/migration-v2/V5__query_pushdown_indexes.sql", "tools/pre_pr_check.py"])
        self.assertTrue(scope.python_or_git)
        self.assertTrue(scope.docs_or_migration)

        names = [s.name for s in pre_pr_check.build_plan(scope)]
        self.assertIn("python-tests", names)
        self.assertIn("delivery-and-migration-lock", names)

    def test_full_and_skip_maven_flags(self) -> None:
        scope = pre_pr_check.classify_changes([])
        full_names = [s.name for s in pre_pr_check.build_plan(scope, full=True)]
        self.assertIn("maven-verify", full_names)
        self.assertIn("http-acceptance", full_names)

        no_mvn_names = [s.name for s in pre_pr_check.build_plan(scope, run_all=True, skip_maven=True)]
        self.assertNotIn("spotless-check", no_mvn_names)
        self.assertNotIn("maven-test", no_mvn_names)
        self.assertNotIn("verify-contracts", no_mvn_names)
        self.assertIn("fe-gates-and-parity", no_mvn_names)

    def test_githooks_crlf_counterexample_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            hooks = tmp_path / ".githooks"
            hooks.mkdir()
            (hooks / "pre-commit").write_bytes(b"#!/bin/sh\r\necho hi\r\n")
            ok, msg = pre_pr_check.check_githooks_lf(tmp_path)
            self.assertFalse(ok)
            self.assertIn("pre-commit", msg)

            (hooks / "pre-commit").write_bytes(b"#!/bin/sh\necho hi\n")
            ok2, _ = pre_pr_check.check_githooks_lf(tmp_path)
            self.assertTrue(ok2)

    def test_resolve_mvn_falls_back_to_maven_home(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bin_dir = pathlib.Path(tmp) / "bin"
            bin_dir.mkdir()
            fake_mvn = bin_dir / "mvn.cmd"
            fake_mvn.write_text("@echo off\n", encoding="utf-8")
            orig_which = pre_pr_check.shutil.which
            try:
                pre_pr_check.shutil.which = lambda _name: None  # type: ignore[assignment]
                resolved = pre_pr_check._resolve_tool("mvn", env={"MAVEN_HOME": tmp})
                self.assertEqual(pathlib.Path(resolved), fake_mvn)
            finally:
                pre_pr_check.shutil.which = orig_which  # type: ignore[assignment]


    def test_fresh_worktree_missing_node_modules_schedules_fe_install_for_frontend_only(self) -> None:
        fe_scope = pre_pr_check.classify_changes(["clients/admin-web/src/pages/Products.tsx"])
        fe_names = [s.name for s in pre_pr_check.build_plan(fe_scope, has_fe_node_modules=False)]
        self.assertIn("fe-install", fe_names)
        self.assertLess(fe_names.index("fe-install"), fe_names.index("fe-gates-and-parity"))

        java_scope = pre_pr_check.classify_changes(["market-case/src/main/java/com/yifulu/market/cases/OrderCases.java"])
        java_names = [s.name for s in pre_pr_check.build_plan(java_scope, has_fe_node_modules=False)]
        self.assertNotIn("fe-install", java_names)

        doc_scope = pre_pr_check.classify_changes(["docs/README.md"])
        doc_names = [s.name for s in pre_pr_check.build_plan(doc_scope, has_fe_node_modules=False)]
        self.assertNotIn("fe-install", doc_names)
        self.assertNotIn("readability-ratchet", doc_names)

    def test_slimmed_plan_excludes_retired_ratchets_and_uses_maven_contract_check(self) -> None:
        tools_scope = pre_pr_check.classify_changes(["tools/pre_pr_check.py"])
        plan = pre_pr_check.build_plan(tools_scope, has_fe_node_modules=False, base_ref="origin/main")
        names = [s.name for s in plan]
        self.assertNotIn("fe-install", names)
        self.assertIn("python-tests", names)
        self.assertNotIn("readability-ratchet", names)
        self.assertNotIn("baseline-counts", names)
        self.assertNotIn("client-contracts", names)

        java_plan = pre_pr_check.build_plan(pre_pr_check.classify_changes(["market-case/src/main/java/Foo.java"]))
        verify_step = next(s for s in java_plan if s.name == "verify-contracts")
        self.assertIn("OpenApiExportRunnerTest", " ".join(verify_step.command))
        self.assertNotIn("ApiDocumentationGateTest", " ".join(verify_step.command))
        self.assertNotIn("tools/verify.py", " ".join(verify_step.command))

    def test_l1_tier_targets_touched_maven_modules_fe_fast_checks_and_python_tests(self) -> None:
        java_scope = pre_pr_check.classify_changes([
            "market-case/src/main/java/com/yifulu/market/cases/OrderCases.java",
            "market-domain/src/main/java/com/yifulu/market/domain/order/Order.java",
        ])
        self.assertEqual(java_scope.java_modules, ("market-domain", "market-case"))
        l1_java = pre_pr_check.build_plan(java_scope, tier="l1")
        names = [s.name for s in l1_java]
        self.assertEqual(names, ["worktree-overlap", "spotless-l1-check", "maven-l1-compile"])
        compile_step = next(s for s in l1_java if s.name == "maven-l1-compile")
        self.assertIn("-pl", compile_step.command)
        self.assertIn("market-domain,market-case", compile_step.command)
        self.assertIn("-am", compile_step.command)
        self.assertIn("test-compile", compile_step.command)
        self.assertEqual(compile_step.depends_on, ("spotless-l1-check",))

        fe_scope = pre_pr_check.classify_changes(["clients/admin-web/src/pages/Products.tsx"])
        l1_fe = [s.name for s in pre_pr_check.build_plan(fe_scope, tier="l1")]
        self.assertEqual(l1_fe, ["worktree-overlap", "fe-l1-lint", "fe-l1-arch", "fe-l1-mp-checkjs"])

        py_scope = pre_pr_check.classify_changes(["tools/pre_pr_check.py"])
        self.assertEqual(py_scope.python_test_files, ("verification/python/test_pre_pr_check.py",))
        l1_py = pre_pr_check.build_plan(py_scope, tier="l1")
        py_step = next(s for s in l1_py if s.name == "python-l1-tests")
        self.assertIn("verification/python/test_pre_pr_check.py", py_step.command)
        self.assertNotIn("discover", py_step.command)

    def test_l3_tier_matches_full_and_parallel_dag_respects_dependencies_and_fail_fast(self) -> None:
        l3_plan = pre_pr_check.build_plan(pre_pr_check.classify_changes([]), tier="l3")
        by_name = {s.name: s for s in l3_plan}
        self.assertIn("maven-verify", by_name)
        self.assertIn("http-acceptance", by_name)
        self.assertIn("verify-contracts", by_name["generated-zero-drift"].depends_on)
        self.assertIn("spotless-check", by_name["maven-verify"].depends_on)
        self.assertIn("maven-verify", by_name["http-acceptance"].depends_on)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            marker = tmp_path / "order.log"
            steps = [
                pre_pr_check.GateStep(
                    name="root-a",
                    command=(sys.executable, "-c", f"import pathlib; pathlib.Path({str(marker)!r}).open('a').write('A\\n')"),
                    fix_hint="a",
                ),
                pre_pr_check.GateStep(
                    name="root-b",
                    command=(sys.executable, "-c", "import time; time.sleep(0.05)"),
                    fix_hint="b",
                ),
                pre_pr_check.GateStep(
                    name="child-after-a",
                    command=(sys.executable, "-c", f"import pathlib; pathlib.Path({str(marker)!r}).open('a').write('C\\n')"),
                    fix_hint="c",
                    depends_on=("root-a",),
                ),
            ]
            rc, results, _ = pre_pr_check.execute_plan(steps, tmp_path, jobs=3)
            self.assertEqual(rc, 0)
            self.assertEqual({r.name for r in results}, {"root-a", "root-b", "child-after-a"})
            self.assertEqual(marker.read_text(encoding="utf-8").splitlines(), ["A", "C"])

            fail_steps = [
                pre_pr_check.GateStep(
                    name="boom",
                    command=(sys.executable, "-c", "import sys; sys.exit(2)"),
                    fix_hint="fix boom",
                ),
                pre_pr_check.GateStep(
                    name="dependent-skipped",
                    command=(sys.executable, "-c", "print('should not run')"),
                    fix_hint="skip",
                    depends_on=("boom",),
                ),
            ]
            rc_fail, fail_results, _ = pre_pr_check.execute_plan(fail_steps, tmp_path, jobs=2)
            self.assertEqual(rc_fail, 2)
            status_map = {r.name: r.status for r in fail_results}
            self.assertEqual(status_map["boom"], "FAIL")
            self.assertEqual(status_map["dependent-skipped"], "SKIP")

            # Cyclic dependencies must fail closed (never rc=0)
            cycle_steps = [
                pre_pr_check.GateStep(name="cyc-a", command=(sys.executable, "-c", "pass"), fix_hint="a", depends_on=("cyc-b",)),
                pre_pr_check.GateStep(name="cyc-b", command=(sys.executable, "-c", "pass"), fix_hint="b", depends_on=("cyc-a",)),
            ]
            rc_cycle, cycle_results, _ = pre_pr_check.execute_plan(cycle_steps, tmp_path, jobs=2)
            self.assertNotEqual(rc_cycle, 0)
            self.assertEqual({r.status for r in cycle_results}, {"SKIP"})

    def test_l2_and_l3_dag_edges_prevent_contract_and_console_races(self) -> None:
        both_scope = pre_pr_check.classify_changes([
            "market-api/src/main/java/com/yifulu/market/api/dto/Foo.java",
            "clients/admin-web/src/pages/Products.tsx",
        ])
        l2_by_name = {s.name: s for s in pre_pr_check.build_plan(both_scope, tier="l2")}
        self.assertIn("verify-contracts", l2_by_name["generated-zero-drift"].depends_on)
        self.assertIn("spotless-check", l2_by_name["verify-contracts"].depends_on)
        self.assertNotIn("verify-contracts", l2_by_name["fe-build"].depends_on)
        self.assertNotIn("verify-contracts", l2_by_name["fe-gates-and-parity"].depends_on)
        self.assertIn("--maxWorkers=4", l2_by_name["fe-gates-and-parity"].command)
        self.assertIn("verify-contracts", l2_by_name["maven-test"].depends_on)
        self.assertIn("fe-build", l2_by_name["maven-test"].depends_on)
        self.assertIn("fe-build", l2_by_name["delivery-and-migration-lock"].depends_on)
        self.assertNotIn("client-contracts", l2_by_name)

        l3_by_name = {s.name: s for s in pre_pr_check.build_plan(both_scope, tier="l3")}
        self.assertIn("verify-contracts", l3_by_name["maven-verify"].depends_on)
        self.assertIn("http-acceptance", l3_by_name["delivery-and-migration-lock"].depends_on)

        # fe-install must go through build_console.py --install-only to protect shared junctions
        fe_scope = pre_pr_check.classify_changes(["clients/admin-web/src/App.tsx"])
        for t in ("l1", "l2"):
            inst = next(s for s in pre_pr_check.build_plan(fe_scope, tier=t, has_fe_node_modules=False) if s.name == "fe-install")
            self.assertEqual(inst.command[1:], ("tools/build_console.py", "--install-only"))

    def test_api_markdown_docs_vs_generated_contract_json_and_tool_mappings(self) -> None:
        md_scope = pre_pr_check.classify_changes([
            "docs/api/README.md",
            "docs/api/read-visibility.md",
            "docs/api/request-contracts.md",
        ])
        self.assertFalse(md_scope.api_or_contract)
        self.assertFalse(md_scope.frontend)
        self.assertTrue(md_scope.docs_or_migration)
        self.assertEqual(
            [s.name for s in pre_pr_check.build_plan(md_scope)],
            ["worktree-overlap", "delivery-and-migration-lock"],
        )

        for contract in ("docs/api/openapi.json", "docs/api/command-registry.json"):
            c_scope = pre_pr_check.classify_changes([contract])
            self.assertTrue(c_scope.api_or_contract, contract)
            self.assertTrue(c_scope.frontend, contract)
            self.assertFalse(c_scope.mini_program, contract)

        self.assertEqual(
            pre_pr_check.classify_changes(["tools/check_prod_env.py"]).python_test_files,
            ("verification/python/test_check_prod_env.py",),
        )
        self.assertEqual(
            pre_pr_check.classify_changes(["tools/check_delivery.py"]).python_test_files,
            ("verification/python/test_ci_scope_and_parallel.py",),
        )

    def test_mini_program_only_scope_runs_targeted_mp_checks_and_l3_runs_full(self) -> None:
        mp_scope = pre_pr_check.classify_changes(["clients/mini-program/pages/home/index.js"])
        self.assertTrue(mp_scope.frontend)
        self.assertTrue(mp_scope.mini_program)

        l1_names = [s.name for s in pre_pr_check.build_plan(mp_scope, tier="l1")]
        self.assertEqual(l1_names, ["worktree-overlap", "fe-l1-mp-checkjs"])

        l2_plan = pre_pr_check.build_plan(mp_scope, tier="l2", cwd=ROOT)
        l2_by_name = {s.name: s for s in l2_plan}
        self.assertNotIn("fe-build", l2_by_name)
        self.assertNotIn("fe-arch", l2_by_name)
        self.assertIn("mp-checkjs", l2_by_name)
        self.assertIn("mp-unit-tests", l2_by_name)
        self.assertIn("mp-vitest", l2_by_name)
        self.assertIn("--maxWorkers=4", l2_by_name["mp-vitest"].command)
        self.assertTrue(any("mp-wechat-phone-auth.test.mjs" in a for a in l2_by_name["mp-unit-tests"].command))
        self.assertIn("tests/mp-batch1-compliance-and-service.test.ts", l2_by_name["mp-vitest"].command)

        # Mixed mini-program + admin-web falls back to full FE build/arch/tests
        mixed = pre_pr_check.classify_changes([
            "clients/mini-program/pages/home/index.js",
            "clients/admin-web/src/App.tsx",
        ])
        self.assertFalse(mixed.mini_program)
        mixed_names = [s.name for s in pre_pr_check.build_plan(mixed, tier="l2", cwd=ROOT)]
        self.assertIn("fe-build", mixed_names)
        self.assertIn("fe-arch", mixed_names)
        self.assertIn("fe-gates-and-parity", mixed_names)

        # L3 always runs full FE suite even for mini-program-only diffs
        l3_names = [s.name for s in pre_pr_check.build_plan(mp_scope, tier="l3", cwd=ROOT)]
        self.assertIn("fe-build", l3_names)
        self.assertIn("fe-gates-and-parity", l3_names)

    def test_build_console_node_modules_fresh_checks_content_not_only_mtime(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web = pathlib.Path(tmp)
            bin_dir = web / "node_modules" / ".bin"
            bin_dir.mkdir(parents=True)
            suffix = ".cmd" if sys.platform == "win32" else ""
            for tool in ("oxlint", "tsc", "vite"):
                (bin_dir / f"{tool}{suffix}").write_text("ok", encoding="utf-8")

            pkg_lock, inst_lock = web / "package-lock.json", web / "node_modules" / ".package-lock.json"
            def write_locks(pkg: dict, inst: dict) -> None:
                pkg_lock.write_text(json.dumps(pkg), encoding="utf-8")
                inst_lock.write_text(json.dumps(inst), encoding="utf-8")
                os.utime(inst_lock, (1000, 1000))
                os.utime(pkg_lock, (2000, 2000))

            base_pkg = {"lockfileVersion": 3, "packages": {"": {"dependencies": {"react": "19.3.1"}},
                        "node_modules/react": {"version": "19.3.1", "integrity": "sha512-abc"},
                        "node_modules/@rollup/rollup-linux-x64-gnu": {"version": "4.0.0", "optional": True}}}
            base_inst = {"lockfileVersion": 3, "packages": {"node_modules/react": {"version": "19.3.1", "integrity": "sha512-abc"}}}
            write_locks(base_pkg, base_inst)
            self.assertTrue(build_console._node_modules_fresh(web))

            write_locks({"lockfileVersion": 3, "packages": {"node_modules/react": {"version": "19.3.2", "integrity": "sha512-def"}}}, base_inst)
            self.assertFalse(build_console._node_modules_fresh(web))

            # Even when installed_lock mtime is newer, content mismatch must fail
            os.utime(pkg_lock, (1000, 1000))
            os.utime(inst_lock, (3000, 3000))
            self.assertFalse(build_console._node_modules_fresh(web))

            # Missing .package-lock.json must fail when package-lock.json exists
            inst_lock.unlink()
            self.assertFalse(build_console._node_modules_fresh(web))

            # Empty packages dicts must be rejected
            self.assertFalse(build_console._lockfiles_equivalent({"lockfileVersion": 3, "packages": {}}, {"lockfileVersion": 3, "packages": {}}))

            # Optional package matching current host os/cpu must exist; non-matching or negated may be absent
            opt_win = {"lockfileVersion": 3, "packages": {
                "node_modules/react": {"version": "19.3.1", "integrity": "sha512-abc"},
                "node_modules/esbuild-win": {"version": "0.24.0", "optional": True, "os": ["win32"], "cpu": ["x64"]},
            }}
            self.assertFalse(build_console._lockfiles_equivalent(opt_win, base_inst, host_os="win32", host_cpu="x64"))
            self.assertTrue(build_console._lockfiles_equivalent(opt_win, base_inst, host_os="linux", host_cpu="x64"))
            opt_neg = {"lockfileVersion": 3, "packages": {
                "node_modules/react": {"version": "19.3.1", "integrity": "sha512-abc"},
                "node_modules/esbuild-other": {"version": "0.24.0", "optional": True, "os": ["!win32"]},
            }}
            self.assertTrue(build_console._lockfiles_equivalent(opt_neg, base_inst, host_os="linux", host_cpu="x64"))

            # Synthetic lockfiles containing packages[""] detect direct-dep specifier changes
            inst_root = {"lockfileVersion": 3, "packages": {"": {"dependencies": {"react": "19.3.1"}}, "node_modules/react": {"version": "19.3.1", "integrity": "sha512-abc"}}}
            pkg_root = {"lockfileVersion": 3, "packages": {"": {"dependencies": {"react": "^19.3.1"}}, "node_modules/react": {"version": "19.3.1", "integrity": "sha512-abc"}}}
            write_locks(pkg_root, inst_root)
            self.assertFalse(build_console._node_modules_fresh(web))

            write_locks(base_pkg, base_inst)
            (bin_dir / f"vite{suffix}").unlink()
            self.assertFalse(build_console._node_modules_fresh(web))

            # --install-only unlinks shared junction/symlink and calls only `npm ci` (no lint/build)
            calls: list[list[str]] = []
            unlinked: list[pathlib.Path] = []
            orig_web, orig_run, orig_unlink, orig_which = build_console.WEB, build_console.run, build_console._unlink_shared_node_modules, build_console.shutil.which
            try:
                build_console.WEB = web
                build_console.run = lambda cmd, env=None: calls.append(cmd)  # type: ignore[assignment]
                build_console._unlink_shared_node_modules = lambda p: unlinked.append(p)  # type: ignore[assignment]
                build_console.shutil.which = lambda _n: "npm"  # type: ignore[assignment]
                build_console.main(["--install-only"])
            finally:
                build_console.WEB, build_console.run, build_console._unlink_shared_node_modules, build_console.shutil.which = orig_web, orig_run, orig_unlink, orig_which
            self.assertEqual(unlinked, [web / "node_modules"])
            self.assertEqual(calls, [["npm", "ci"]])

    def test_missing_executable_returns_127_without_crashing_worker_pool(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            steps = [
                pre_pr_check.GateStep(
                    name="missing-bin",
                    command=("__nonexistent_binary_xyz_12345__", "--version"),
                    fix_hint="install tool",
                )
            ]
            rc, results, _ = pre_pr_check.execute_plan(steps, pathlib.Path(tmp), jobs=2)
            self.assertEqual(rc, 127)
            self.assertEqual(results[0].status, "FAIL")


if __name__ == "__main__":
    unittest.main()
