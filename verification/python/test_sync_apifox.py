#!/usr/bin/env python3
"""Deterministic unit & local HTTP server tests for tools/sync_apifox.py."""
from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import sync_apifox  # noqa: E402


class _MockApifoxServer:
    def __init__(self, status: int = 200, body: dict | None = None):
        self.status = status
        self.body = body if body is not None else {
            "data": {
                "counters": {
                    "endpointCreated": 0,
                    "endpointUpdated": 114,
                    "endpointFailed": 0,
                    "schemaCreated": 0,
                    "schemaUpdated": 162,
                    "schemaFailed": 0,
                }
            }
        }
        self.received: list[dict] = []
        parent = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8")
                parent.received.append(
                    {
                        "path": self.path,
                        "headers": {k.lower(): v for k, v in self.headers.items()},
                        "body": json.loads(raw),
                    }
                )
                encoded = json.dumps(parent.body).encode("utf-8")
                self.send_response(parent.status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return

        self._server = HTTPServer(("127.0.0.1", 0), Handler)
        self.base_url = f"http://127.0.0.1:{self._server.server_port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def __enter__(self) -> "_MockApifoxServer":
        self._thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5)


class SyncApifoxTests(unittest.TestCase):
    def _run_cli(self, argv: list[str], env: dict[str, str]) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        clean_env = {
            k: v
            for k, v in os.environ.items()
            if k not in {"APIFOX_ACCESS_TOKEN", "APIFOX_PROJECT_ID", "APIFOX_API_BASE", "APIFOX_API_VERSION", "GITHUB_STEP_SUMMARY"}
        }
        clean_env.update(env)
        with mock.patch.dict(os.environ, clean_env, clear=True), mock.patch.object(sys, "stdout", out), mock.patch.object(sys, "stderr", err):
            rc = sync_apifox.main(argv)
        return rc, out.getvalue(), err.getvalue()

    def test_dry_run_validates_real_repository_openapi(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            summary = Path(tmp) / "summary.md"
            rc, out, err = self._run_cli(["--dry-run", "--summary-file", str(summary)], {})
            self.assertEqual(rc, 0, err)
            self.assertIn("APIFOX_SYNC_DRY_RUN", out)
            baseline = json.loads((ROOT / "docs/api/baseline.json").read_text(encoding="utf-8"))
            payload = json.loads(out.split("APIFOX_SYNC_DRY_RUN ", 1)[1])
            self.assertEqual(payload["specStats"]["operations"], baseline["paths"])
            self.assertEqual(payload["specStats"]["schemas"], baseline["schemas"])
            self.assertFalse(payload["options"]["deleteUnmatchedResources"])
            self.assertTrue(payload["options"]["updateFolderOfChangedEndpoint"])
            self.assertIn("Dry Run", summary.read_text(encoding="utf-8"))

    def test_live_http_sync_sends_exact_apifox_headers_and_payload(self) -> None:
        with _MockApifoxServer() as srv, tempfile.TemporaryDirectory() as tmp:
            summary = Path(tmp) / "summary.md"
            rc, out, err = self._run_cli(
                ["--summary-file", str(summary)],
                {
                    "APIFOX_ACCESS_TOKEN": "APS-test-secret-token-999",
                    "APIFOX_PROJECT_ID": "proj_12345",
                    "APIFOX_API_BASE": srv.base_url,
                },
            )
            self.assertEqual(rc, 0, err)
            self.assertIn("APIFOX_SYNC_OK", out)
            self.assertNotIn("APS-test-secret-token-999", out)
            self.assertEqual(len(srv.received), 1)
            req = srv.received[0]
            self.assertEqual(req["path"], "/v1/projects/proj_12345/import-openapi?locale=zh-CN")
            self.assertEqual(req["headers"]["authorization"], "Bearer APS-test-secret-token-999")
            self.assertEqual(req["headers"]["x-apifox-api-version"], "2024-03-28")
            self.assertEqual(req["headers"]["content-type"], "application/json")
            self.assertEqual(
                req["body"]["options"],
                {
                    "endpointOverwriteBehavior": "OVERWRITE_EXISTING",
                    "schemaOverwriteBehavior": "OVERWRITE_EXISTING",
                    "updateFolderOfChangedEndpoint": True,
                    "prependBasePath": False,
                    "deleteUnmatchedResources": False,
                },
            )
            parsed_input = json.loads(req["body"]["input"])
            self.assertEqual(parsed_input["openapi"], "3.0.3")
            self.assertIn("Succeeded", summary.read_text(encoding="utf-8"))

    def test_missing_credentials_skips_only_when_both_absent_and_allowed(self) -> None:
        rc_strict, _out, err = self._run_cli([], {})
        self.assertEqual(rc_strict, 2)
        self.assertIn("APIFOX_ACCESS_TOKEN", err)

        rc_skip, out, err2 = self._run_cli(["--allow-missing-credentials"], {})
        self.assertEqual(rc_skip, 0, err2)
        self.assertIn("APIFOX_SYNC_SKIPPED", out)

        rc_half_token, _out3, err3 = self._run_cli(
            ["--allow-missing-credentials"],
            {"APIFOX_ACCESS_TOKEN": "APS-only-token"},
        )
        self.assertEqual(rc_half_token, 2)
        self.assertIn("Partially configured", err3)
        self.assertIn("APIFOX_PROJECT_ID", err3)

        rc_half_proj, _out4, err4 = self._run_cli(
            ["--allow-missing-credentials"],
            {"APIFOX_PROJECT_ID": "proj_only"},
        )
        self.assertEqual(rc_half_proj, 2)
        self.assertIn("Partially configured", err4)
        self.assertIn("APIFOX_ACCESS_TOKEN", err4)

    def test_http_error_fails_closed_and_redacts_token(self) -> None:
        secret = "APS-ultra-secret-token-abc"
        with _MockApifoxServer(status=401, body={"message": f"invalid token {secret}"}) as srv:
            rc, out, err = self._run_cli(
                [],
                {
                    "APIFOX_ACCESS_TOKEN": secret,
                    "APIFOX_PROJECT_ID": "proj1",
                    "APIFOX_API_BASE": srv.base_url,
                },
            )
            self.assertEqual(rc, 1)
            self.assertNotIn(secret, out)
            self.assertNotIn(secret, err)
            self.assertIn("***REDACTED***", err)

    def test_partial_import_failures_fail_closed(self) -> None:
        with _MockApifoxServer(
            status=200,
            body={"data": {"counters": {"endpointUpdated": 113, "endpointFailed": 1, "schemaFailed": 0}}},
        ) as srv:
            rc, _out, err = self._run_cli(
                [],
                {
                    "APIFOX_ACCESS_TOKEN": "APS-token",
                    "APIFOX_PROJECT_ID": "proj1",
                    "APIFOX_API_BASE": srv.base_url,
                },
            )
            self.assertEqual(rc, 1)
            self.assertIn("endpointFailed", err)

    def test_security_guards_reject_path_traversal_and_remote_http(self) -> None:
        rc_id, _out, err_id = self._run_cli(
            [],
            {
                "APIFOX_ACCESS_TOKEN": "APS-token",
                "APIFOX_PROJECT_ID": "../other-project",
                "APIFOX_API_BASE": "https://api.apifox.com",
            },
        )
        self.assertEqual(rc_id, 2)
        self.assertIn("APIFOX_PROJECT_ID", err_id)

        rc_url, _out2, err_url = self._run_cli(
            ["--dry-run"],
            {"APIFOX_API_BASE": "http://api.apifox.com"},
        )
        self.assertEqual(rc_url, 1)
        self.assertIn("https://", err_url)

    def test_malformed_spec_missing_folder_or_ref_sibling_is_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad_spec = Path(tmp) / "bad.json"
            bad_spec.write_text(
                json.dumps(
                    {
                        "openapi": "3.0.3",
                        "paths": {
                            "/api/test": {
                                "get": {
                                    "summary": "测试接口",
                                    "responses": {"200": {"description": "ok"}},
                                }
                            }
                        },
                    }
                ),
                encoding="utf-8",
            )
            rc, _out, err = self._run_cli(["--dry-run", "--spec", str(bad_spec)], {})
            self.assertEqual(rc, 1)
            self.assertIn("x-apifox-folder", err)


if __name__ == "__main__":
    unittest.main()
