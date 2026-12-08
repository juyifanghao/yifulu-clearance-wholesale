#!/usr/bin/env python3
"""隔离本地 HTTP 宿主托管与自动增量重编译。

特点：
- 默认在专属端口（18087）与专属工作区临时目录（runtime-data/phase0-stateful-fuzzer/）启动 LocalServer；
- 每次启动前检查 market-*/src/main/java（排除 spring）源码指纹，源码变动自动重新 javac 编译，绝不复用过期字节码；
- 支持 LIVE_MODE=false 且开启模拟微信支付/模拟微信发货/模拟物流/模拟面单，绝不请求外部真实资金通道；
- 也支持直接连接外部 --base-url 指向的新旧后端。
"""

from __future__ import annotations

import hashlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Optional

REPO_ROOT = Path(__file__).resolve().parents[2]
BUILD_DIR = REPO_ROOT / ".build"
STAMP_FILE = BUILD_DIR / ".stateful-fuzzer-javac.stamp"
DEFAULT_PORT = 18087
DEFAULT_DATA_ROOT = REPO_ROOT / "runtime-data" / "phase0-stateful-fuzzer"


def _collect_java_sources() -> list[Path]:
    """收集 LocalServer 所需的全部生产 Java 源码（排除 Spring 壳与需 Maven 依赖的 MyBatis 关系型层）。"""
    sources = [
        p
        for p in sorted(REPO_ROOT.glob("market-*/src/main/java/**/*.java"))
        if "/app/spring/" not in p.as_posix() and "/infrastructure/mybatis/" not in p.as_posix()
    ]
    return sources


def _compute_source_fingerprint(sources: list[Path]) -> str:
    """对全部 Java 源码路径与完整文件内容计算 SHA-256 指纹，彻底消除同时间戳同字节漏编风险。"""
    hasher = hashlib.sha256()
    for path in sources:
        rel = path.relative_to(REPO_ROOT).as_posix()
        data = path.read_bytes()
        hasher.update(rel.encode("utf-8"))
        hasher.update(b"\0")
        hasher.update(str(len(data)).encode("ascii"))
        hasher.update(b"\0")
        hasher.update(data)
        hasher.update(b"\n")
    return hasher.hexdigest()


def ensure_compiled(force: bool = False) -> dict[str, object]:
    """检测源码变化并在需要时自动重编译，绝不复用过期字节码。"""
    sources = _collect_java_sources()
    if not sources:
        raise RuntimeError(f"未在 {REPO_ROOT} 下找到 Java 生产源码")
    fingerprint = _compute_source_fingerprint(sources)
    local_server_cls = BUILD_DIR / "com" / "yifulu" / "market" / "app" / "LocalServer.class"

    if not force and local_server_cls.exists() and STAMP_FILE.exists():
        try:
            saved = json.loads(STAMP_FILE.read_text(encoding="utf-8"))
            if saved.get("fingerprint") == fingerprint and saved.get("count") == len(sources):
                return {"recompiled": False, "sourceCount": len(sources), "fingerprint": fingerprint[:12]}
        except Exception:
            pass

    if BUILD_DIR.exists():
        shutil.rmtree(BUILD_DIR)
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    arg_file = BUILD_DIR / "fuzzer-sources.txt"
    arg_file.write_text(
        "\n".join('"' + str(p).replace("\\", "/") + '"' for p in sources),
        encoding="utf-8",
    )
    started = time.monotonic()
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
        str(BUILD_DIR),
        "@" + str(arg_file),
    ]
    proc = subprocess.run(
        cmd,
        cwd=REPO_ROOT,
        text=True,
        encoding="utf-8",
        errors="replace",
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"javac 自动编译失败（exit={proc.returncode}）：\n{proc.stdout[-3000:]}")
    STAMP_FILE.write_text(
        json.dumps({"fingerprint": fingerprint, "count": len(sources)}, ensure_ascii=False),
        encoding="utf-8",
    )
    return {
        "recompiled": True,
        "sourceCount": len(sources),
        "fingerprint": fingerprint[:12],
        "seconds": round(time.monotonic() - started, 2),
    }


