#!/usr/bin/env python3
"""黑盒 HTTP 客户端与本地测试服务生命周期管理器（专属端口 18082，零 Java 内部类依赖）。"""
from __future__ import annotations

from dataclasses import dataclass
import http.client
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import time
from typing import Any
import urllib.error
import urllib.parse
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PORT = 18082
DEFAULT_DATA_ROOT = ROOT / "runtime-data" / "phase0-access-matrix"
ALLOWED_CATEGORIES = "GENERAL,HARDWARE,APPAREL,OFFICE,PACKAGING,EQUIPMENT,DISPLAY"
DEFAULT_HTTP_TIMEOUT = max(15.0, float(os.environ.get("ACCESS_MATRIX_HTTP_TIMEOUT", "60.0")))
BATCH_OP_MIN_TIMEOUT = 90.0
BATCH_OP_PATHS = frozenset({"/api/admin/run-jobs", "/api/admin/reencrypt-pii"})


@dataclass(frozen=True)
class HttpResult:
    method: str
    path: str
    status: int
    body_bytes: bytes
    headers: dict[str, str]
    json_body: Any

    @property
    def data(self) -> Any:
        if isinstance(self.json_body, dict) and "data" in self.json_body:
            return self.json_body["data"]
        return self.json_body

    @property
    def error_code(self) -> str:
        if isinstance(self.json_body, dict):
            code = self.json_body.get("code")
            if isinstance(code, str):
                return code
        return ""

    @property
    def body_text(self) -> str:
        return self.body_bytes.decode("utf-8", errors="replace")


class BlackBoxClient:
    """纯 HTTP 黑盒客户端：仅发真实 HTTP 请求，不直接触碰数据库或 Java 内部状态。"""

    def __init__(self, base_url: str, timeout: float | None = None):
        self.base_url = base_url.rstrip("/")
        self.timeout = DEFAULT_HTTP_TIMEOUT if timeout is None else float(timeout)

    def request(
        self,
        method: str,
        path: str,
        body: Any = None,
        token: str | None = None,
        idempotency_key: str | None = None,
        headers: dict[str, str] | None = None,
        timeout: float | None = None,
    ) -> HttpResult:
        req_headers = {"Accept": "application/json", **(headers or {})}
        if token:
            req_headers["Authorization"] = f"Bearer {token}"
        if idempotency_key:
            req_headers["Idempotency-Key"] = idempotency_key
        raw_body: bytes | None = None
        if body is not None:
            req_headers["Content-Type"] = "application/json"
            raw_body = json.dumps(body, ensure_ascii=False).encode("utf-8")

        url = self.base_url + path
        path_only = path.split("?", 1)[0]
        req_timeout = self.timeout if timeout is None else float(timeout)
        if path_only in BATCH_OP_PATHS:
            req_timeout = max(req_timeout, BATCH_OP_MIN_TIMEOUT)
        can_retry = method.upper() == "GET" or bool(idempotency_key)
        max_attempts = 2 if can_retry else 1
        status = 0
        raw = b""
        resp_headers: dict[str, str] = {}
        for attempt in range(max_attempts):
            req = urllib.request.Request(url, data=raw_body, headers=req_headers, method=method)
            try:
                with urllib.request.urlopen(req, timeout=req_timeout) as resp:
                    status = resp.status
                    raw = resp.read()
                    resp_headers = {k.lower(): v for k, v in resp.headers.items()}
                break
            except urllib.error.HTTPError as err:
                status = err.code
                raw = err.read()
                resp_headers = {k.lower(): v for k, v in err.headers.items()}
                break
            except (http.client.RemoteDisconnected, ConnectionResetError, TimeoutError):
                if attempt + 1 >= max_attempts:
                    raise
                time.sleep(0.15)
            except urllib.error.URLError as err:
                if (
                    isinstance(err.reason, (ConnectionResetError, http.client.RemoteDisconnected, TimeoutError))
                    and attempt + 1 < max_attempts
                ):
                    time.sleep(0.15)
                    continue
                raise

        parsed: Any = None
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except Exception:
            parsed = None
        return HttpResult(
            method=method,
            path=path,
            status=status,
            body_bytes=raw,
            headers=resp_headers,
            json_body=parsed,
        )

    def command(
        self,
        http_name: str,
        payload: dict[str, Any],
        token: str | None,
        idempotency_key: str | None = None,
        headers: dict[str, str] | None = None,
    ) -> HttpResult:
        return self.request(
            "POST",
            f"/api/commands/{http_name}",
            body=payload,
            token=token,
            idempotency_key=idempotency_key or uuid.uuid4().hex,
            headers=headers,
        )

    def query(
        self,
        view: str,
        token: str | None,
        scope: str = "buyer",
        merchant_id: str = "",
        supplier_id: str = "",
        state: str = "",
        enrich: bool = False,
        headers: dict[str, str] | None = None,
    ) -> HttpResult:
        params: dict[str, str] = {"view": view, "scope": scope}
        if merchant_id:
            params["merchantId"] = merchant_id
        if supplier_id:
            params["supplierId"] = supplier_id
        if state:
            params["state"] = state
        if enrich:
            params["enrich"] = "true"
        return self.request(
            "GET",
            "/api/query?" + urllib.parse.urlencode(params),
            token=token,
            headers=headers,
        )


