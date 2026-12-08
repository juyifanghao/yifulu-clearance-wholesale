"""黄金场景库与黑盒差分裁判命令行入口。

用法示例：
  python verification/oracle/runner record
  python verification/oracle/runner replay
  python verification/oracle/runner replay --scenario 02-buyer-wechat-sandbox-fulfillment
  python verification/oracle/runner replay --base-url http://127.0.0.1:18083 --admin-login oracle_admin --admin-password "<密码>" --scenario 01-merchant-and-wholesale-listing
  python verification/oracle/runner replay --base-url http://127.0.0.1:18083 --admin-login oracle_admin --admin-password "<密码>" --reset-cmd "<每场景清库/重启命令>"
  python verification/oracle/runner verify-stability
  python verification/oracle/runner list
"""
from __future__ import annotations

import argparse
import hashlib
import sys
import tempfile
from pathlib import Path

import yaml

# 支持 `python verification/oracle/runner ...` 直接运行
_RUNNER_DIR = Path(__file__).resolve().parent
_REPO_ROOT = _RUNNER_DIR.parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from verification.oracle.runner.engine import (  # noqa: E402
    ScenarioResult,
    discover_scenarios,
    load_known_bugs,
    oracle_root,
    run_scenario,
)
from verification.oracle.runner.server import DEFAULT_HOST, DEFAULT_PORT  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


def _print_result(res: ScenarioResult) -> None:
    tag = f"[{res.status}]"
    extra = f" steps={res.steps_executed}" if res.status != "SKIPPED_NEEDS_CLOCK" else ""
    print(f"{tag} {res.scenario_id} - {res.title}{extra}")
    for kb in res.known_bug_steps:
        print(f"  [KNOWN_BUG] {kb}")
    for err in res.errors:
        for line in err.splitlines():
            print(f"  {line}")


def _count_active_scenarios(paths: list[Path]) -> int:
    count = 0
    for path in paths:
        spec = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        if str(spec.get("status") or "ACTIVE") != "SKIPPED_NEEDS_CLOCK":
            count += 1
    return count


def _cmd_list(scenarios_dir: Path) -> int:
    paths = discover_scenarios(scenarios_dir)
    for p in paths:
        spec = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
        status = spec.get("status", "ACTIVE")
        title = spec.get("title", p.stem)
        steps_count = len(spec.get("steps") or [])
        print(f"{p.stem:42s}  {status:20s}  steps={steps_count:2d}  {title}")
    return 0


def _cmd_run(args: argparse.Namespace, mode: str) -> int:
    base_oracle = oracle_root(_REPO_ROOT)
    scenarios_dir = Path(args.scenarios_dir) if args.scenarios_dir else base_oracle / "scenarios"
    golden_dir = Path(args.golden_dir) if args.golden_dir else base_oracle / "golden"
    known_bugs = load_known_bugs(_REPO_ROOT)
    try:
        paths = discover_scenarios(scenarios_dir, args.scenario)
    except ValueError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 2

    if args.base_url:
        if not args.admin_password:
            print(
                "[ERROR] 使用 --base-url 指向外部服务时必须提供 --admin-password",
                file=sys.stderr,
            )
            return 2
        active_count = _count_active_scenarios(paths)
        if active_count > 1 and not args.reset_cmd:
            print(
                f"[ERROR] 外部服务模式（--base-url={args.base_url}）本次包含 {active_count} 条活跃场景，"
                "但未提供 --reset-cmd 每场景清库/重启钩子。各场景要求从干净空库启动（共用账号与目录状态会互相污染）；"
                "请补充 --reset-cmd \"<清库或重启外部服务命令>\"，或针对干净外部实例使用 --scenario <单个场景ID>。",
                file=sys.stderr,
            )
            return 2

    passed = 0
    failed = 0
    skipped = 0

    for path in paths:
        res = run_scenario(
            path,
            mode=mode,
            golden_dir=golden_dir,
            known_bugs=known_bugs,
            port=args.port,
            host=args.host,
            base_url=args.base_url,
            admin_login=args.admin_login,
            admin_password=args.admin_password,
            reset_cmd=args.reset_cmd,
            no_rebuild=args.no_rebuild,
            root=_REPO_ROOT,
        )
        _print_result(res)
        if res.status == "PASS":
            passed += 1
        elif res.status == "SKIPPED_NEEDS_CLOCK":
            skipped += 1
        else:
            failed += 1

    print(
        f"\n汇总（mode={mode}）：通过={passed}，失败={failed}，跳过={skipped}，总计={len(paths)}"
    )
    return 0 if failed == 0 else 1


