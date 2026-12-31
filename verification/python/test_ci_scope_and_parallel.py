"""Unit tests for `tools/ci_scope.py`, `tools/run_python_tests_parallel.py`, and Super-CI workflows."""
from __future__ import annotations

import pathlib
import re
import sys
import tempfile
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
if str(REPO_ROOT / "tools") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "tools"))

import ci_scope  # noqa: E402
import run_python_tests_parallel as py_par  # noqa: E402


class CiScopeClassifierTests(unittest.TestCase):
    def test_main_push_and_manual_dispatch_always_force_full(self) -> None:
        d_push = ci_scope.classify_ci_scope(["docs/README.md"], event_name="push", ref="refs/heads/main")
        self.assertEqual(d_push.mode, "full")
        self.assertTrue(all([d_push.run_backend_unit, d_push.run_frontend, d_push.run_mysql_it, d_push.run_docker_smoke]))
        self.assertFalse(d_push.openapi_changed)

        d_oa = ci_scope.classify_ci_scope(["docs/api/openapi.json"], event_name="push", ref="refs/heads/main")
        self.assertTrue(d_oa.openapi_changed)

        d_disp = ci_scope.classify_ci_scope(["docs/README.md"], event_name="workflow_dispatch", ref="refs/heads/main")
        self.assertEqual(d_disp.mode, "full")

    def test_empty_or_unclassified_paths_fail_closed_to_full(self) -> None:
        self.assertEqual(ci_scope.classify_ci_scope([], event_name="pull_request").mode, "full")
        self.assertEqual(ci_scope.classify_ci_scope(["some-new-root-module/foo.txt"], event_name="pull_request").mode, "full")

    def test_high_risk_core_files_always_force_full(self) -> None:
        for path in (
            "pom.xml",
            "Dockerfile",
            ".github/workflows/quality-gate.yml",
            "db/migration-v2/V6__add_index.sql",
            "tools/check_delivery.py",
        ):
            d = ci_scope.classify_ci_scope([path], event_name="pull_request")
            self.assertEqual(d.mode, "full", f"Expected full for {path}")
            self.assertTrue(d.run_backend_unit and d.run_frontend and d.run_mysql_it and d.run_docker_smoke)

    def test_docs_only_pr_skips_heavy_runtime_shards(self) -> None:
        d = ci_scope.classify_ci_scope(["docs/README.md", "AGENTS.md"], event_name="pull_request")
        self.assertEqual(d.mode, "scoped_pr")
        self.assertFalse(d.run_backend_unit)
        self.assertFalse(d.run_frontend)
        self.assertFalse(d.run_mysql_it)
        self.assertFalse(d.run_docker_smoke)

    def test_api_markdown_docs_are_scoped_while_generated_contracts_force_full(self) -> None:
        d_md = ci_scope.classify_ci_scope(
            ["docs/api/README.md", "docs/api/read-visibility.md", "docs/api/request-contracts.md"],
            event_name="pull_request",
        )
        self.assertEqual(d_md.mode, "scoped_pr")
        self.assertFalse(d_md.run_backend_unit)
        self.assertFalse(d_md.run_frontend)
        self.assertFalse(d_md.run_mysql_it)
        self.assertFalse(d_md.run_docker_smoke)

        for contract in ("docs/api/openapi.json", "docs/api/command-registry.json"):
            d_contract = ci_scope.classify_ci_scope([contract], event_name="pull_request")
            self.assertEqual(d_contract.mode, "full", f"Expected full for {contract}")
            self.assertTrue(
                d_contract.run_backend_unit
                and d_contract.run_frontend
                and d_contract.run_mysql_it
                and d_contract.run_docker_smoke
            )

    def test_pure_frontend_pr_runs_frontend_gate_only(self) -> None:
        d = ci_scope.classify_ci_scope(["clients/admin-web/src/pages/Products.tsx"], event_name="pull_request")
        self.assertEqual(d.mode, "scoped_pr")
        self.assertTrue(d.run_frontend)
        self.assertFalse(d.run_backend_unit)
        self.assertFalse(d.run_mysql_it)
        self.assertFalse(d.run_docker_smoke)

    def test_deploy_only_pr_runs_docker_smoke_only(self) -> None:
        d = ci_scope.classify_ci_scope(["deploy/nginx-cdn-oss.conf"], event_name="pull_request")
        self.assertEqual(d.mode, "scoped_pr")
        self.assertTrue(d.run_docker_smoke)
        self.assertFalse(d.run_backend_unit)
        self.assertFalse(d.run_frontend)
        self.assertFalse(d.run_mysql_it)

    def test_java_change_forces_full_four_gates(self) -> None:
        java_path = "market-case/src/main/java/com/yifulu/market/cases/OrderCases.java"
        self.assertTrue(ci_scope._matches_any(java_path, ci_scope.JAVA_PREFIXES))
        d = ci_scope.classify_ci_scope([java_path], event_name="pull_request")
        self.assertEqual(d.mode, "full")
        self.assertTrue(d.run_backend_unit and d.run_frontend and d.run_mysql_it and d.run_docker_smoke)
        self.assertIn("Java/API/full-stack", d.reason)