def ensure_backend_compiled() -> None:
    """若 worktree 尚未编译 .build 或任一生产 Java 源码更新，则使用裸 javac 重新编译（不修改任何仓库受跟踪文件）。"""
    build_dir = ROOT / ".build"
    entry_class = build_dir / "com" / "yifulu" / "market" / "app" / "LocalServer.class"
    source_paths = sorted(
        p
        for p in ROOT.glob("market-*/src/main/java/**/*.java")
        if "/app/spring/" not in p.as_posix() and "/infrastructure/mybatis/" not in p.as_posix()
    )
    if entry_class.is_file() and source_paths:
        built_mtime = entry_class.stat().st_mtime
        if max(p.stat().st_mtime for p in source_paths) <= built_mtime:
            return
    if build_dir.exists():
        shutil.rmtree(build_dir)
    build_dir.mkdir(exist_ok=True)
    sources = [str(p) for p in source_paths]
    manifest = build_dir / "sources-access-matrix.txt"
    manifest.write_text("\n".join('"' + p.replace("\\", "/") + '"' for p in sources), encoding="utf-8")
    cmd = [
        "javac",
        "-J-Dfile.encoding=UTF-8",
        "-J-Dsun.stdout.encoding=UTF-8",
        "-J-Dsun.stderr.encoding=UTF-8",
        "--release",
        "17",
        "-encoding",
        "UTF-8",
        "-d",
        str(build_dir),
        "@" + str(manifest),
    ]
    res = subprocess.run(cmd, cwd=ROOT, text=True, encoding="utf-8", errors="replace", capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"javac 编译失败 (exit={res.returncode}):\n{res.stdout}\n{res.stderr}")


def _port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.3)
        return sock.connect_ex((host, port)) == 0


