#!/usr/bin/env python3
"""Comprehensive unit tests for tools/check_prod_env.py."""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import check_prod_env  # noqa: E402


PII_K1_HEX = "".join(f"{i:02x}" for i in range(1, 33))
BLIND_KEY_HEX = "".join(f"{i:02x}" for i in range(33, 65))
BACKUP_KEY_HEX = "".join(f"{i:02x}" for i in range(65, 97))
PICKUP_SECRET = "prod-pickup-secret-random-token-32chars"
DB_PASSWORD = "ProdDb!SecretPassword_987654"
BOOTSTRAP_PASSWORD = "ProdAdmin!BootstrapPass_987654"
S3_AK = "LTAI5tProdAccessKeySentinel123"
S3_SK = "S3SuperSecretKeySentinel!99887766"
WX_V3_KEY = "WxApiV3Key32BytesSentinelValue01"
RESTORE_DB_PASSWORD = "RestoreDrill!SecretPass_987654"


def _base_app_env() -> dict[str, str]:
    return {
        "LIVE_MODE": "true",
        "STORE_BACKEND": "mysql-v2",
        "JDBC_URL": "jdbc:mysql://prod-mysql.internal:3306/yifulu_market?serverTimezone=UTC&sslMode=VERIFY_IDENTITY",
        "DB_USER": "yifulu_app",
        "DB_PASSWORD": DB_PASSWORD,
        "PICKUP_SECRET": PICKUP_SECRET,
        "BOOTSTRAP_ADMIN_LOGIN": "market_admin",
        "BOOTSTRAP_ADMIN_PASSWORD": BOOTSTRAP_PASSWORD,
        "PII_KEYS": f"k1:{PII_K1_HEX}",
        "PII_ACTIVE_KEY_ID": "k1",
        "PII_BLIND_INDEX_KEY": BLIND_KEY_HEX,
        "PII_ALLOW_PLAINTEXT_READ": "false",
        "TRUSTED_PROXY_CIDRS": "172.30.0.1/32",
        "FUNDS_APPROVAL_REF": "FIN-2026-001",
        "CATEGORY_APPROVAL_REF": "CAT-2026-001",
        "STORAGE_BACKEND": "local",
        "WECHAT_PAY_ENABLED": "false",
        "WECHAT_SHIPPING_SIMULATOR_ENABLED": "false",
        "WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED": "false",
        "LOGISTICS_TRACKING_PROVIDER": "NONE",
        "WAYBILL_PROVIDER": "NONE",
    }


def _base_backup_env() -> dict[str, str]:
    return {
        "BACKUP_ENCRYPTION_KEY": BACKUP_KEY_HEX,
        "DATA_DIR": "/var/lib/yifulu/runtime-data",
        "PII_KEYS": f"k1:{PII_K1_HEX}",
        "PII_ALLOW_PLAINTEXT_READ": "false",
        "RESTORE_VERIFY_JDBC_URL": "jdbc:mysql://restore-mysql.internal:3306/?serverTimezone=UTC",
        "RESTORE_VERIFY_USER": "yifulu_restore_drill",
        "RESTORE_VERIFY_PASSWORD": RESTORE_DB_PASSWORD,
    }


def _write_env(path: Path, values: dict[str, str]) -> Path:
    lines = [f"{k}={v}" for k, v in values.items()]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    if os.name != "nt":
        os.chmod(path, 0o600)
    return path


def _make_fake_repo(tmp_dir: Path, api_base: str) -> Path:
    repo = tmp_dir / "fake_repo"
    mp_dir = repo / "clients" / "mini-program"
    mp_dir.mkdir(parents=True, exist_ok=True)
    (mp_dir / "config.js").write_text(
        f'module.exports = {{\n  apiBase: "{api_base}",\n  allowDevelopmentPassword: false,\n}};\n',
        encoding="utf-8",
    )
    return repo


