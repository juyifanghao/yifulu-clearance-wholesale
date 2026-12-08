#!/usr/bin/env python3
"""构建 React 管理端并同步到后端静态资源目录。"""
from pathlib import Path
import argparse
import os
import shutil
import subprocess
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "clients" / "admin-web"
DEST = ROOT / "market-app" / "src" / "main" / "resources" / "static" / "console"


def run(command: list[str], env: dict[str, str] | None = None) -> None:
    print("+", " ".join(command))
    subprocess.run(command, cwd=WEB, env=env, check=True)


def _is_link_or_junction(path: Path) -> bool:
    if path.is_symlink():
        return True
    if sys.platform == "win32":
        try:
            st = os.lstat(path)
            return bool(getattr(st, "st_reparse_tag", 0))
        except OSError:
            return False
    return False


def _unlink_shared_node_modules(node_modules: Path) -> None:
    if not _is_link_or_junction(node_modules):
        return
    if sys.platform == "win32" and not node_modules.is_symlink():
        os.rmdir(node_modules)
    else:
        node_modules.unlink()


def _node_modules_fresh() -> bool:
    node_modules = WEB / "node_modules"
    if not node_modules.is_dir():
        return False
    bin_suffix = ".cmd" if sys.platform == "win32" else ""
    for tool in ("oxlint", "tsc", "vite"):
        if not (node_modules / ".bin" / f"{tool}{bin_suffix}").is_file():
            return False
    pkg_lock = WEB / "package-lock.json"
    installed_lock = node_modules / ".package-lock.json"
    if pkg_lock.is_file() and installed_lock.is_file():
        if pkg_lock.stat().st_mtime > installed_lock.stat().st_mtime:
            if not _is_link_or_junction(node_modules):
                return False
            # For a shared worktree junction/symlink, verify actual dependency lockfile parity
            # instead of checkout mtime so we never clobber primary's node_modules.
            try:
                import json

                pkg_data = json.loads(pkg_lock.read_text(encoding="utf-8"))
                inst_data = json.loads(installed_lock.read_text(encoding="utf-8"))
                if pkg_data.get("packages", {}).get("") != inst_data.get("packages", {}).get(""):
                    return False
            except Exception:
                return False
    return True


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-install", action="store_true", help="当 node_modules 已齐全且未过期时复用")
    args = parser.parse_args()

    npm = shutil.which("npm")
    if not npm:
        raise SystemExit("npm not found")
    if not args.skip_install or not _node_modules_fresh():
        # Never run `npm ci` directly into a symlink/junction pointing at primary's node_modules.
        _unlink_shared_node_modules(WEB / "node_modules")
        run([npm, "ci"])

    run([npm, "run", "lint"])
    run([npm, "run", "test:finance"])

    env = os.environ.copy()
    env["VITE_LIVE_MODE"] = "true"
    run([npm, "run", "build"], env=env)

    built = WEB / "dist"
    if not (built / "index.html").is_file():
        raise SystemExit(f"missing frontend build output: {built}")
    if DEST.exists():
        shutil.rmtree(DEST)
    shutil.copytree(built, DEST)
    print(f"console -> {DEST.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