class IsolatedLocalServer:
    """在专属端口（默认 18082）与专属数据目录内拉起 file 后端 LocalServer。"""

    def __init__(
        self,
        port: int = DEFAULT_PORT,
        data_root: Path = DEFAULT_DATA_ROOT,
        clean: bool = True,
    ):
        self.host = "127.0.0.1"
        self.port = port
        self.base_url = f"http://{self.host}:{self.port}"
        self.data_root = data_root
        self.clean = clean
        self.admin_login = "market_admin"
        self.admin_password = f"Phase0Access!{secrets.token_urlsafe(10)}"
        self.pickup_secret = secrets.token_hex(32)
        self.process: subprocess.Popen[Any] | None = None
        self.log_handle: Any = None
        self.log_path = self.data_root / "server.log"

    def start(self) -> None:
        ensure_backend_compiled()
        if _port_open(self.host, self.port):
            raise RuntimeError(f"专属端口 {self.port} 已被占用，拒绝覆盖运行中服务")
        if self.clean and self.data_root.exists():
            shutil.rmtree(self.data_root)
        data_dir = self.data_root / "data"
        web_dir = self.data_root / "web"
        data_dir.mkdir(parents=True, exist_ok=True)
        (web_dir / "console").mkdir(parents=True, exist_ok=True)
        (web_dir / "console" / "index.html").write_text("<!doctype html><div>access-matrix</div>", encoding="utf-8")

        env = {
            **os.environ,
            "BIND_HOST": self.host,
            "PORT": str(self.port),
            "STORE_BACKEND": "file",
            "DATA_DIR": str(data_dir),
            "WEB_DIR": str(web_dir),
            "PICKUP_SECRET": self.pickup_secret,
            "BOOTSTRAP_ADMIN_LOGIN": self.admin_login,
            "BOOTSTRAP_ADMIN_PASSWORD": self.admin_password,
            "LIVE_MODE": "false",
            "TEST_PAYMENTS_ENABLED": "true",
            "BANK_TRANSFER_ENABLED": "true",
            "WECHAT_PAY_ENABLED": "false",
            "WECHAT_PAY_SIMULATOR_ENABLED": "true",
            "WECHAT_SHIPPING_SIMULATOR_ENABLED": "true",
            "LOGISTICS_TRACKING_PROVIDER": "SIMULATOR",
            "WAYBILL_PROVIDER": "SIMULATOR",
            "PC_STOREFRONT_ENABLED": "true",
            "ALLOWED_CATEGORIES": ALLOWED_CATEGORIES,
            "ALLOWED_SELLER_TYPES": "SELF_OPERATED,FACTORY,MERCHANT",
            "ENABLED_SCENES": "CLEARANCE,WHOLESALE",
        }
        self.log_handle = self.log_path.open("w", encoding="utf-8")
        jvm_xmx = os.environ.get("ACCESS_MATRIX_JVM_XMX", "512m").strip() or "512m"
        self.process = subprocess.Popen(
            [
                "java",
                f"-Xmx{jvm_xmx}",
                "-Dfile.encoding=UTF-8",
                "-Dsun.stdout.encoding=UTF-8",
                "-Dsun.stderr.encoding=UTF-8",
                "-cp",
                str(ROOT / ".build"),
                "com.yifulu.market.app.LocalServer",
            ],
            cwd=ROOT,
            env=env,
            stdout=self.log_handle,
            stderr=subprocess.STDOUT,
        )
        for _ in range(180):
            if self.process.poll() is not None:
                self.log_handle.flush()
                tail = self.log_path.read_text(encoding="utf-8", errors="replace")[-2500:]
                raise RuntimeError(f"LocalServer 启动失败 (exit={self.process.returncode}):\n{tail}")
            try:
                res = BlackBoxClient(self.base_url, timeout=2.0).request("GET", "/api/health")
                if res.status == 200 and isinstance(res.data, dict) and res.data.get("status") == "UP":
                    return
            except Exception:
                time.sleep(0.15)
        raise RuntimeError(f"等待 {self.base_url}/api/health 就绪超时")

    def stop(self) -> None:
        if self.process is not None and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)
        if self.log_handle is not None:
            self.log_handle.close()
            self.log_handle = None
        for _ in range(50):
            if not _port_open(self.host, self.port):
                time.sleep(0.2)
                break
            time.sleep(0.1)


def find_leaked_markers(resp: HttpResult, forbidden_markers: list[str]) -> list[str]:
    """检查被拒响应体（401/403/404）是否意外泄漏受害者敏感信息。"""
    text = resp.body_text
    if not text:
        return []
    leaks: list[str] = []
    for marker in forbidden_markers:
        if marker and len(marker) >= 4 and marker in text:
            leaks.append(marker)
    return leaks