def _cmd_verify_stability(args: argparse.Namespace) -> int:
    """连续两次从干净数据 record 到两个临时目录，逐字节校验归一化稳定性。"""
    base_oracle = oracle_root(_REPO_ROOT)
    scenarios_dir = Path(args.scenarios_dir) if args.scenarios_dir else base_oracle / "scenarios"
    known_bugs = load_known_bugs(_REPO_ROOT)
    try:
        paths = discover_scenarios(scenarios_dir, args.scenario)
    except ValueError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 2

    with tempfile.TemporaryDirectory(prefix="oracle-stability-") as tmp:
        dir1 = Path(tmp) / "run1"
        dir2 = Path(tmp) / "run2"
        mismatches = 0
        checked = 0
        skipped = 0

        for path in paths:
            r1 = run_scenario(
                path,
                mode="record",
                golden_dir=dir1,
                known_bugs=known_bugs,
                port=args.port,
                host=args.host,
                no_rebuild=args.no_rebuild,
                root=_REPO_ROOT,
            )
            if r1.status == "SKIPPED_NEEDS_CLOCK":
                skipped += 1
                print(f"[SKIPPED_NEEDS_CLOCK] {r1.scenario_id}")
                continue
            r2 = run_scenario(
                path,
                mode="record",
                golden_dir=dir2,
                known_bugs=known_bugs,
                port=args.port,
                host=args.host,
                no_rebuild=args.no_rebuild,
                root=_REPO_ROOT,
            )
            if r1.status != "PASS" or r2.status != "PASS":
                mismatches += 1
                print(f"[FAIL] {path.stem} 录制失败")
                _print_result(r1)
                _print_result(r2)
                continue
            assert r1.golden_path and r2.golden_path
            b1 = r1.golden_path.read_bytes()
            b2 = r2.golden_path.read_bytes()
            h1 = hashlib.sha256(b1).hexdigest()[:16]
            h2 = hashlib.sha256(b2).hexdigest()[:16]
            if b1 != b2:
                mismatches += 1
                print(f"[DRIFT] {r1.scenario_id}: run1={h1} != run2={h2}")
            else:
                checked += 1
                print(f"[STABLE] {r1.scenario_id}: sha256={h1}（连续两次录制逐字节一致）")

    print(f"\n稳定性校验汇总：稳定={checked}，漂移/失败={mismatches}，跳过={skipped}")
    return 0 if mismatches == 0 else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python verification/oracle/runner",
        description="阶段 0 黄金场景库与黑盒 HTTP 差分裁判",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    def add_common(p: argparse.ArgumentParser) -> None:
        p.add_argument("--scenario", action="append", help="仅运行指定场景 ID（可重复传参）")
        p.add_argument("--scenarios-dir", help="自定义场景目录")
        p.add_argument("--golden-dir", help="自定义 golden 输出/比对目录")
        p.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"本地服务专属端口（默认 {DEFAULT_PORT}）")
        p.add_argument("--host", default=DEFAULT_HOST, help=f"本地服务绑定地址（默认 {DEFAULT_HOST}）")
        p.add_argument("--base-url", help="指向已启动的外部服务地址（如 http://127.0.0.1:18083）")
        p.add_argument("--admin-login", default="oracle_admin", help="外部服务管理员账号")
        p.add_argument("--admin-password", help="外部服务管理员密码（配合 --base-url）")
        p.add_argument(
            "--reset-cmd",
            help="外部服务模式下在每条场景执行前调用的清库/重启命令（多场景 --base-url 模式必填）",
        )
        p.add_argument(
            "--no-rebuild",
            action="store_true",
            help="显式跳过 Java 源码新鲜度检测与自动重编译（默认自动检测变更并重编）",
        )

    p_rec = sub.add_parser("record", help="执行场景并录制归一化黄金标准答案")
    add_common(p_rec)

    p_rep = sub.add_parser("replay", help="执行场景并与黄金标准答案逐条差分比对")
    add_common(p_rep)

    p_stab = sub.add_parser("verify-stability", help="连续两次从干净数据录制并逐字节校验一致性")
    p_stab.add_argument("--scenario", action="append", help="仅校验指定场景 ID")
    p_stab.add_argument("--scenarios-dir", help="自定义场景目录")
    p_stab.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"本地服务专属端口（默认 {DEFAULT_PORT}）")
    p_stab.add_argument("--host", default=DEFAULT_HOST, help=f"本地服务绑定地址（默认 {DEFAULT_HOST}）")
    p_stab.add_argument(
        "--no-rebuild",
        action="store_true",
        help="显式跳过 Java 源码新鲜度检测与自动重编译",
    )

    p_list = sub.add_parser("list", help="列出全部声明式场景")
    p_list.add_argument("--scenarios-dir", help="自定义场景目录")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "list":
        scenarios_dir = (
            Path(args.scenarios_dir)
            if args.scenarios_dir
            else oracle_root(_REPO_ROOT) / "scenarios"
        )
        return _cmd_list(scenarios_dir)
    if args.command in {"record", "replay"}:
        return _cmd_run(args, mode=args.command)
    if args.command == "verify-stability":
        return _cmd_verify_stability(args)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