def _wait_port_free(port: int, timeout_sec: float = 5.0) -> None:
    """等待本地端口释放，避免相邻种子重启时发生端口占用竞态。"""
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
                return
            except OSError:
                time.sleep(0.05)


class ManagedLocalServer:
    """在专属端口与专属数据目录内托管隔离 LocalServer 进程。"""

    def __init__(
        self,
        port: int = DEFAULT_PORT,
        run_tag: str = "run",
        data_root: Path = DEFAULT_DATA_ROOT,
        keep_data: bool = False,
        extra_env: Optional[dict[str, str]] = None,
    ) -> None:
        self.port = port
        self.run_tag = run_tag
        self.keep_data = keep_data
        self.work_dir = data_root / f"{run_tag}-{secrets.token_hex(4)}"
        self.data_dir = self.work_dir / "data"
        self.web_dir = self.work_dir / "web"
        self.log_path = self.work_dir / "server.log"
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.admin_login = "fuzzer_admin"
        self.admin_password = f"FuzzAdm!{secrets.token_hex(12)}"
        self.extra_env = dict(extra_env or {})
        self.process: Optional[subprocess.Popen[str]] = None
        self._log_file = None

    def start(self) -> None:
        """创建隔离目录并启动 LocalServer，轮询 /api/health 直至就绪。"""
        _wait_port_free(self.port)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        (self.web_dir / "console").mkdir(parents=True, exist_ok=True)
        (self.web_dir / "console" / "index.html").write_text(
            "<!doctype html><div id='fuzzer-console'></div>",
            encoding="utf-8",
        )
        env = {
            **os.environ,
            "BIND_HOST": "127.0.0.1",
            "PORT": str(self.port),
            "WEB_DIR": str(self.web_dir),
            "STORE_BACKEND": "file",
            "DATA_DIR": str(self.data_dir),
            "PICKUP_SECRET": secrets.token_hex(32),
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
            "WECHAT_MCH_ID": "",
            "WECHAT_PAY_ACCOUNTS_FILE": "",
            "FUNDS_APPROVAL_REF": "",
            "WECHAT_APP_ID": "",
            "WECHAT_APP_SECRET": "",
        }
        env.update(self.extra_env)
        self._log_file = self.log_path.open("w", encoding="utf-8", errors="replace")
        self.process = subprocess.Popen(
            [
                "java",
                "-Xms64m",
                "-Xmx256m",
                "-Dfile.encoding=UTF-8",
                "-Dsun.stdout.encoding=UTF-8",
                "-Dsun.stderr.encoding=UTF-8",
                "-cp",
                str(BUILD_DIR),
                "com.yifulu.market.app.LocalServer",
            ],
            cwd=REPO_ROOT,
            env=env,
            stdout=self._log_file,
            stderr=subprocess.STDOUT,
            text=True,
        )
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                tail = self.read_log_tail()
                raise RuntimeError(f"LocalServer 启动失败（exit={self.process.returncode}）：\n{tail}")
            try:
                with urllib.request.urlopen(self.base_url + "/api/health", timeout=1.0) as resp:
                    if resp.status == 200:
                        return
            except Exception:
                time.sleep(0.05)
        raise RuntimeError(f"LocalServer 在 20 秒内未就绪（port={self.port}）：\n{self.read_log_tail()}")

    def read_log_tail(self, max_chars: int = 2000) -> str:
        """读取服务端末尾日志，便于排查启动或 500 故障。"""
        if self._log_file:
            try:
                self._log_file.flush()
            except Exception:
                pass
        if self.log_path.exists():
            return self.log_path.read_text(encoding="utf-8", errors="replace")[-max_chars:]
        return ""

    def stop(self) -> None:
        """温和停止 LocalServer，超时后强杀。"""
        if self.process is not None and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=6.0)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=4.0)
        self.process = None
        if self._log_file is not None:
            try:
                self._log_file.close()
            except Exception:
                pass
            self._log_file = None

    def close(self) -> None:
        """停止进程并清理本次临时数据目录（除非指定 keep_data）。"""
        self.stop()
        if not self.keep_data and self.work_dir.exists():
            shutil.rmtree(self.work_dir, ignore_errors=True)

    def __enter__(self) -> "ManagedLocalServer":
        self.start()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()
