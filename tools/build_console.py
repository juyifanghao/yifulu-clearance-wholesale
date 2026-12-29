#!/usr/bin/env python3
"""构建 React 管理端并同步到后端静态资源目录。"""
from pathlib import Path
import argparse
import json
import os
import platform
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


def _host_os_cpu() -> tuple[str, str]:
    os_name = "linux" if sys.platform.startswith("linux") else sys.platform
    machine = platform.machine().lower()
    if machine in {"x86_64", "amd64", "x64"}:
        cpu = "x64"
    elif machine in {"aarch64", "arm64"}:
        cpu = "arm64"
    elif machine in {"i386", "i686", "x86"}:
        cpu = "ia32"
    elif machine in {"armv7l", "arm"}:
        cpu = "arm"
    else:
        cpu = machine
    return os_name, cpu


def _matches_host_filter(values: object, current: str) -> bool:
    if not isinstance(values, list) or not values:
        return True
    if any(not isinstance(v, str) or v.startswith("!") for v in values):
        return False
    return current in values


def _lockfiles_equivalent(
    pkg_data: object,
    inst_data: object,
    *,
    host_os: str | None = None,
    host_cpu: str | None = None,
) -> bool:
    if not isinstance(pkg_data, dict) or not isinstance(inst_data, dict):
        return False
    if "lockfileVersion" in pkg_data and "lockfileVersion" in inst_data and pkg_data.get("lockfileVersion") != inst_data.get("lockfileVersion"):
        return False
    pkg_pkgs, inst_pkgs = pkg_data.get("packages"), inst_data.get("packages")
    if not isinstance(pkg_pkgs, dict) or not isinstance(inst_pkgs, dict) or not pkg_pkgs or not inst_pkgs:
        return False
    if "" in inst_pkgs and pkg_pkgs.get("") != inst_pkgs.get(""):
        return False
    cur_os, cur_cpu = _host_os_cpu()
    cur_os = cur_os if host_os is None else host_os
    cur_cpu = cur_cpu if host_cpu is None else host_cpu
    for key, pe in pkg_pkgs.items():
        if key == "":
            continue
        if not isinstance(pe, dict):
            return False
        ie = inst_pkgs.get(key)
        if ie is None:
            if pe.get("optional"):
                has_os = isinstance(pe.get("os"), list) and bool(pe.get("os"))
                has_cpu = isinstance(pe.get("cpu"), list) and bool(pe.get("cpu"))
                if (has_os or has_cpu) and _matches_host_filter(pe.get("os"), cur_os) and _matches_host_filter(pe.get("cpu"), cur_cpu):
                    return False
                continue
            return False
        if not isinstance(ie, dict) or pe.get("version") != ie.get("version") or pe.get("integrity") != ie.get("integrity"):
            return False
        if pe.get("version") is None and pe.get("integrity") is None and pe.get("resolved") != ie.get("resolved"):
            return False
    return not any(k != "" and k not in pkg_pkgs for k in inst_pkgs)


def _node_modules_fresh(web_dir: Path | None = None) -> bool:
    web = WEB if web_dir is None else web_dir
    node_modules = web / "node_modules"
    if not node_modules.is_dir():
        return False
    bin_suffix = ".cmd" if sys.platform == "win32" else ""
    for tool in ("oxlint", "tsc", "vite"):
        if not (node_modules / ".bin" / f"{tool}{bin_suffix}").is_file():
            return False
    pkg_lock = web / "package-lock.json"
    installed_lock = node_modules / ".package-lock.json"
    if pkg_lock.is_file():
        if not installed_lock.is_file():
            return False
        # Always compare lockfile content (no mtime shortcut) so stale junctions or
        # out-of-order checkouts never pass as fresh.
        try:
            pkg_data = json.loads(pkg_lock.read_text(encoding="utf-8"))
            inst_data = json.loads(installed_lock.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return False
        if not _lockfiles_equivalent(pkg_data, inst_data):
            return False
    return True


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-install", action="store_true", help="当 node_modules 已齐全且未过期时复用")
    parser.add_argument("--install-only", action="store_true", help="仅确保 node_modules 安装且未过期（保护共享 junction/symlink）")
    args = parser.parse_args(argv)

    npm = shutil.which("npm")
    if not npm:
        raise SystemExit("npm not found")
    if args.install_only:
        if not _node_modules_fresh():
            # Never run `npm ci` directly into a symlink/junction pointing at primary's node_modules.
            _unlink_shared_node_modules(WEB / "node_modules")
            run([npm, "ci"])
        return
    if not args.skip_install or not _node_modules_fresh():
        # Never run `npm ci` directly into a symlink/junction pointing at primary's node_modules.
        _unlink_shared_node_modules(WEB / "node_modules")
        run([npm, "ci"])

    run([npm, "run", "lint"])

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
