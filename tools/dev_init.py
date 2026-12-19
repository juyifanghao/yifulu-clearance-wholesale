#!/usr/bin/env python3
"""本地开发基础设施一键初始化脚本（人类标准工作流：Docker 跑依赖，IDEA/Vite 跑业务）。

功能：
1. 校验本机基础工具链（Docker、JDK 17、Maven、Node.js）。
2. 若缺失 `.env`，基于 `.env.example` 生成包含随机强口令的本地 `.env`（不入库、不回显口令）。
3. 若缺失 `market-app/src/main/resources/application-local.yml`（或指定 `--force`），
   生成与 `.env` 自动对齐的 Spring Boot `local` profile 配置（连接 Docker MySQL 8.4 与 Redis 7.4）。
4. 默认启动 `docker compose up -d --wait mysql redis`，等待数据库与缓存健康就绪。
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / ".env"
ENV_EXAMPLE = ROOT / ".env.example"
LOCAL_YML = ROOT / "market-app" / "src" / "main" / "resources" / "application-local.yml"

PLACEHOLDER_PREFIX = "replace-with-"
SECRET_KEYS = (
    "MYSQL_ROOT_PASSWORD",
    "MYSQL_PASSWORD",
    "PICKUP_SECRET",
    "BOOTSTRAP_ADMIN_PASSWORD",
)


def parse_env_lines(text: str) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        values[key] = val
    return values


def _is_placeholder(value: str | None) -> bool:
    return not value or value.startswith(PLACEHOLDER_PREFIX)


def _generate_secret(key: str) -> str:
    if key == "PICKUP_SECRET":
        return secrets.token_urlsafe(36)
    if key == "BOOTSTRAP_ADMIN_PASSWORD":
        return "Dev-" + secrets.token_urlsafe(12)
    return secrets.token_hex(16)


def yaml_quote(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def ensure_env_file(root: Path = ROOT) -> tuple[dict[str, str], bool]:
    env_file = root / ".env"
    env_example = root / ".env.example"
    if not env_example.is_file():
        raise SystemExit(f"缺失模板文件：{env_example}")

    created = False
    if not env_file.is_file():
        raw_text = env_example.read_text(encoding="utf-8")
        created = True
    else:
        raw_text = env_file.read_text(encoding="utf-8")

    values = parse_env_lines(raw_text)
    updated_keys: list[str] = []
    out_lines: list[str] = []
    seen_keys: set[str] = set()

    for line in raw_text.splitlines():
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and "=" in stripped:
            key = stripped.split("=", 1)[0].strip()
            seen_keys.add(key)
            if key in SECRET_KEYS and _is_placeholder(values.get(key)):
                new_val = _generate_secret(key)
                values[key] = new_val
                updated_keys.append(key)
                out_lines.append(f"{key}={new_val}")
                continue
        out_lines.append(line)

    for key in SECRET_KEYS:
        if key not in seen_keys:
            new_val = _generate_secret(key)
            values[key] = new_val
            updated_keys.append(key)
            out_lines.append(f"{key}={new_val}")

    if created or updated_keys:
        env_file.write_text("\n".join(out_lines) + "\n", encoding="utf-8", newline="\n")

    return values, created or bool(updated_keys)


def render_local_yml(env_values: dict[str, str]) -> str:
    mysql_port = (env_values.get("MYSQL_PORT") or "3307").strip()
    redis_port = (env_values.get("REDIS_PORT") or "6379").strip()
    db_password = env_values.get("MYSQL_PASSWORD", "")
    pickup_secret = env_values.get("PICKUP_SECRET", "")
    admin_login = (env_values.get("BOOTSTRAP_ADMIN_LOGIN") or "market_admin").strip()
    admin_password = env_values.get("BOOTSTRAP_ADMIN_PASSWORD", "")

    for name, val in (
        ("MYSQL_PASSWORD", db_password),
        ("PICKUP_SECRET", pickup_secret),
        ("BOOTSTRAP_ADMIN_PASSWORD", admin_password),
    ):
        if _is_placeholder(val):
            raise SystemExit(f".env 中的 {name} 仍为占位值或为空，请先补全或重新运行 init。")

    jdbc_url = (
        f"jdbc:mysql://127.0.0.1:{mysql_port}/yifulu_market_test"
        "?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC"
    )
    return "\n".join(
        [
            "# 由 tools/dev_init.py 自动生成（已在 .gitignore / .dockerignore 中忽略，切勿提交）。",
            "# 在 IDEA 中运行共享配置 `MarketApplication (local)` 即可生效。",
            "STORE_BACKEND: mysql-v2",
            "LIVE_MODE: false",
            f"JDBC_URL: {yaml_quote(jdbc_url)}",
            "DB_USER: market",
            f"DB_PASSWORD: {yaml_quote(db_password)}",
            f"PICKUP_SECRET: {yaml_quote(pickup_secret)}",
            f"BOOTSTRAP_ADMIN_LOGIN: {yaml_quote(admin_login)}",
            f"BOOTSTRAP_ADMIN_PASSWORD: {yaml_quote(admin_password)}",
            "TEST_PAYMENTS_ENABLED: true",
            "BANK_TRANSFER_ENABLED: false",
            "",
            "spring:",
            "  data:",
            "    redis:",
            "      host: 127.0.0.1",
            f"      port: {redis_port}",
            "      database: 0",
            "      timeout: 300ms",
            "",
            "market:",
            "  redis:",
            "    enabled: true",
            '    key-prefix: "yifulu:dev:"',
            "    pool-max: 16",
            "",
        ]
    )


def ensure_local_yml(
    env_values: dict[str, str],
    *,
    root: Path = ROOT,
    force: bool = False,
) -> tuple[Path, str]:
    target = root / "market-app" / "src" / "main" / "resources" / "application-local.yml"
    expected_port = (env_values.get("MYSQL_PORT") or "3307").strip()
    if target.is_file() and not force:
        existing = target.read_text(encoding="utf-8", errors="replace")
        port_match = re.search(r"127\.0\.0\.1:(\d+)/", existing)
        if port_match and port_match.group(1) != expected_port:
            return target, f"preserved-port-mismatch:{port_match.group(1)}->{expected_port}"
        return target, "preserved"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(render_local_yml(env_values), encoding="utf-8", newline="\n")
    return target, "overwritten" if force else "created"


def _resolve_mvn() -> str | None:
    for candidate in ("mvn.cmd", "mvn"):
        found = shutil.which(candidate)
        if found:
            return found
    for home_var in ("MAVEN_HOME", "M2_HOME"):
        home = os.environ.get(home_var)
        if home:
            for rel in ("bin/mvn.cmd", "bin/mvn"):
                candidate = Path(home) / rel
                if candidate.is_file():
                    return str(candidate)
    return None


def check_toolchain() -> None:
    checks = {
        "docker": shutil.which("docker"),
        "java": shutil.which("java"),
        "mvn": _resolve_mvn(),
        "node": shutil.which("node"),
        "npm": shutil.which("npm") or shutil.which("npm.cmd"),
    }
    for name, path in checks.items():
        status = f"OK ({path})" if path else "MISSING"
        print(f"  - {name:<6}: {status}")


def start_docker_infra(root: Path = ROOT) -> None:
    docker = shutil.which("docker")
    if not docker:
        raise SystemExit("未检测到 docker 命令，请先安装并启动 Docker Desktop。")
    probe = subprocess.run([docker, "info"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    if probe.returncode != 0:
        raise SystemExit(
            "Docker 引擎尚未就绪，请先打开 Docker Desktop 等待左下角显示 Engine running 后重试。\n"
            f"详情：{(probe.stderr or '').strip()}"
        )
    print("[3/3] 正在启动 Docker 基础设施（mysql:8.4 + redis:7.4）并等待健康检查...")
    subprocess.run(
        [docker, "compose", "up", "-d", "--wait", "mysql", "redis"],
        cwd=root,
        check=True,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="初始化本地人类标准开发环境（Docker 依赖 + IDEA local profile）")
    parser.add_argument("--force", action="store_true", help="覆盖已有的 application-local.yml 并与 .env 对齐")
    parser.add_argument("--no-docker", action="store_true", help="仅检查工具链并生成配置文件，不启动 Docker 容器")
    args = parser.parse_args(argv)

    print("[1/3] 检查本机工具链：")
    check_toolchain()

    print("[2/3] 检查并对齐 .env 与 application-local.yml：")
    env_values, env_changed = ensure_env_file(ROOT)
    print(f"  - .env                  : {'已生成/补全随机口令' if env_changed else '已存在，保持不变'}")

    yml_path, yml_status = ensure_local_yml(env_values, root=ROOT, force=args.force)
    if yml_status.startswith("preserved-port-mismatch:"):
        old_port, new_port = yml_status.split(":", 1)[1].split("->", 1)
        print(
            f"  - application-local.yml : 已保留（注意当前连的是 :{old_port}，"
            f"与 Docker Compose :{new_port} 不一致；如需切换请加 --force）"
        )
    elif yml_status == "preserved":
        print("  - application-local.yml : 已存在，保持不变（如需按 .env 重生成请加 --force）")
    else:
        print(f"  - application-local.yml : 已写入 {yml_path.relative_to(ROOT)}（口令已与 .env 对齐，未回显）")

    if args.no_docker:
        print("[3/3] 已按 --no-docker 跳过容器启动。")
    else:
        start_docker_infra(ROOT)

    mysql_port = (env_values.get("MYSQL_PORT") or "3307").strip()
    redis_port = (env_values.get("REDIS_PORT") or "6379").strip()
    print("\n下一步（人类标准开发流程）：")
    print(f"  1. 基础设施已就绪：MySQL 8.4 -> 127.0.0.1:{mysql_port}，Redis 7.4 -> 127.0.0.1:{redis_port}")
    print("  2. 在 IDEA 中直接运行共享配置 `MarketApplication (local)`（端口 8080，自动执行 Flyway V1–V7）")
    print("  3. 前端热更新联调：npm --prefix clients/admin-web run dev（端口 4173，自动代理 /api -> 8080）")
    print("  4. 若需演示业务数据：服务启动后执行 python tools/seed_demo.py（口令见本地 .env 的 BOOTSTRAP_ADMIN_PASSWORD）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