class CheckProdEnvTests(unittest.TestCase):
    def test_valid_local_config_passes_cleanly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            app_env = _write_env(tmp_path / "app.env", _base_app_env())
            backup_env = _write_env(tmp_path / "backup.env", _base_backup_env())

            errors, warnings = check_prod_env.validate(app_env, backup_env, repo_root=repo)
            self.assertEqual(errors, [])
            self.assertEqual(warnings, [])

    def test_valid_s3_config_passes_cleanly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            env = _base_app_env()
            env.update(
                {
                    "STORAGE_BACKEND": "s3",
                    "S3_ENDPOINT": "https://oss-cn-hangzhou.aliyuncs.com",
                    "S3_REGION": "oss-cn-hangzhou",
                    "S3_ACCESS_KEY_ID": S3_AK,
                    "S3_SECRET_ACCESS_KEY": S3_SK,
                    "S3_PUBLIC_BUCKET": "yifulu-prod-public",
                    "S3_PRIVATE_BUCKET": "yifulu-prod-private",
                    "S3_PUBLIC_CDN_BASE_URL": "https://cdn.yifulu-prod.cn/media",
                    "CDN_PUBLIC_ORIGIN": "https://cdn.yifulu-prod.cn",
                    "S3_PATH_STYLE_ACCESS": "false",
                    "S3_MAX_PRESIGN_TTL_SECONDS": "60",
                    "S3_MAX_OBJECT_BYTES": "10485760",
                }
            )
            app_env = _write_env(tmp_path / "app.env", env)
            errors, warnings = check_prod_env.validate(app_env, None, repo_root=repo)
            self.assertEqual(errors, [])
            self.assertEqual(warnings, [])

    def test_invalid_storage_backend_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            env = _base_app_env()
            env["STORAGE_BACKEND"] = "oss-legacy"
            app_env = _write_env(tmp_path / "app.env", env)
            errors, _ = check_prod_env.validate(app_env, None, repo_root=repo)
            self.assertTrue(any("STORAGE_BACKEND" in e for e in errors))

    def test_s3_missing_required_fields_rejected(self) -> None:
        required_s3_keys = (
            "S3_ENDPOINT",
            "S3_REGION",
            "S3_ACCESS_KEY_ID",
            "S3_SECRET_ACCESS_KEY",
            "S3_PUBLIC_BUCKET",
            "S3_PRIVATE_BUCKET",
        )
        full_s3 = {
            "STORAGE_BACKEND": "s3",
            "S3_ENDPOINT": "https://oss-cn-hangzhou.aliyuncs.com",
            "S3_REGION": "oss-cn-hangzhou",
            "S3_ACCESS_KEY_ID": S3_AK,
            "S3_SECRET_ACCESS_KEY": S3_SK,
            "S3_PUBLIC_BUCKET": "yifulu-prod-public",
            "S3_PRIVATE_BUCKET": "yifulu-prod-private",
        }
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            for missing_key in required_s3_keys:
                env = _base_app_env()
                env.update(full_s3)
                env[missing_key] = ""
                app_env = _write_env(tmp_path / f"app-{missing_key}.env", env)
                errors, _ = check_prod_env.validate(app_env, None, repo_root=repo)
                self.assertTrue(
                    any(missing_key in e for e in errors),
                    f"Expected error mentioning {missing_key}, got {errors}",
                )

    def test_s3_http_endpoint_and_same_buckets_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            env = _base_app_env()
            env.update(
                {
                    "STORAGE_BACKEND": "s3",
                    "S3_ENDPOINT": "http://oss-cn-hangzhou.aliyuncs.com",
                    "S3_REGION": "oss-cn-hangzhou",
                    "S3_ACCESS_KEY_ID": S3_AK,
                    "S3_SECRET_ACCESS_KEY": S3_SK,
                    "S3_PUBLIC_BUCKET": "yifulu-shared",
                    "S3_PRIVATE_BUCKET": "yifulu-shared",
                }
            )
            app_env = _write_env(tmp_path / "app.env", env)
            errors, _ = check_prod_env.validate(app_env, None, repo_root=repo)
            self.assertTrue(any("S3_ENDPOINT" in e and "https://" in e for e in errors), errors)
            self.assertTrue(any("S3_PUBLIC_BUCKET" in e and "S3_PRIVATE_BUCKET" in e for e in errors), errors)

    def test_s3_presign_ttl_and_max_object_bytes_limits(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            for bad_ttl in ("0", "-1", "61", "not-an-int"):
                env = _base_app_env()
                env["S3_MAX_PRESIGN_TTL_SECONDS"] = bad_ttl
                app_env = _write_env(tmp_path / "app_ttl.env", env)
                errors, _ = check_prod_env.validate(app_env, None, repo_root=repo)
                self.assertTrue(any("S3_MAX_PRESIGN_TTL_SECONDS" in e for e in errors), f"ttl={bad_ttl} errors={errors}")

            for bad_bytes in ("0", "-10", "10485761", "abc"):
                env = _base_app_env()
                env["S3_MAX_OBJECT_BYTES"] = bad_bytes
                app_env = _write_env(tmp_path / "app_bytes.env", env)
                errors, _ = check_prod_env.validate(app_env, None, repo_root=repo)
                self.assertTrue(any("S3_MAX_OBJECT_BYTES" in e for e in errors), f"bytes={bad_bytes} errors={errors}")

    def test_s3_cdn_url_validation_and_mismatch_warning(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            for bad_cdn in (
                "http://cdn.yifulu-prod.cn",
                "https://cdn.example.com",
                "https://localhost:8443",
                "https://127.0.0.1",
            ):
                env = _base_app_env()
                env["S3_PUBLIC_CDN_BASE_URL"] = bad_cdn
                env["CDN_PUBLIC_ORIGIN"] = bad_cdn
                app_env = _write_env(tmp_path / "app_bad_cdn.env", env)
                errors, _ = check_prod_env.validate(app_env, None, repo_root=repo)
                self.assertTrue(any("S3_PUBLIC_CDN_BASE_URL" in e for e in errors), f"cdn={bad_cdn} errors={errors}")
                self.assertTrue(any("CDN_PUBLIC_ORIGIN" in e for e in errors), f"cdn={bad_cdn} errors={errors}")

            env = _base_app_env()
            env["S3_PUBLIC_CDN_BASE_URL"] = "https://img1.yifulu-prod.cn"
            env["CDN_PUBLIC_ORIGIN"] = "https://img2.yifulu-prod.cn"
            app_env = _write_env(tmp_path / "app_mismatch_cdn.env", env)
            errors, warnings = check_prod_env.validate(app_env, None, repo_root=repo)
            self.assertEqual(errors, [])
            self.assertTrue(any("S3_PUBLIC_CDN_BASE_URL" in w and "CDN_PUBLIC_ORIGIN" in w for w in warnings), warnings)

    def test_all_simulator_channels_rejected_in_production(self) -> None:
        simulator_cases = (
            ("TEST_PAYMENTS_ENABLED", "true"),
            ("WECHAT_PAY_SIMULATOR_ENABLED", "true"),
            ("WECHAT_SHIPPING_SIMULATOR_ENABLED", "true"),
            ("WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED", "true"),
            ("LOGISTICS_TRACKING_PROVIDER", "SIMULATOR"),
            ("LOGISTICS_TRACKING_PROVIDER", "simulator"),
            ("WAYBILL_PROVIDER", "SIMULATOR"),
            ("WAYBILL_PROVIDER", "simulator"),
        )
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            for key, val in simulator_cases:
                env = _base_app_env()
                env[key] = val
                app_env = _write_env(tmp_path / f"sim-{key}.env", env)
                errors, _ = check_prod_env.validate(app_env, None, repo_root=repo)
                self.assertTrue(any(key in e for e in errors), f"{key}={val} should fail, got {errors}")

    def test_wechat_pay_requires_app_id_and_warns_on_accounts_file_mount(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            env = _base_app_env()
            env.update(
                {
                    "WECHAT_PAY_ENABLED": "true",
                    "WECHAT_APP_ID": "",
                    "WECHAT_PAY_ACCOUNTS_FILE": "/run/secrets/wechat-accounts.json",
                    "WX_MERCHANT_API_V3_KEY": WX_V3_KEY,
                }
            )
            app_env = _write_env(tmp_path / "app.env", env)
            errors, warnings = check_prod_env.validate(app_env, None, repo_root=repo)
            self.assertTrue(any("WECHAT_APP_ID" in e for e in errors), errors)
            self.assertTrue(any("/run/secrets:ro" in w for w in warnings), warnings)

            env["WECHAT_APP_ID"] = "wx1234567890abcdef"
            app_env = _write_env(tmp_path / "app_ok.env", env)
            errors_ok, warnings_ok = check_prod_env.validate(app_env, None, repo_root=repo)
            self.assertEqual(errors_ok, [])
            self.assertTrue(any("/run/secrets:ro" in w for w in warnings_ok), warnings_ok)

    def test_strict_mini_program_flag_switches_warning_to_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://REPLACE_WITH_YOUR_API_DOMAIN")
            app_env = _write_env(tmp_path / "app.env", _base_app_env())

            errors_default, warnings_default = check_prod_env.validate(
                app_env, None, strict_mini_program=False, repo_root=repo
            )
            self.assertEqual(errors_default, [])
            self.assertTrue(any("clients/mini-program/config.js" in w for w in warnings_default), warnings_default)

            errors_strict, warnings_strict = check_prod_env.validate(
                app_env, None, strict_mini_program=True, repo_root=repo
            )
            self.assertTrue(any("clients/mini-program/config.js" in e for e in errors_strict), errors_strict)
            self.assertEqual(warnings_strict, [])

            # Verify real CLI flags against a placeholder repo copy (must warn by default and fail under --strict-mini-program)
            fake_tools = repo / "tools"
            fake_tools.mkdir(parents=True, exist_ok=True)
            fake_script = fake_tools / "check_prod_env.py"
            fake_script.write_text((ROOT / "tools" / "check_prod_env.py").read_text(encoding="utf-8"), encoding="utf-8")

            cli_default = subprocess.run(
                [sys.executable, str(fake_script), "--app-env", str(app_env)],
                cwd=repo,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            self.assertEqual(cli_default.returncode, 0, cli_default.stdout + cli_default.stderr)
            self.assertIn("[WARN]", cli_default.stdout)

            cli_strict = subprocess.run(
                [
                    sys.executable,
                    str(fake_script),
                    "--app-env",
                    str(app_env),
                    "--strict-mini-program",
                ],
                cwd=repo,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            self.assertNotEqual(cli_strict.returncode, 0)
            self.assertIn("[FAIL]", cli_strict.stderr)

            # Verify live repository config.js (configured with production HTTPS domain) passes --strict-mini-program cleanly
            cli_live_strict = subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "tools" / "check_prod_env.py"),
                    "--app-env",
                    str(app_env),
                    "--strict-mini-program",
                ],
                cwd=ROOT,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            self.assertEqual(cli_live_strict.returncode, 0, cli_live_strict.stdout + cli_live_strict.stderr)
            self.assertIn("[PASS]", cli_live_strict.stdout)

    def test_secret_values_never_appear_in_stdout_or_stderr_even_on_failures(self) -> None:
        secrets = [
            DB_PASSWORD,
            PICKUP_SECRET,
            PII_K1_HEX,
            BLIND_KEY_HEX,
            BACKUP_KEY_HEX,
            BOOTSTRAP_PASSWORD,
            S3_AK,
            S3_SK,
            WX_V3_KEY,
            RESTORE_DB_PASSWORD,
        ]
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            env = _base_app_env()
            env.update(
                {
                    "STORAGE_BACKEND": "s3",
                    "S3_ENDPOINT": "http://bad-insecure-endpoint.internal",
                    "S3_REGION": "INVALID_REGION!",
                    "S3_ACCESS_KEY_ID": S3_AK,
                    "S3_SECRET_ACCESS_KEY": S3_SK,
                    "S3_PUBLIC_BUCKET": "same-bucket",
                    "S3_PRIVATE_BUCKET": "same-bucket",
                    "S3_MAX_PRESIGN_TTL_SECONDS": "999",
                    "WECHAT_PAY_ENABLED": "true",
                    "WECHAT_APP_ID": "",
                    "WECHAT_PAY_ACCOUNTS_FILE": "/run/secrets/wechat-accounts.json",
                    "WX_MERCHANT_API_V3_KEY": WX_V3_KEY,
                    "WECHAT_SHIPPING_SIMULATOR_ENABLED": "true",
                }
            )
            benv = _base_backup_env()
            # Trigger key reuse check without leaking raw key material
            benv["BACKUP_ENCRYPTION_KEY"] = PII_K1_HEX

            app_env = _write_env(tmp_path / "app.env", env)
            backup_env = _write_env(tmp_path / "backup.env", benv)

            proc = subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "tools" / "check_prod_env.py"),
                    "--app-env",
                    str(app_env),
                    "--backup-env",
                    str(backup_env),
                    "--strict-mini-program",
                ],
                cwd=ROOT,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            self.assertNotEqual(proc.returncode, 0)
            combined = proc.stdout + "\n" + proc.stderr
            for secret in secrets:
                self.assertNotIn(secret, combined)

    def test_blank_pii_allow_plaintext_read_defaults_to_false_without_warning(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            for blank_val in ("", "   "):
                env = _base_app_env()
                env["PII_ALLOW_PLAINTEXT_READ"] = blank_val
                benv = _base_backup_env()
                benv["PII_ALLOW_PLAINTEXT_READ"] = blank_val
                app_env = _write_env(tmp_path / "app-blank.env", env)
                backup_env = _write_env(tmp_path / "backup-blank.env", benv)
                errors, warnings = check_prod_env.validate(app_env, backup_env, repo_root=repo)
                self.assertEqual(errors, [])
                self.assertEqual(warnings, [])

            env_true = _base_app_env()
            env_true["PII_ALLOW_PLAINTEXT_READ"] = "true"
            benv_true = _base_backup_env()
            benv_true["PII_ALLOW_PLAINTEXT_READ"] = "true"
            errors_t, warnings_t = check_prod_env.validate(
                _write_env(tmp_path / "app-true.env", env_true),
                _write_env(tmp_path / "backup-true.env", benv_true),
                repo_root=repo,
            )
            self.assertEqual(errors_t, [])
            self.assertEqual(len(warnings_t), 2)

    def test_s3_endpoint_rejects_placeholder_and_local_hosts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            for bad_ep in (
                "https://oss.example.com",
                "https://localhost:9000",
                "https://127.0.0.1:9000",
                "https://REPLACE_WITH_S3_ENDPOINT.aliyuncs.com",
            ):
                with self.subTest(endpoint=bad_ep):
                    env = _base_app_env()
                    env.update(
                        {
                            "STORAGE_BACKEND": "s3",
                            "S3_ENDPOINT": bad_ep,
                            "S3_REGION": "oss-cn-hangzhou",
                            "S3_ACCESS_KEY_ID": S3_AK,
                            "S3_SECRET_ACCESS_KEY": S3_SK,
                            "S3_PUBLIC_BUCKET": "yifulu-prod-public",
                            "S3_PRIVATE_BUCKET": "yifulu-prod-private",
                        }
                    )
                    app_env = _write_env(tmp_path / "app_bad_ep.env", env)
                    errors, _ = check_prod_env.validate(app_env, None, repo_root=repo)
                    self.assertTrue(any("S3_ENDPOINT" in e for e in errors), f"{bad_ep} -> {errors}")

    def test_s3_webp_transform_query_validation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")
            for valid_query in ("", "x-oss-process=image/format,webp"):
                env = _base_app_env()
                env["S3_WEBP_TRANSFORM_QUERY"] = valid_query
                errors, warnings = check_prod_env.validate(
                    _write_env(tmp_path / "app_ok_webp.env", env), None, repo_root=repo
                )
                self.assertEqual(errors, [])
                self.assertEqual(warnings, [])

            for bad_query in (
                "?x-oss-process=image/format,webp",
                "#fragment",
                "x-oss-process=image/format,webp extra",
                "x-oss\tprocess",
                "x-oss\x00process",
            ):
                with self.subTest(query=bad_query):
                    env = _base_app_env()
                    env["S3_WEBP_TRANSFORM_QUERY"] = bad_query
                    errors, _ = check_prod_env.validate(
                        _write_env(tmp_path / "app_bad_webp.env", env), None, repo_root=repo
                    )
                    self.assertTrue(any("S3_WEBP_TRANSFORM_QUERY" in e for e in errors), f"{bad_query!r} -> {errors}")

    def test_redis_validation_and_secret_redaction(self) -> None:
        redis_secret = "SuperSecretRedisPass_2026_NotLeaked!"
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = _make_fake_repo(tmp_path, "https://api.yifulu-prod.cn")

            # Valid managed cloud Redis with TLS passes cleanly
            ok_env = _base_app_env()
            ok_env.update(
                {
                    "REDIS_ENABLED": "true",
                    "REDIS_HOST": "r-bp1prodcache.redis.rds.aliyuncs.com",
                    "REDIS_PORT": "6379",
                    "REDIS_DATABASE": "0",
                    "REDIS_PASSWORD": redis_secret,
                    "REDIS_SSL": "true",
                    "REDIS_KEY_PREFIX": "yifulu:prod:",
                    "REDIS_TIMEOUT_MS": "300",
                    "REDIS_POOL_MAX": "16",
                }
            )
            errors_ok, warnings_ok = check_prod_env.validate(
                _write_env(tmp_path / "app_redis_ok.env", ok_env), None, repo_root=repo
            )
            self.assertEqual(errors_ok, [])
            self.assertEqual(warnings_ok, [])

            # Non-TLS warns in production
            no_tls_env = dict(ok_env)
            no_tls_env["REDIS_SSL"] = "false"
            errors_notls, warnings_notls = check_prod_env.validate(
                _write_env(tmp_path / "app_redis_notls.env", no_tls_env), None, repo_root=repo
            )
            self.assertEqual(errors_notls, [])
            self.assertTrue(any("REDIS_SSL" in w for w in warnings_notls), warnings_notls)

            # Local host, missing password, bad port/db/timeout fail and never echo REDIS_PASSWORD
            bad_env = _base_app_env()
            bad_env.update(
                {
                    "REDIS_ENABLED": "true",
                    "REDIS_HOST": "localhost",
                    "REDIS_PORT": "99999",
                    "REDIS_DATABASE": "99",
                    "REDIS_PASSWORD": "",
                    "REDIS_TIMEOUT_MS": "5",
                    "REDIS_POOL_MAX": "1",
                    "REDIS_KEY_PREFIX": "bad prefix!",
                }
            )
            errors_bad, _ = check_prod_env.validate(
                _write_env(tmp_path / "app_redis_bad.env", bad_env), None, repo_root=repo
            )
            for key in (
                "REDIS_HOST",
                "REDIS_PASSWORD",
                "REDIS_PORT",
                "REDIS_DATABASE",
                "REDIS_TIMEOUT_MS",
                "REDIS_POOL_MAX",
                "REDIS_KEY_PREFIX",
            ):
                self.assertTrue(any(key in e for e in errors_bad), f"Expected error for {key}, got {errors_bad}")

            # Verify CLI never leaks REDIS_PASSWORD even on invalid host failure
            leak_env = dict(ok_env)
            leak_env["REDIS_HOST"] = "127.0.0.1"
            leak_file = _write_env(tmp_path / "app_redis_leak.env", leak_env)
            proc = subprocess.run(
                [sys.executable, str(ROOT / "tools" / "check_prod_env.py"), "--app-env", str(leak_file)],
                cwd=ROOT,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                check=False,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertNotIn(redis_secret, proc.stdout + proc.stderr)


if __name__ == "__main__":
    unittest.main()
