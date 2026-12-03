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


if __name__ == "__main__":
    unittest.main()