class ParallelPythonTestRunnerTests(unittest.TestCase):
    def test_discovers_repo_python_tests(self) -> None:
        found = py_par.discover_test_files(REPO_ROOT)
        self.assertGreaterEqual(len(found), 7)
        self.assertIn("verification/python/test_ci_scope_and_parallel.py", found)
        self.assertIn("verification/python/test_backup_and_restore_dr.py", found)
        self.assertIn("verification/python/test_check_prod_env.py", found)

    def test_parallel_runner_passes_all_green_and_fails_on_counterexample(self) -> None:
        with tempfile.TemporaryDirectory(prefix="yifulu-py-par-") as tmp:
            root = pathlib.Path(tmp)
            tdir = root / "tests"
            tdir.mkdir()
            (tdir / "test_ok_a.py").write_text(
                "import unittest\nclass A(unittest.TestCase):\n    def test_ok(self): self.assertEqual(1+1, 2)\n",
                encoding="utf-8",
            )
            (tdir / "test_ok_b.py").write_text(
                "import unittest\nclass B(unittest.TestCase):\n    def test_ok(self): self.assertTrue(True)\n",
                encoding="utf-8",
            )
            rc, results, _ = py_par.run_parallel(["tests/test_ok_a.py", "tests/test_ok_b.py"], root, jobs=2)
            self.assertEqual(rc, 0)
            self.assertEqual(len(results), 2)

            (tdir / "test_bad.py").write_text(
                "import unittest\nclass Bad(unittest.TestCase):\n    def test_fail(self): self.assertEqual(1, 2)\n",
                encoding="utf-8",
            )
            rc_bad, bad_results, _ = py_par.run_parallel(
                ["tests/test_ok_a.py", "tests/test_bad.py"], root, jobs=2
            )
            self.assertNotEqual(rc_bad, 0)
            codes = {rel: code for rel, code, _, _ in bad_results}
            self.assertEqual(codes["tests/test_ok_a.py"], 0)
            self.assertNotEqual(codes["tests/test_bad.py"], 0)


