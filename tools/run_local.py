#!/usr/bin/env python3
"""Spring Boot 本地宿主启动器（STORE_BACKEND=mysql-v2）。默认不连接真实资金。"""
from pathlib import Path
import os
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def find_fat_jar() -> Path | None:
    target = ROOT / "market-app" / "target"
    if not target.is_dir():
        return None
    jars = sorted(
        p for p in target.glob("market-app-*.jar")
        if not p.name.endswith(".original") and p.is_file()
    )
    return jars[-1] if jars else None


def resolve_mvn() -> str:
    for candidate in ("mvn.cmd", "mvn"):
        found = shutil.which(candidate)
        if found:
            return found
    raise SystemExit("Maven (mvn) not found in PATH; install Maven or build market-app fat-jar first.")


def main() -> int:
    jar = find_fat_jar()
    if jar is None:
        subprocess.run([resolve_mvn(), "-B", "-ntp", "package"], check=True, cwd=ROOT)
        jar = find_fat_jar()
        if jar is None:
            raise SystemExit("Failed to locate packaged market-app fat-jar under market-app/target/")

    required = [
        "JDBC_URL",
        "DB_USER",
        "DB_PASSWORD",
        "PICKUP_SECRET",
        "BOOTSTRAP_ADMIN_LOGIN",
        "BOOTSTRAP_ADMIN_PASSWORD",
    ]
    missing = [key for key in required if not os.environ.get(key)]
    if missing:
        raise SystemExit("Set environment variables first: " + ", ".join(missing) + "; see README")

    env = {**os.environ}
    env.setdefault("STORE_BACKEND", "mysql-v2")
    env.setdefault("LIVE_MODE", "false")
    subprocess.run(
        [
            "java",
            "-Dfile.encoding=UTF-8",
            "-Dsun.stdout.encoding=UTF-8",
            "-Dsun.stderr.encoding=UTF-8",
            "-jar",
            str(jar),
        ],
        check=True,
        cwd=ROOT,
        env=env,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
