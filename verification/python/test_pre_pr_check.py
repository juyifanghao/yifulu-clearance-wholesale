"""Unit tests for `tools/pre_pr_check.py` scope detection and CI-mirror planning."""
from __future__ import annotations

import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
if str(ROOT / "tools") not in sys.path:
    sys.path.insert(0, str(ROOT / "tools"))

import pre_pr_check  # noqa: E402


class PrePrCheckTest(unittest.TestCase):
    def test_docs_only_change_runs_minimal_fast_gates(self) -> None:
        scope = pre_pr_check.classify_changes(["docs/engineering/coding-and-api-conventions.md", "AGENTS.md"])
        self.assertFalse(scope.java)
        self.assertFalse(scope.frontend)
        self.assertFalse(scope.api_or_contract)
        self.assertTrue(scope.docs_or_migration)

        names = [s.name for s in pre_pr_check.build_plan(scope)]
        self.assertEqual(names, ["worktree-overlap", "baseline-counts", "delivery-and-migration-lock"])

    def test_java_only_change_still_triggers_fe_error_parity_and_generated_drift(self) -> None:
        scope = pre_pr_check.classify_changes([
            "market-case/src/main/java/com/yifulu/market/cases/OrderCases.java",
        ])
        self.assertTrue(scope.java)
        self.assertFalse(scope.frontend)

        names = [s.name for s in pre_pr_check.build_plan(scope)]
        self.assertIn("spotless-check", names)
        self.assertIn("verify-contracts", names)
        self.assertIn("generated-zero-drift", names)
        self.assertIn("fe-gates-and-parity", names)
        self.assertIn("maven-test", names)
        self.assertNotIn("fe-build", names)
        self.assertLess(names.index("verify-contracts"), names.index("generated-zero-drift"))

    def test_api_dto_change_triggers_client_contracts_and_verify(self) -> None:
        scope = pre_pr_check.classify_changes([
            "market-api/src/main/java/com/yifulu/market/api/dto/TradeOrderResponseDTO.java",
        ])
        self.assertTrue(scope.java)
        self.assertTrue(scope.api_or_contract)

        names = [s.name for s in pre_pr_check.build_plan(scope)]
        self.assertIn("verify-contracts", names)
        self.assertIn("generated-zero-drift", names)
        self.assertIn("client-contracts", names)

    def test_frontend_change_skips_maven_and_runs_fe_build_gates_and_contracts(self) -> None:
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
        self.assertIn("client-contracts", names)

    def test_migration_and_tools_changes_trigger_python_and_delivery_gates(self) -> None:
        scope = pre_pr_check.classify_changes(["db/migration/V5__catalog_source_keys.sql", "tools/pre_pr_check.py"])
        self.assertTrue(scope.python_or_git)
        self.assertTrue(scope.docs_or_migration)

        names = [s.name for s in pre_pr_check.build_plan(scope)]
        self.assertIn("python-tests", names)
        self.assertIn("baseline-counts", names)
        self.assertIn("delivery-and-migration-lock", names)

    def test_full_and_skip_maven_flags(self) -> None:
        scope = pre_pr_check.classify_changes([])
        full_names = [s.name for s in pre_pr_check.build_plan(scope, full=True)]
        self.assertIn("maven-verify", full_names)
        self.assertIn("http-acceptance", full_names)

        no_mvn_names = [s.name for s in pre_pr_check.build_plan(scope, run_all=True, skip_maven=True)]
        self.assertNotIn("spotless-check", no_mvn_names)
        self.assertNotIn("maven-test", no_mvn_names)
        self.assertIn("verify-contracts", no_mvn_names)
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


    def test_fresh_worktree_missing_node_modules_schedules_fe_install(self) -> None:
        scope = pre_pr_check.classify_changes(["market-case/src/main/java/com/yifulu/market/cases/OrderCases.java"])
        names = [s.name for s in pre_pr_check.build_plan(scope, has_fe_node_modules=False)]
        self.assertIn("fe-install", names)
        self.assertLess(names.index("fe-install"), names.index("fe-gates-and-parity"))

        doc_scope = pre_pr_check.classify_changes(["docs/README.md"])
        doc_names = [s.name for s in pre_pr_check.build_plan(doc_scope, has_fe_node_modules=False)]
        self.assertNotIn("fe-install", doc_names)
        self.assertNotIn("readability-ratchet", doc_names)

    def test_readability_ratchet_and_fe_install_dependency_order(self) -> None:
        tools_scope = pre_pr_check.classify_changes(["tools/readability-ratchet.json"])
        plan = pre_pr_check.build_plan(tools_scope, has_fe_node_modules=False, base_ref="origin/main")
        names = [s.name for s in plan]
        self.assertIn("fe-install", names)
        self.assertIn("python-tests", names)
        self.assertIn("readability-ratchet", names)
        self.assertLess(names.index("fe-install"), names.index("python-tests"))
        self.assertLess(names.index("fe-install"), names.index("readability-ratchet"))

        ratchet_step = next(s for s in plan if s.name == "readability-ratchet")
        self.assertIn("tools/check_readability_ratchet.py", ratchet_step.command)
        self.assertIn("--base-ref", ratchet_step.command)
        self.assertIn("origin/main", ratchet_step.command)
        self.assertIn("--allow-initial-baseline", ratchet_step.command)

        java_names = [s.name for s in pre_pr_check.build_plan(pre_pr_check.classify_changes(["market-case/src/main/java/Foo.java"]))]
        fe_names = [s.name for s in pre_pr_check.build_plan(pre_pr_check.classify_changes(["clients/mini-program/app.wxss"]))]
        self.assertIn("readability-ratchet", java_names)
        self.assertIn("readability-ratchet", fe_names)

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
        self.assertIn("verify-contracts", l2_by_name["baseline-counts"].depends_on)
        self.assertIn("verify-contracts", l2_by_name["fe-build"].depends_on)
        self.assertIn("verify-contracts", l2_by_name["fe-gates-and-parity"].depends_on)
        self.assertIn("fe-build", l2_by_name["maven-test"].depends_on)
        self.assertIn("client-contracts", l2_by_name["delivery-and-migration-lock"].depends_on)
        self.assertIn("fe-build", l2_by_name["delivery-and-migration-lock"].depends_on)

        l3_by_name = {s.name: s for s in pre_pr_check.build_plan(both_scope, tier="l3")}
        self.assertIn("http-acceptance", l3_by_name["delivery-and-migration-lock"].depends_on)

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
