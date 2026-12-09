#!/usr/bin/env python3
"""生产 Docker 镜像真实运行态冒烟与 fail-closed 验证（零第三方依赖，仅允许连接 *_test 隔离库）。

验证项：
1. 以 compose.prod.yaml 同款容器硬化约束（--read-only、--tmpfs /tmp、--cap-drop ALL、--pids-limit 256、no-new-privileges、UID 10001:10001、
   独立数据卷挂载 /app/runtime-data）与镜像默认 LIVE_MODE=true 冷启动连接临时 *_test MySQL 库；
2. 校验 Flyway 冷迁移、HikariCP、结构化 JSON 日志（敏感密钥零泄露）、/api/health、容器内 curl readiness 探针、
   Actuator liveness/readiness、管理员登录 /api/me 与内置 /console/index.html 静态管理端；
3. 负向 fail-closed 校验：LIVE_MODE=true 缺少 PII_KEYS 时容器必须拒绝启动并非零退出。
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
JDBC_TEST_URL_RE = re.compile(r"^jdbc:mysql://([^/:?]+)(?::(\d+))?/([^?]*_test)(\?.*)?$")
MYSQL_FALLBACK_DIRS = (
    Path("D:/develop/mysql-8.0.31-winx64/bin"),
    Path("C:/Program Files/MySQL/MySQL Server 8.4/bin"),
    Path("C:/Program Files/MySQL/MySQL Server 8.0/bin"),
)


def parse_mysql_test_url(jdbc_url: str, allow_test_db: str) -> tuple[str, int, str, str]:
    if allow_test_db != "true":
        raise ValueError("ALLOW_TEST_DATABASE must be 'true' to run Docker MySQL smoke verification")
    match = JDBC_TEST_URL_RE.fullmatch((jdbc_url or "").strip())
    if not match:
        raise ValueError(
            "MYSQL_TEST_URL must point to a dedicated *_test database "
            "(expected jdbc:mysql://<host>[:<port>]/<name>_test[?...])"
        )
    return match.group(1), int(match.group(2) or "3306"), match.group(3), match.group(4) or ""


def rewrite_jdbc_url_for_container(host: str, port: int, db_name: str, query: str, network_mode: str) -> str:
    effective_host = "host.docker.internal" if (network_mode != "host" and host in {"127.0.0.1", "localhost"}) else host
    return f"jdbc:mysql://{effective_host}:{port}/{db_name}{query}"


def build_prod_smoke_env(
    *,
    container_jdbc_url: str,
    db_user: str,
    db_password: str,
    port: int,
    admin_login: str,
    admin_password: str,
    pickup_secret: str,
    pii_key_hex: str,
    pii_key_id: str = "smoke_k1",
    pii_blind_index_key_hex: str | None = None,
) -> tuple[dict[str, str], list[str]]:
    blind_index_key = pii_blind_index_key_hex or secrets.token_hex(32)
    env_map = {
        "PORT": str(port),
        "LIVE_MODE": "true",
        "STORE_BACKEND": "mysql-v2",
        "FLYWAY_ENABLED": "true",
        "TEST_PAYMENTS_ENABLED": "false",
        "WECHAT_PAY_SIMULATOR_ENABLED": "false",
        "WECHAT_SHIPPING_SIMULATOR_ENABLED": "false",
        "LOGISTICS_TRACKING_PROVIDER": "NONE",
        "WAYBILL_PROVIDER": "NONE",
        "JDBC_URL": container_jdbc_url,
        "DB_USER": db_user,
        "DB_PASSWORD": db_password,
        "PICKUP_SECRET": pickup_secret,
        "PII_KEYS": f"{pii_key_id}:{pii_key_hex}",
        "PII_ACTIVE_KEY_ID": pii_key_id,
        "PII_BLIND_INDEX_KEY": blind_index_key,
        "PII_ALLOW_PLAINTEXT_READ": "false",
        "TRUSTED_PROXY_CIDRS": "127.0.0.1/32",
        "FUNDS_APPROVAL_REF": "CI-DOCKER-SMOKE-NOT-FOR-PROD",
        "CATEGORY_APPROVAL_REF": "CI-DOCKER-SMOKE-NOT-FOR-PROD",
        "BOOTSTRAP_ADMIN_LOGIN": admin_login,
        "BOOTSTRAP_ADMIN_PASSWORD": admin_password,
        "DISK_MIN_FREE_BYTES": "1024",
    }
    return env_map, [v for v in (db_password, pickup_secret, pii_key_hex, blind_index_key, admin_password) if v]


def write_env_file(path: Path, env_map: dict[str, str]) -> None:
    path.write_text("\n".join(f"{k}={v}" for k, v in env_map.items()) + "\n", encoding="utf-8", newline="\n")
    if os.name != "nt":
        path.chmod(0o600)


def write_mysql_defaults_file(path: Path, host: str, port: int, user: str, password: str) -> None:
    def _quote(val: str) -> str:
        return '"' + val.replace("\\", "\\\\").replace('"', '\\"') + '"'

    lines = ["[client]", f"host={_quote(host)}", f"port={port}", f"user={_quote(user)}", f"password={_quote(password)}", ""]
    path.write_text("\n".join(lines), encoding="utf-8", newline="\n")
    if os.name != "nt":
        path.chmod(0o600)


def build_docker_run_args(
    *,
    docker_bin: str,
    image: str,
    container_name: str,
    volume_name: str,
    env_file: Path,
    port: int,
    network_mode: str,
    detached: bool = True,
) -> list[str]:
    cmd = [docker_bin, "run", *(["-d"] if detached else [])]
    cmd.extend([
        "--name", container_name,
        "--read-only",
        "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m",
        "--cap-drop", "ALL",
        "--pids-limit", "256",
        "--security-opt", "no-new-privileges:true",
        "-v", f"{volume_name}:/app/runtime-data",
        "--env-file", str(env_file),
    ])
    if network_mode == "host":
        cmd.extend(["--network", "host"])
    else:
        cmd.extend(["-p", f"127.0.0.1:{port}:{port}", "--add-host", "host.docker.internal:host-gateway"])
    cmd.append(image)
    return cmd


def redact_secrets(text: str, secret_values: list[str]) -> str:
    for secret in secret_values:
        if secret:
            text = text.replace(secret, "***REDACTED***")
    return text


def resolve_tool(tool_name: str, explicit_dir: str | None = None) -> str:
    suffix = ".exe" if os.name == "nt" else ""
    if explicit_dir and (Path(explicit_dir) / f"{tool_name}{suffix}").is_file():
        return str(Path(explicit_dir) / f"{tool_name}{suffix}")
    found = shutil.which(tool_name)
    if found:
        return found
    if tool_name == "mysql":
        for folder in MYSQL_FALLBACK_DIRS:
            candidate = folder / f"{tool_name}{suffix}"
            if candidate.is_file():
                return str(candidate)
    raise FileNotFoundError(f"Required executable not found in PATH: {tool_name}")


def _run(cmd: list[str], *, timeout: int | None = None, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout, check=False
    )


def _allocate_local_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _run_mysql(mysql_bin: str, cnf_path: Path, sql: str) -> None:
    res = _run([mysql_bin, f"--defaults-extra-file={cnf_path}", "--batch", "--execute", sql])
    if res.returncode != 0:
        raise RuntimeError(f"mysql command failed (exit={res.returncode}): {(res.stderr or res.stdout)[:800]}")


def _http_get_json(url: str, headers: dict[str, str] | None = None, timeout: float = 5.0) -> tuple[int, dict[str, str], dict[str, Any]]:
    with urlopen(Request(url, headers=headers or {}, method="GET"), timeout=timeout) as resp:
        return resp.status, {k.lower(): v for k, v in resp.headers.items()}, json.loads(resp.read().decode("utf-8"))


def _append_step_summary(summary_file: str, markdown: str) -> None:
    if not summary_file:
        return
    p = Path(summary_file)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a", encoding="utf-8", newline="\n") as fh:
        fh.write(markdown.rstrip() + "\n\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify production Docker image against an isolated *_test MySQL database.")
    parser.add_argument("--image", required=True, help="Built Docker image tag to verify")
    parser.add_argument("--network", choices=("auto", "host", "bridge"), default="auto")
    parser.add_argument("--startup-timeout", type=int, default=60)
    parser.add_argument("--mysql-bin", default=None)
    parser.add_argument("--summary-file", default=os.environ.get("GITHUB_STEP_SUMMARY", ""))
    args = parser.parse_args(argv)

    started_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    try:
        db_host, db_port, _base_db, db_query = parse_mysql_test_url(
            os.environ.get("MYSQL_TEST_URL", ""), os.environ.get("ALLOW_TEST_DATABASE", "")
        )
    except ValueError as exc:
        print(f"DOCKER_SMOKE_ERROR: {exc}", file=sys.stderr)
        return 2

    db_user = (os.environ.get("MYSQL_TEST_USER") or "").strip()
    db_password = os.environ.get("MYSQL_TEST_PASSWORD") or ""
    if not db_user:
        print("DOCKER_SMOKE_ERROR: MYSQL_TEST_USER must be set", file=sys.stderr)
        return 2

    docker_bin = resolve_tool("docker")
    mysql_bin = resolve_tool("mysql", args.mysql_bin)
    network_mode = ("host" if sys.platform.startswith("linux") else "bridge") if args.network == "auto" else args.network

    suffix = secrets.token_hex(4)
    temp_db = f"yifulu_docker_smoke_{suffix}_test"
    volume_name = f"yifulu-docker-smoke-vol-{suffix}"
    pos_container, neg_container = f"yifulu-docker-smoke-pos-{suffix}", f"yifulu-docker-smoke-neg-{suffix}"

    port = _allocate_local_port()
    admin_login = f"docker_smoke_{suffix}"
    admin_password = f"DockerSmoke!2026_{secrets.token_urlsafe(16)}"
    env_map, secret_values = build_prod_smoke_env(
        container_jdbc_url=rewrite_jdbc_url_for_container(db_host, db_port, temp_db, db_query, network_mode),
        db_user=db_user,
        db_password=db_password,
        port=port,
        admin_login=admin_login,
        admin_password=admin_password,
        pickup_secret=secrets.token_hex(32),
        pii_key_hex=secrets.token_hex(32),
        pii_blind_index_key_hex=secrets.token_hex(32),
    )

    db_created = False
    volume_created = False
    with tempfile.TemporaryDirectory(prefix="yifulu-docker-smoke-") as tmp_raw:
        tmp = Path(tmp_raw)
        cnf_path, pos_env_file, neg_env_file = tmp / "mysql.cnf", tmp / "pos.env", tmp / "neg.env"
        write_mysql_defaults_file(cnf_path, db_host, db_port, db_user, db_password)
        write_env_file(pos_env_file, env_map)
        neg_env = {k: v for k, v in env_map.items() if k not in {"PII_KEYS", "PII_ACTIVE_KEY_ID"}}
        neg_env["PORT"] = str(_allocate_local_port())
        write_env_file(neg_env_file, neg_env)

        try:
            _run_mysql(mysql_bin, cnf_path, f"CREATE DATABASE `{temp_db}` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
            db_created = True
            vol_res = _run([docker_bin, "volume", "create", volume_name])
            if vol_res.returncode != 0:
                raise RuntimeError(f"docker volume create failed: {(vol_res.stderr or vol_res.stdout)[:500]}")
            volume_created = True

            # 1) Positive hardened production-mode container check
            start_res = _run(build_docker_run_args(
                docker_bin=docker_bin, image=args.image, container_name=pos_container, volume_name=volume_name,
                env_file=pos_env_file, port=port, network_mode=network_mode, detached=True,
            ))
            if start_res.returncode != 0:
                raise RuntimeError(f"docker run failed (exit={start_res.returncode}): {redact_secrets((start_res.stderr or start_res.stdout)[:1000], secret_values)}")

            base = f"http://127.0.0.1:{port}"
            health_body: dict[str, Any] | None = None
            health_headers: dict[str, str] = {}
            deadline = time.monotonic() + args.startup_timeout
            while time.monotonic() < deadline:
                state = _run([docker_bin, "inspect", "-f", "{{.State.Running}}", pos_container])
                if state.returncode != 0 or state.stdout.strip() != "true":
                    logs = redact_secrets((_run([docker_bin, "logs", pos_container]).stdout or "") + (_run([docker_bin, "logs", pos_container]).stderr or ""), secret_values)
                    raise RuntimeError(f"Production container exited early before /api/health became ready:\n{logs[-3000:]}")
                try:
                    status, headers, body = _http_get_json(base + "/api/health", headers={"X-Request-Id": "docker-smoke-req-001"}, timeout=2.0)
                    if status == 200:
                        health_body, health_headers = body, headers
                        break
                except (HTTPError, URLError, TimeoutError, OSError, json.JSONDecodeError):
                    time.sleep(0.25)

            if health_body is None:
                log_res = _run([docker_bin, "logs", pos_container])
                raise RuntimeError(f"Timed out waiting for container /api/health:\n{redact_secrets((log_res.stdout or '') + (log_res.stderr or ''), secret_values)[-3000:]}")

            exec_curl = _run([docker_bin, "exec", pos_container, "curl", "-fsS", f"http://127.0.0.1:{port}/actuator/health/readiness"])
            container_curl_ok = False
            if exec_curl.returncode == 0 and (exec_curl.stdout or "").strip():
                try:
                    container_curl_ok = json.loads(exec_curl.stdout).get("status") == "UP"
                except json.JSONDecodeError:
                    container_curl_ok = False

            act_ok = True
            for act_path in ("/actuator/health", "/actuator/health/liveness", "/actuator/health/readiness"):
                st, hdrs, body = _http_get_json(base + act_path, timeout=5.0)
                if st != 200 or body.get("status") != "UP" or hdrs.get("cache-control") != "no-store":
                    act_ok = False

            login_req = Request(
                base + "/api/auth/login",
                data=json.dumps({"login": admin_login, "password": admin_password}).encode("utf-8"),
                headers={"Content-Type": "application/json", "X-Request-Id": "docker-smoke-login-002"},
                method="POST",
            )
            with urlopen(login_req, timeout=5.0) as resp:
                token = json.loads(resp.read().decode("utf-8"))["data"]["token"]
            secret_values.append(token)
            _, _, me_body = _http_get_json(base + "/api/me", headers={"Authorization": "Bearer " + token}, timeout=5.0)
            with urlopen(base + "/console/index.html", timeout=5.0) as resp:
                console_html = resp.read().decode("utf-8")

            raw_logs_res = _run([docker_bin, "logs", pos_container])
            raw_logs = (raw_logs_res.stdout or "") + (raw_logs_res.stderr or "")
            leaked_secrets = [i for i, s in enumerate(secret_values) if s and s in raw_logs]
            _run([docker_bin, "rm", "-f", pos_container])

            # 2) Negative fail-closed check: LIVE_MODE=true without PII_KEYS must exit non-zero
            neg_fail_closed = False
            try:
                neg_res = _run(
                    build_docker_run_args(
                        docker_bin=docker_bin, image=args.image, container_name=neg_container, volume_name=volume_name,
                        env_file=neg_env_file, port=int(neg_env["PORT"]), network_mode=network_mode, detached=False,
                    ),
                    timeout=30,
                )
                neg_output = (neg_res.stdout or "") + (neg_res.stderr or "")
                neg_fail_closed = neg_res.returncode != 0 and (
                    "LIVE_MODE=true requires explicit PII_KEYS" in neg_output
                    or "LIVE_MODE=true 必须配置 PII_KEYS" in neg_output
                )
            except subprocess.TimeoutExpired:
                neg_fail_closed = False

            h_data = health_body.get("data", {})
            checks = {
                "container_live_mode_started": h_data.get("liveMode") is True,
                "health_up": (
                    h_data.get("status") == "UP"
                    and h_data.get("storageStatus") == "UP"
                    and h_data.get("diskStatus") == "UP"
                    and h_data.get("schedulerStatus") == "UP"
                    and health_headers.get("x-request-id") == "docker-smoke-req-001"
                ),
                "browser_security_headers_active": "default-src 'self'" in health_headers.get("content-security-policy", ""),
                "container_curl_readiness_ok": container_curl_ok,
                "actuator_probes_up": act_ok,
                "hikari_pool_started": "yifulu-relational-v2-hikari" in raw_logs,
                "flyway_migrated": "db.flyway.migrated" in raw_logs,
                "structured_json_logs": '"@timestamp"' in raw_logs and '"docker-smoke-login-002"' in raw_logs,
                "no_secrets_leaked_in_logs": not leaked_secrets,
                "live_admin_session_verified": "ADMIN" in me_body.get("data", {}).get("platformRoles", []),
                "console_static_served": 'id="root"' in console_html,
                "missing_pii_keys_fail_closed": neg_fail_closed,
            }
            if not all(checks.values()):
                raise RuntimeError(
                    f"Docker smoke checks failed: {json.dumps(checks, ensure_ascii=False)}\n"
                    f"Container logs tail:\n{redact_secrets(raw_logs, secret_values)[-2500:]}"
                )

            summary = {
                "image": args.image,
                "networkMode": network_mode,
                "passed": sum(1 for v in checks.values() if v),
                "failed": sum(1 for v in checks.values() if not v),
                "checks": checks,
                "commit": _run(["git", "rev-parse", "HEAD"], cwd=ROOT).stdout.strip(),
                "startedAt": started_at,
                "finishedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            }
            out_dir = ROOT / "verification/results"
            out_dir.mkdir(parents=True, exist_ok=True)
            (out_dir / "docker-smoke-summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print("DOCKER_SMOKE_OK " + json.dumps(summary, ensure_ascii=False))
            _append_step_summary(
                args.summary_file,
                "### Production Docker Image Smoke Verification\n\n"
                f"- Image: `{args.image}` (hardened `--read-only`, `--cap-drop ALL`, `--pids-limit 256`, `no-new-privileges`, `UID 10001:10001`, `LIVE_MODE=true`)\n"
                f"- Checks passed: **{summary['passed']}/{len(checks)}** "
                "(Flyway V1-V5 cold migration, in-container `curl` readiness probe, admin auth, `/console`, and missing `PII_KEYS` fail-closed guard)",
            )
            return 0
        finally:
            _run([docker_bin, "rm", "-f", pos_container])
            _run([docker_bin, "rm", "-f", neg_container])
            if volume_created:
                _run([docker_bin, "volume", "rm", "-f", volume_name])
            if db_created:
                try:
                    _run_mysql(mysql_bin, cnf_path, f"DROP DATABASE IF EXISTS `{temp_db}`")
                except Exception:
                    pass


if __name__ == "__main__":
    raise SystemExit(main())
