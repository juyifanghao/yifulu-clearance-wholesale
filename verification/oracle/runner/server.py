"""黑盒裁判本地服务进程管理器（专属端口、干净数据目录隔离与源码变更自动重编译）。"""
from __future__ import annotations

import hashlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_PORT = 18083
DEFAULT_HOST = "127.0.0.1"
DEFAULT_DATA_ROOT_REL = Path("runtime-data") / "phase0-golden-oracle"
COMPILE_STAMP_REL = Path(".build") / ".oracle-compile-stamp.json"

# 进程级缓存：同一次 CLI 调用执行多条场景时，源码未变化不重复编译
_VERIFIED_FINGERPRINT_BY_ROOT: dict[Path, str] = {}


def repo_root() -> Path:
    """定位当前 worktree 仓库根目录。"""
    return Path(__file__).resolve().parents[3]


def _collect_local_server_sources(root: Path) -> list[Path]:
    """收集 LocalServer 所需的全部生产 Java 源文件（与 tools/verify.py 保持一致，排除 Spring 宿主）。"""
    return sorted(
        p
        for p in root.glob("market-*/src/main/java/**/*.java")
        if "/app/spring/" not in p.as_posix()
    )


def _compute_sources_fingerprint(root: Path, sources: list[Path]) -> tuple[str, int]:
    """基于相对路径、文件字节数与 mtime_ns 计算源码指纹，兼顾修改、增删与回退时间戳。"""
    hasher = hashlib.sha256()
    newest_mtime_ns = 0
    for src in sources:
        st = src.stat()
        rel = src.relative_to(root).as_posix()
        hasher.update(f"{rel}:{st.st_size}:{st.st_mtime_ns}\n".encode("utf-8"))
        if st.st_mtime_ns > newest_mtime_ns:
            newest_mtime_ns = st.st_mtime_ns
    return hasher.hexdigest(), newest_mtime_ns


def ensure_compiled(
    root: Path, *, force_rebuild: bool = False, no_rebuild: bool = False
) -> bool:
    """确认 LocalServer 字节码与当前生产源码同步；若源码较新或指纹变化则自动增量重编译。

    返回 True 表示本次触发了重新编译，False 表示复用最新字节码。
    """
    build_dir = root / ".build"
    marker = build_dir / "com" / "yifulu" / "market" / "app" / "LocalServer.class"
    stamp_path = root / COMPILE_STAMP_REL

    if no_rebuild:
        if not marker.is_file():
            raise RuntimeError(
                f"已指定 --no-rebuild，但缺少已编译字节码：{marker}；请先编译或移除 --no-rebuild"
            )
        return False

    sources = _collect_local_server_sources(root)
    if not sources:
        raise RuntimeError(f"在 {root} 下未找到任何生产 Java 源码（market-*/src/main/java）")

    fingerprint, newest_mtime_ns = _compute_sources_fingerprint(root, sources)
    resolved_root = root.resolve()

    # 1. 同进程已核验且指纹未变，直接复用
    if (
        not force_rebuild
        and marker.is_file()
        and _VERIFIED_FINGERPRINT_BY_ROOT.get(resolved_root) == fingerprint
    ):
        return False

    # 2. 检查磁盘印记与字节码时间戳，避免任何生产源码改动后静默复用旧 .build（假绿防护）
    needs_compile = force_rebuild or not marker.is_file()
    if not needs_compile:
        marker_mtime_ns = marker.stat().st_mtime_ns
        if newest_mtime_ns > marker_mtime_ns:
            needs_compile = True
        elif stamp_path.is_file():
            try:
                recorded = json.loads(stamp_path.read_text(encoding="utf-8"))
                if recorded.get("fingerprint") != fingerprint:
                    needs_compile = True
            except Exception:
                needs_compile = True
        else:
            # 尚无 oracle 指纹印记（例如仅跑过旧 verify.py），以保守策略重编一次并落盘印记
            needs_compile = True

    if not needs_compile:
        _VERIFIED_FINGERPRINT_BY_ROOT[resolved_root] = fingerprint
        return False

    # 3. 仅编译 LocalServer 所需生产 Java 源码，不改写任何受追踪生成物（如 openapi.json）
    build_dir.mkdir(parents=True, exist_ok=True)
    arg_file = build_dir / "oracle-sources.txt"
    arg_file.write_text(
        "\n".join('"' + str(p).replace("\\", "/") + '"' for p in sources),
        encoding="utf-8",
        newline="\n",
    )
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
        f"@{arg_file}",
    ]
    proc = subprocess.run(
        cmd,
        cwd=root,
        text=True,
        encoding="utf-8",
        errors="replace",
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"自动重编译 LocalServer 生产源码失败（exit={proc.returncode}，共 {len(sources)} 个文件）：\n"
            f"{proc.stdout[-3000:]}"
        )

    stamp_path.write_text(
        json.dumps(
            {
                "fingerprint": fingerprint,
                "sourceCount": len(sources),
                "newestSourceMtimeNs": newest_mtime_ns,
            },
            indent=2,
            sort_keys=True,
        )
        + "\n",
        encoding="utf-8",
        newline="\n",
    )
    _VERIFIED_FINGERPRINT_BY_ROOT[resolved_root] = fingerprint
    return True


