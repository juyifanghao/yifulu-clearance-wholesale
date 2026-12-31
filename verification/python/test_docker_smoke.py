#!/usr/bin/env python3
"""Deterministic unit tests for tools/docker_smoke.py and CI workflow guardrails."""
from __future__ import annotations

from pathlib import Path
import re
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import docker_smoke  # noqa: E402


class DockerSmokeUnitTests(unittest.TestCase):
    def test_parse_mysql_test_url_enforces_flag_and_test_suffix(self) -> None:
        host, port, db, query = docker_smoke.parse_mysql_test_url(
            "jdbc:mysql://127.0.0.1:3306/yifulu_market_test?useUnicode=true&serverTimezone=UTC",
            "true",
        )
        self.assertEqual((host, port, db), ("127.0.0.1", 3306, "yifulu_market_test"))
        self.assertEqual(query, "?useUnicode=true&serverTimezone=UTC")

        host2, port2, db2, query2 = docker_smoke.parse_mysql_test_url(
            "jdbc:mysql://mysql/ci_smoke_test",
            "true",
        )
        self.assertEqual((host2, port2, db2, query2), ("mysql", 3306, "ci_smoke_test", ""))

        with self.assertRaises(ValueError):
            docker_smoke.parse_mysql_test_url("jdbc:mysql://127.0.0.1:3306/yifulu_market_test", "false")

        with self.assertRaises(ValueError):
            docker_smoke.parse_mysql_test_url("jdbc:mysql://127.0.0.1:3306/yifulu_market_prod", "true")

    def test_rewrite_jdbc_url_handles_host_and_bridge_modes(self) -> None:
        self.assertEqual(
            docker_smoke.rewrite_jdbc_url_for_container("127.0.0.1", 3306, "db_test", "?a=1", "host"),
            "jdbc:mysql://127.0.0.1:3306/db_test?a=1",
        )
        self.assertEqual(
            docker_smoke.rewrite_jdbc_url_for_container("127.0.0.1", 3306, "db_test", "?a=1", "bridge"),
            "jdbc:mysql://host.docker.internal:3306/db_test?a=1",
        )
        self.assertEqual(
            docker_smoke.rewrite_jdbc_url_for_container("localhost", 3307, "db_test", "", "bridge"),
            "jdbc:mysql://host.docker.internal:3307/db_test",
        )
        self.assertEqual(
            docker_smoke.rewrite_jdbc_url_for_container("10.0.0.5", 3306, "db_test", "", "bridge"),
            "jdbc:mysql://10.0.0.5:3306/db_test",
        )

    def test_prod_smoke_env_and_docker_run_args_enforce_hardening_without_cli_secrets(self) -> None:
        env_map, secrets_list = docker_smoke.build_prod_smoke_env(
            container_jdbc_url="jdbc:mysql://127.0.0.1:3306/smoke_test",
            db_user="root",
            db_password="db-secret-value",
            port=18080,
            admin_login="smoke_admin",
            admin_password="Admin!SecretPassword123",
            pickup_secret="a" * 64,
            pii_key_hex="b" * 64,
            pii_blind_index_key_hex="c" * 64,
        )
        self.assertEqual(env_map["LIVE_MODE"], "true")
        self.assertEqual(env_map["STORE_BACKEND"], "mysql-v2")
        self.assertEqual(env_map["TEST_PAYMENTS_ENABLED"], "false")
        self.assertEqual(env_map["WECHAT_PAY_SIMULATOR_ENABLED"], "false")
        self.assertEqual(env_map["WECHAT_SHIPPING_SIMULATOR_ENABLED"], "false")
        self.assertEqual(env_map["PII_ALLOW_PLAINTEXT_READ"], "false")
        self.assertEqual(env_map["PII_ACTIVE_KEY_ID"], "smoke_k1")
        self.assertEqual(env_map["PII_KEYS"], "smoke_k1:" + "b" * 64)
        self.assertEqual(env_map["PII_BLIND_INDEX_KEY"], "c" * 64)
        self.assertEqual(len(secrets_list), 5)

        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / "smoke.env"
            docker_smoke.write_env_file(env_file, env_map)
            cmd_host = docker_smoke.build_docker_run_args(
                docker_bin="docker",
                image="yifulu:ci",
                container_name="c1",
                volume_name="v1",
                env_file=env_file,
                port=18080,
                network_mode="host",
                detached=True,
            )
            self.assertIn("--read-only", cmd_host)
            self.assertIn("no-new-privileges:true", cmd_host)
            self.assertIn("--cap-drop", cmd_host)
            self.assertEqual(cmd_host[cmd_host.index("--cap-drop") + 1], "ALL")
            self.assertIn("--pids-limit", cmd_host)
            self.assertEqual(cmd_host[cmd_host.index("--pids-limit") + 1], "256")
            self.assertIn("v1:/app/runtime-data", cmd_host)
            self.assertIn("--network", cmd_host)
            self.assertNotIn("-e", cmd_host)
            joined = " ".join(cmd_host)
            for secret in secrets_list:
                self.assertNotIn(secret, joined)

            cmd_bridge = docker_smoke.build_docker_run_args(
                docker_bin="docker",
                image="yifulu:ci",
                container_name="c2",
                volume_name="v1",
                env_file=env_file,
                port=18080,
                network_mode="bridge",
                detached=False,
            )
            self.assertNotIn("-d", cmd_bridge)
            self.assertIn("127.0.0.1:18080:18080", cmd_bridge)
            self.assertIn("host.docker.internal:host-gateway", cmd_bridge)

    def test_redaction_and_mysql_defaults_escaping(self) -> None:
        self.assertEqual(
            docker_smoke.redact_secrets("err pass=S3cr3t! key=K999", ["S3cr3t!", "K999"]),
            "err pass=***REDACTED*** key=***REDACTED***",
        )
        with tempfile.TemporaryDirectory() as tmp:
            cnf = Path(tmp) / "my.cnf"
            docker_smoke.write_mysql_defaults_file(cnf, "127.0.0.1", 3306, "root", 'p@"\\1')
            text = cnf.read_text(encoding="utf-8")
            self.assertIn('password="p@\\"\\\\1"', text)

    def test_workflows_and_dockerfile_guardrails_stay_aligned(self) -> None:
        qg = (ROOT / ".github/workflows/quality-gate.yml").read_text(encoding="utf-8")
        pg = (ROOT / ".github/workflows/pr-governance.yml").read_text(encoding="utf-8")
        dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8")

        self.assertIn("cache: maven", qg)
        self.assertIn('node-version: "22"', qg)
        self.assertIn("cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}", qg)
        self.assertEqual(
            qg.count("mvn -B -ntp"),
            2,
            "Quality Gate must run Maven unit tests (gate-backend-unit) and real MySQL ITs (gate-mysql-it)",
        )
        self.assertIn("mvn -B -ntp -T 1C spotless:check test", qg)
        self.assertIn("mvn -B -ntp -T 1C -Pmysql-it-core clean verify ${EXTRA_MVN_ARGS}", qg)
        self.assertIn("-DskipSurefire=true", qg)
        self.assertNotIn("tools/verify.py", qg)
        self.assertNotIn("check_readability_ratchet.py", qg)
        app_pom = (ROOT / "market-app" / "pom.xml").read_text(encoding="utf-8")
        self.assertIn("<id>mysql-it</id>", app_pom)
        self.assertIn("<id>mysql-it-core</id>", app_pom)
        self.assertIn("<exclude>**/SpringMySqlBrowserE2EIT.java</exclude>", app_pom)
        self.assertIn("<id>mysql-browser-e2e</id>", app_pom)
        self.assertIn("<include>**/SpringMySqlBrowserE2EIT.java</include>", app_pom)
        self.assertIn("npm --prefix clients/admin-web run lint", qg)
        self.assertIn("npm --prefix clients/admin-web run build", qg)
        self.assertIn("npm --prefix clients/admin-web run test:fe-all", qg)
        self.assertIn("python tools/docker_smoke.py", qg)
        self.assertIn("uses: actions/upload-artifact@v4", qg)
        self.assertIn("python tools/run_python_tests_parallel.py", qg)
        self.assertNotIn("tools/requirements.txt", qg)
        self.assertFalse((ROOT / ".github/workflows/apifox-sync.yml").exists())
        # 本地自托管 Runner 只能经手动触发显式选择；PR / push 默认必须走 GitHub 托管机器。
        self.assertIn(
            "runs-on: ${{ inputs.runner == 'thinkpad' && "
            "fromJSON('[\"self-hosted\",\"linux\",\"x64\",\"thinkpad-e565\"]') || 'ubuntu-latest' }}",
            qg,
        )
        self.assertIn("default: github-hosted", qg)
        self.assertEqual(qg.count("self-hosted"), 1, "Self-hosted runner must only be reachable via the manual input")
        self.assertNotIn("self-hosted", pg, "Only Quality Gate may opt into the local runner")

        self.assertNotIn("branches: [main]", pg, "PR Governance must also run on Stacked PRs")

        self.assertIn("FROM node:22-alpine AS web", dockerfile)
        self.assertIn('ARG MAVEN_SETTINGS_ARG=""', dockerfile)
        self.assertIn("-T 1C package -DskipTests", dockerfile)
        self.assertIn(
            'ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError -Xss512k -XX:+UseG1GC -XX:MaxGCPauseMillis=100"',
            dockerfile,
        )
        self.assertIn("STORE_BACKEND=mysql-v2", dockerfile)
        self.assertNotRegex(dockerfile, r"STORE_BACKEND=mysql(?![-\w])")
        self.assertIn("HEALTHCHECK", dockerfile)
        self.assertIn("/actuator/health/readiness", dockerfile)
        self.assertIn("file: ./Dockerfile", qg)
        self.assertNotIn("find db/migration", qg)
        self.assertNotIn("deploy/Dockerfile", qg)
        self.assertFalse((ROOT / "deploy" / "Dockerfile").exists())
        self.assertFalse((ROOT / "db" / "migration").exists())

    def test_production_container_hardening_and_security_dependency_pins(self) -> None:
        def parse_version(raw: str) -> tuple[int, ...]:
            return tuple(int(part) for part in re.findall(r"\d+", raw))

        compose_prod = (ROOT / "compose.prod.yaml").read_text(encoding="utf-8")
        self.assertFalse((ROOT / "deploy" / "docker-compose.prod.yml").exists())
        self.assertRegex(compose_prod, r"(?m)^\s*cap_drop:\s*(?:\[\s*ALL\s*\]|\r?\n\s*-\s*ALL\b)")
        self.assertIn("pids_limit: 256", compose_prod)
        self.assertIn('STORE_BACKEND: "mysql-v2"', compose_prod)
        self.assertIn('PII_BLIND_INDEX_KEY: "${PII_BLIND_INDEX_KEY:?', compose_prod)
        self.assertIn(
            'JAVA_TOOL_OPTIONS: "${JAVA_TOOL_OPTIONS:--XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError -Xss512k -XX:+UseG1GC -XX:MaxGCPauseMillis=100}"',
            compose_prod,
        )

        ns = {"m": "http://maven.apache.org/POM/4.0.0"}
        pom = ET.fromstring((ROOT / "pom.xml").read_text(encoding="utf-8"))
        parent_ver = (pom.findtext("m:parent/m:version", namespaces=ns) or "").strip()
        jackson_ver = (pom.findtext("m:properties/m:jackson-bom.version", namespaces=ns) or "").strip()
        tomcat_ver = (pom.findtext("m:properties/m:tomcat.version", namespaces=ns) or "").strip()

        self.assertTrue(parent_ver, "Root pom.xml must declare spring-boot-starter-parent version")
        if parse_version(parent_ver) <= (3, 5, 16):
            self.assertTrue(jackson_ver, "Root pom.xml must pin jackson-bom.version when Spring Boot parent <= 3.5.16")
            self.assertTrue(tomcat_ver, "Root pom.xml must pin tomcat.version when Spring Boot parent <= 3.5.16")
        if jackson_ver:
            self.assertGreaterEqual(
                parse_version(jackson_ver),
                (2, 21, 7),
                f"jackson-bom.version must be >= 2.21.7 to remediate CVE-2026-89407/89425 (got {jackson_ver})",
            )
        if tomcat_ver:
            self.assertGreaterEqual(
                parse_version(tomcat_ver),
                (10, 1, 59),
                f"tomcat.version must be >= 10.1.59 to remediate Tomcat CVEs (got {tomcat_ver})",
            )


if __name__ == "__main__":
    unittest.main()