class SuperCiWorkflowGuardTests(unittest.TestCase):
    def test_security_and_nightly_workflows_enforce_guardrails_without_self_hosted(self) -> None:
        sec = (REPO_ROOT / ".github" / "workflows" / "security-gate.yml").read_text(encoding="utf-8")
        nightly = (REPO_ROOT / ".github" / "workflows" / "nightly-chaos-and-dr.yml").read_text(encoding="utf-8")
        qg = (REPO_ROOT / ".github" / "workflows" / "quality-gate.yml").read_text(encoding="utf-8")

        self.assertIn("ghcr.io/gitleaks/gitleaks", sec)
        self.assertIn("ghcr.io/aquasecurity/trivy", sec)
        self.assertIn("cyclonedx", sec)
        self.assertNotIn("self-hosted", sec)

        self.assertNotIn("schedule:", nightly)
        self.assertNotIn("cron:", nightly)
        self.assertIn("workflow_dispatch:", nightly)
        self.assertIn("full-mysql-dr-and-regression:", nightly)
        self.assertNotIn("verification.fuzzer", nightly)
        self.assertNotIn("stateful-conservation-fuzzer", nightly)
        self.assertIn("mvn -B -ntp -T 1C -Pmysql-it clean verify", nightly)
        self.assertNotIn("self-hosted", nightly)

        self.assertIn("detect-scope:", qg)
        self.assertIn("tools/ci_scope.py", qg)
        self.assertIn("Quality Gate Dashboard", qg)
        self.assertRegex(qg, r"(?m)^\s*run:\s*python tools/run_python_tests_parallel\.py\s*$")
        self.assertNotIn("verification/python/test_", qg)
        for gate in (
            "gate-backend-unit:",
            "gate-frontend:",
            "gate-mysql-it:",
            "gate-docker-smoke:",
            "gate-static-and-python:",
        ):
            self.assertIn(gate, qg)

        static_job = qg.split("  gate-static-and-python:\n", 1)[1].split("  quality-gate:\n", 1)[0]
        self.assertIn("uses: actions/setup-java@v5", static_job)
        self.assertIn("distribution: temurin", static_job)
        self.assertIn('java-version: "17"', static_job)
        self.assertNotIn("cache: maven", static_job)

        aggregate_job = qg.split("  quality-gate:\n", 1)[1]
        self.assertRegex(aggregate_job, r"(?m)^\s*needs:\s*\[[^\]]*\bgate-static-and-python\b[^\]]*\]\s*$")
        self.assertRegex(
            aggregate_job,
            r'check_shard "gate-static-and-python"\s+"true"\s+"\$\{\{ needs\.gate-static-and-python\.result \}\}"',
        )
        for retired in ("check_readability_ratchet.py", "tools/verify.py", "tools/naming/audit.py", "find db/migration", "deploy/Dockerfile"):
            self.assertNotIn(retired, qg)
        self.assertNotIn("find db/migration", nightly)
        self.assertNotIn("deploy/Dockerfile", nightly)

    def test_security_gate_trivy_scan_is_blocking_and_reports_always_upload(self) -> None:
        sec = (REPO_ROOT / ".github" / "workflows" / "security-gate.yml").read_text(encoding="utf-8")
        parts = re.split(r"(?m)^      - name: ", sec)
        steps_by_name: dict[str, str] = {}
        for part in parts[1:]:
            title, _, body = part.partition("\n")
            steps_by_name[title.strip()] = body

        scan_step = steps_by_name["Scan dependencies and container/deploy configs (open-source Trivy CLI)"]
        self.assertIn("--scanners vuln,misconfig", scan_step)
        self.assertIn("--severity CRITICAL,HIGH", scan_step)
        self.assertIn("--ignore-unfixed", scan_step)
        self.assertIn("--ignorefile /repo/.trivyignore.yaml", scan_step)
        self.assertIn("--show-suppressed", scan_step)
        self.assertIn("--exit-code 1", scan_step)
        self.assertNotIn("--exit-code 0", scan_step)

        trivyignore = (REPO_ROOT / ".trivyignore.yaml").read_text(encoding="utf-8")
        cve_blocks = re.split(r"(?m)^  - id:\s*", trivyignore)[1:]
        self.assertGreater(len(cve_blocks), 0, ".trivyignore.yaml must declare explicit CVE entries")
        for block in cve_blocks:
            self.assertIn("purls:", block, "Every Trivy waiver must be scoped to exact PURLs")
            self.assertIn("statement:", block, "Every Trivy waiver must document reachability/mitigation proof")
            self.assertRegex(
                block,
                r"(?m)^\s+expired_at:\s*\d{4}-\d{2}-\d{2}\s*$",
                "Every Trivy waiver must include a YYYY-MM-DD expired_at deadline",
            )

        summary_step = steps_by_name["Publish Trivy security summary to GitHub Step Summary"]
        self.assertRegex(summary_step, r"(?m)^\s+if:\s*\$\{\{\s*!cancelled\(\)\s*\}\}\s*$")
        self.assertIn("trivy-report.txt", summary_step)
        self.assertIn('if [ -f trivy-report.txt ]; then head -n 120 trivy-report.txt; else echo "trivy-report.txt not generated"; fi', summary_step)
        self.assertNotIn("head -n 120 trivy-report.txt || true", summary_step)

        sbom_step = steps_by_name["Generate CycloneDX SBOM artifact"]
        self.assertRegex(sbom_step, r"(?m)^\s+if:\s*\$\{\{\s*!cancelled\(\)\s*\}\}\s*$")
        self.assertIn("--format cyclonedx", sbom_step)
        self.assertIn("--exit-code 0", sbom_step)

        upload_step = steps_by_name["Upload Security Report and CycloneDX SBOM"]
        self.assertRegex(upload_step, r"(?m)^\s+if:\s*\$\{\{\s*!cancelled\(\)\s*\}\}\s*$")
        self.assertIn("actions/upload-artifact@", upload_step)
        self.assertIn("trivy-report.txt", upload_step)
        self.assertIn("sbom.cdx.json", upload_step)


if __name__ == "__main__":
    unittest.main()