def _is_port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.2)
        return sock.connect_ex((host, port)) == 0


class IsolatedLocalServer:
    """在专属端口与专属干净数据目录内启停 LocalServer（file 后端、LIVE_MODE=false、沙箱支付开启）。"""

    def __init__(
        self,
        scenario_id: str,
        *,
        host: str = DEFAULT_HOST,
        port: int = DEFAULT_PORT,
        extra_env: dict[str, str] | None = None,
        root: Path | None = None,
        no_rebuild: bool = False,
    ) -> None:
        self.root = root or repo_root()
        self.scenario_id = scenario_id
        self.host = host
        self.port = port
        self.base_url = f"http://{host}:{port}"
        self.admin_login = "oracle_admin"
        # 每次启动生成全新的强密码与自提码密钥，验证归一化器不依赖固定密钥
        self.admin_password = f"Oracle!{secrets.token_urlsafe(18)}"
        self.work_dir = self.root / DEFAULT_DATA_ROOT_REL / scenario_id
        self.data_dir = self.work_dir / "data"
        self.web_dir = self.work_dir / "web"
        self.log_path = self.work_dir / "server.log"
        self.extra_env = dict(extra_env or {})
        self.no_rebuild = no_rebuild
        self._process: subprocess.Popen[str] | None = None
        self._log_file = None

    def _prepare_clean_dir(self) -> None:
        if self.work_dir.exists():
            shutil.rmtree(self.work_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        (self.web_dir / "console").mkdir(parents=True, exist_ok=True)
        (self.web_dir / "console" / "index.html").write_text(
            '<!doctype html><div id="root" data-fixture="oracle"></div>',
            encoding="utf-8",
        )

    def _build_env(self) -> dict[str, str]:
        env = dict(os.environ)
        env.update(
            {
                "PORT": str(self.port),
                "BIND_HOST": self.host,
                "STORE_BACKEND": "file",
                "DATA_DIR": str(self.data_dir),
                "WEB_DIR": str(self.web_dir),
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
        )
        for k, v in self.extra_env.items():
            env[str(k)] = str(v)
        return env

    def start(self, *, startup_timeout_sec: float = 20.0) -> None:
        ensure_compiled(self.root, no_rebuild=self.no_rebuild)
        if _is_port_open(self.host, self.port):
            raise RuntimeError(
                f"专属端口 {self.host}:{self.port} 已被占用，拒绝复用其他进程以避免并行污染"
            )
        self._prepare_clean_dir()
        self._log_file = self.log_path.open("w", encoding="utf-8")
        cmd = [
            "java",
            "-Dfile.encoding=UTF-8",
            "-Dsun.stdout.encoding=UTF-8",
            "-Dsun.stderr.encoding=UTF-8",
            "-cp",
            str(self.root / ".build"),
            "com.yifulu.market.app.LocalServer",
        ]
        self._process = subprocess.Popen(
            cmd,
            cwd=self.root,
            env=self._build_env(),
            stdout=self._log_file,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        deadline = time.monotonic() + startup_timeout_sec
        while time.monotonic() < deadline:
            if self._process.poll() is not None:
                tail = self._read_log_tail()
                raise RuntimeError(
                    f"场景 {self.scenario_id} 本地服务提前退出（exit={self._process.returncode}）：\n{tail}"
                )
            try:
                with urllib.request.urlopen(f"{self.base_url}/api/health", timeout=1.0) as resp:
                    if resp.status == 200:
                        return
            except Exception:
                time.sleep(0.1)
        tail = self._read_log_tail()
        self.stop()
        raise RuntimeError(f"场景 {self.scenario_id} 本地服务健康检查超时：\n{tail}")

    def stop(self) -> None:
        if self._process is not None:
            if self._process.poll() is None:
                self._process.terminate()
                try:
                    self._process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    self._process.kill()
                    self._process.wait(timeout=5)
            self._process = None
        if self._log_file is not None:
            self._log_file.close()
            self._log_file = None
        # 等待端口彻底释放，避免下一场景立刻绑定同一专属端口时冲突
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline and _is_port_open(self.host, self.port):
            time.sleep(0.05)

    def _read_log_tail(self, limit: int = 2000) -> str:
        try:
            if self._log_file is not None:
                self._log_file.flush()
            return self.log_path.read_text(encoding="utf-8", errors="replace")[-limit:]
        except Exception:
            return "<无法读取日志>"

    def __enter__(self) -> IsolatedLocalServer:
        self.start()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.stop()
