#!/usr/bin/env python3
"""多角色有状态随机命令序列测试器（stateful-fuzzer）CLI 入口。

支持参数：
  --seeds N           连续运行的随机种子数（默认 1）
  --steps M           每个种子执行的状态迁移步数（默认 60）
  --seed S            起始随机种子（默认 1001；运行 --seeds N 时依次使用 S, S+1, ..., S+N-1）
  --port P            本地隔离宿主监听端口（默认 18087）
  --base-url URL      指向外部已启动的新旧后端（不启动本地 LocalServer）
  --reproduce FILE    一键回放最小复现包 JSON
  --check-every K     每 K 步执行一次全量 HTTP 守恒快照检查（默认 1，结束必查）
  --output FILE       输出 JSON 汇总报告路径
  --known-bugs FILE   已知缺陷精确豁免清单路径（默认 verification/fuzzer/known-bugs.json）
  --repro-dir DIR     违例最小复现包输出目录（默认 runtime-data/phase0-stateful-fuzzer/repros）
  --keep-data         保留临时数据目录便于排障
  --verbose           打印详细过程
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
from pathlib import Path
from typing import Any, Optional

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    __package__ = "verification.fuzzer"

from .generator import StatefulFuzzSession, replay_recorded_steps
from .http_client import ActionStep, HttpClient
from .oracle import ConservationOracle, Violation, load_known_bugs
from .scenario_setup import bootstrap_world
from .server_manager import DEFAULT_DATA_ROOT, DEFAULT_PORT, ManagedLocalServer, ensure_compiled
from .shrinker import load_repro_file, save_repro_file, shrink_counterexample

DEFAULT_KNOWN_BUGS = Path(__file__).resolve().parent / "known-bugs.json"


def _configure_stdio() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")


def _run_one_seed_managed(
    seed: int,
    steps: int,
    port: int,
    check_every: int,
    oracle: ConservationOracle,
    keep_data: bool,
    repro_dir: Path,
    verbose: bool,
) -> dict[str, Any]:
    started = time.monotonic()
    with ManagedLocalServer(port=port, run_tag=f"seed-{seed}", keep_data=keep_data) as srv:
        client = HttpClient(srv.base_url)
        world = bootstrap_world(client, seed=seed, admin_login=srv.admin_login, admin_password=srv.admin_password)
        session = StatefulFuzzSession(client, world, oracle, seed=seed, check_every=check_every)
        violation = session.run_steps(steps)

        shrunk_info: Optional[dict[str, Any]] = None
        if violation is not None:
            if verbose:
                print(
                    f"[FAIL] seed={seed} step={violation.step_index} {violation.invariant_id}: {violation.message}",
                    flush=True,
                )
            # 在干净的隔离宿主上执行反例自动缩减（Shrinking）
            srv.stop()

            def replay_clean(candidate: list[ActionStep]) -> Optional[Violation]:
                with ManagedLocalServer(port=port, run_tag=f"shrink-{seed}", keep_data=False) as s_srv:
                    s_client = HttpClient(s_srv.base_url)
                    s_world = bootstrap_world(
                        s_client, seed=seed, admin_login=s_srv.admin_login, admin_password=s_srv.admin_password
                    )
                    return replay_recorded_steps(s_client, s_world, oracle, seed=seed, steps=candidate, check_every=1)

            shrink_res = shrink_counterexample(session.steps, violation, replay_clean, max_attempts=35)
            repro_path = save_repro_file(
                repro_dir / f"repro-seed-{seed}-{violation.invariant_id}.json",
                shrink_res.to_repro_payload(seed, extra_meta={"port": port}),
            )
            shrunk_info = {
                "originalSteps": shrink_res.original_length,
                "minimalSteps": shrink_res.shrunk_length,
                "attempts": shrink_res.attempts,
                "reproFile": str(repro_path),
            }

        total_exec = session.positive_count + session.adversarial_count
        return {
            "seed": seed,
            "passed": violation is None,
            "stepsExecuted": total_exec,
            "positiveSteps": session.positive_count,
            "adversarialSteps": session.adversarial_count,
            "adversarialRatio": round(session.adversarial_count / total_exec, 4) if total_exec else 0.0,
            "oracleChecks": session.oracle_checks,
            "actionHistogram": dict(sorted(session.step_stats.items())),
            "statusHistogram": {str(k): v for k, v in sorted(session.status_stats.items())},
            "exemptedViolations": [v.to_dict() for v in session.exempted_violations],
            "violation": violation.to_dict() if violation else None,
            "shrinking": shrunk_info,
            "seconds": round(time.monotonic() - started, 2),
        }


def _run_one_seed_external(
    base_url: str,
    admin_login: str,
    admin_password: str,
    seed: int,
    steps: int,
    check_every: int,
    oracle: ConservationOracle,
    repro_dir: Path,
    run_uid: str,
) -> dict[str, Any]:
    started = time.monotonic()
    client = HttpClient(base_url)
    ns = f"{run_uid}s{seed}"
    world = bootstrap_world(client, seed=seed, admin_login=admin_login, admin_password=admin_password, namespace=ns)
    session = StatefulFuzzSession(client, world, oracle, seed=seed, check_every=check_every)
    violation = session.run_steps(steps)

    shrunk_info: Optional[dict[str, Any]] = None
    if violation is not None:
        shrink_idx = 0

        def replay_ext(candidate: list[ActionStep]) -> Optional[Violation]:
            nonlocal shrink_idx
            shrink_idx += 1
            s_ns = f"{run_uid}sh{seed}x{shrink_idx}"
            s_world = bootstrap_world(
                client, seed=seed, admin_login=admin_login, admin_password=admin_password, namespace=s_ns
            )
            return replay_recorded_steps(client, s_world, oracle, seed=seed, steps=candidate, check_every=1)

        shrink_res = shrink_counterexample(session.steps, violation, replay_ext, max_attempts=20)
        repro_path = save_repro_file(
            repro_dir / f"repro-ext-seed-{seed}-{violation.invariant_id}.json",
            shrink_res.to_repro_payload(seed, extra_meta={"baseUrl": base_url}),
        )
        shrunk_info = {
            "originalSteps": shrink_res.original_length,
            "minimalSteps": shrink_res.shrunk_length,
            "attempts": shrink_res.attempts,
            "reproFile": str(repro_path),
        }

    total_exec = session.positive_count + session.adversarial_count
    return {
        "seed": seed,
        "passed": violation is None,
        "stepsExecuted": total_exec,
        "positiveSteps": session.positive_count,
        "adversarialSteps": session.adversarial_count,
        "adversarialRatio": round(session.adversarial_count / total_exec, 4) if total_exec else 0.0,
        "oracleChecks": session.oracle_checks,
        "actionHistogram": dict(sorted(session.step_stats.items())),
        "statusHistogram": {str(k): v for k, v in sorted(session.status_stats.items())},
        "exemptedViolations": [v.to_dict() for v in session.exempted_violations],
        "violation": violation.to_dict() if violation else None,
        "shrinking": shrunk_info,
        "seconds": round(time.monotonic() - started, 2),
    }


def _run_reproduce(args: argparse.Namespace, oracle: ConservationOracle) -> int:
    repro_path = Path(args.reproduce)
    seed, steps, raw = load_repro_file(repro_path)
    print(f"正在回放复现包：{repro_path}（seed={seed}, steps={len(steps)}）", flush=True)
    if args.base_url:
        client = HttpClient(args.base_url)
        ns = f"rep{int(time.time()) % 100000}"
        world = bootstrap_world(client, seed=seed, admin_login=args.admin_login, admin_password=args.admin_password, namespace=ns)
        violation = replay_recorded_steps(client, world, oracle, seed=seed, steps=steps, check_every=1)
    else:
        compile_info = ensure_compiled()
        if args.verbose:
            print(f"编译检测：{compile_info}", flush=True)
        with ManagedLocalServer(port=args.port, run_tag=f"repro-{seed}", keep_data=args.keep_data) as srv:
            client = HttpClient(srv.base_url)
            world = bootstrap_world(client, seed=seed, admin_login=srv.admin_login, admin_password=srv.admin_password)
            violation = replay_recorded_steps(client, world, oracle, seed=seed, steps=steps, check_every=1)

    if violation is not None:
        print(f"复现成功（触发违例）：[{violation.invariant_id}] step={violation.step_index} - {violation.message}")
        return 1
    print("回放完成：未复现违例（该缺陷可能已修复或依赖未满足）")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="易富路 B2B 多角色有状态随机命令序列测试器与全局守恒裁判（Phase-0）"
    )
    parser.add_argument("--seeds", type=int, default=1, help="连续测试的随机种子数量（默认 1）")
    parser.add_argument("--steps", type=int, default=60, help="每个种子执行的状态迁移步数（默认 60）")
    parser.add_argument("--seed", type=int, default=1001, help="起始随机种子（默认 1001）")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"本地隔离宿主端口（默认 {DEFAULT_PORT}）")
    parser.add_argument("--base-url", type=str, default="", help="外部后端根地址（若设置则不启动本地 LocalServer）")
    parser.add_argument("--admin-login", type=str, default="market_admin", help="外部后端管理员账号（仅 --base-url 时使用）")
    parser.add_argument("--admin-password", type=str, default="", help="外部后端管理员密码（仅 --base-url 时使用）")
    parser.add_argument("--reproduce", type=str, default="", help="回放最小复现包 JSON 文件路径")
    parser.add_argument("--check-every", type=int, default=1, help="每 N 步执行一次全局守恒快照校验（默认 1）")
    parser.add_argument("--known-bugs", type=str, default=str(DEFAULT_KNOWN_BUGS), help="已知缺陷精确豁免清单 JSON")
    parser.add_argument("--output", type=str, default="", help="输出 JSON 汇总报告路径")
    parser.add_argument(
        "--repro-dir",
        type=str,
        default=str(DEFAULT_DATA_ROOT / "repros"),
        help="最小复现包输出目录",
    )
    parser.add_argument("--keep-data", action="store_true", help="保留临时数据目录供排障")
    parser.add_argument("--verbose", action="store_true", help="打印每个种子的详细进度")
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    _configure_stdio()
    parser = build_parser()
    args = parser.parse_args(argv)
    known_bugs = load_known_bugs(Path(args.known_bugs) if args.known_bugs else None)
    oracle = ConservationOracle(known_bugs=known_bugs)

    if args.reproduce:
        return _run_reproduce(args, oracle)

    started_at = dt.datetime.now(dt.timezone.utc).isoformat()
    t0 = time.monotonic()
    compile_info: dict[str, Any] = {"recompiled": False, "skippedExternal": True}
    if not args.base_url:
        compile_info = ensure_compiled()
        if args.verbose:
            print(f"[编译检测] {compile_info}", flush=True)

    repro_dir = Path(args.repro_dir)
    run_uid = f"r{int(time.time()) % 10000}"
    seed_results: list[dict[str, Any]] = []
    for offset in range(args.seeds):
        current_seed = args.seed + offset
        if args.base_url:
            res = _run_one_seed_external(
                base_url=args.base_url,
                admin_login=args.admin_login,
                admin_password=args.admin_password,
                seed=current_seed,
                steps=args.steps,
                check_every=args.check_every,
                oracle=oracle,
                repro_dir=repro_dir,
                run_uid=run_uid,
            )
        else:
            res = _run_one_seed_managed(
                seed=current_seed,
                steps=args.steps,
                port=args.port,
                check_every=args.check_every,
                oracle=oracle,
                keep_data=args.keep_data,
                repro_dir=repro_dir,
                verbose=args.verbose,
            )
        seed_results.append(res)
        status_tag = "PASS" if res["passed"] else "FAIL"
        print(
            f"[{status_tag}] seed={current_seed} steps={res['stepsExecuted']} "
            f"adv={res['adversarialSteps']} ({res['adversarialRatio']*100:.1f}%) "
            f"oracleChecks={res['oracleChecks']} time={res['seconds']}s",
            flush=True,
        )

    total_steps = sum(r["stepsExecuted"] for r in seed_results)
    total_pos = sum(r["positiveSteps"] for r in seed_results)
    total_adv = sum(r["adversarialSteps"] for r in seed_results)
    total_checks = sum(r["oracleChecks"] for r in seed_results)
    passed_seeds = sum(1 for r in seed_results if r["passed"])
    failed_seeds = len(seed_results) - passed_seeds
    exempted_total = sum(len(r["exemptedViolations"]) for r in seed_results)

    merged_actions: dict[str, int] = {}
    merged_statuses: dict[str, int] = {}
    for r in seed_results:
        for k, v in r["actionHistogram"].items():
            merged_actions[k] = merged_actions.get(k, 0) + v
        for k, v in r["statusHistogram"].items():
            merged_statuses[k] = merged_statuses.get(k, 0) + v

    summary: dict[str, Any] = {
        "tool": "phase0-stateful-fuzzer",
        "mode": "external" if args.base_url else "managed-local-server",
        "target": args.base_url or f"http://127.0.0.1:{args.port}",
        "compileInfo": compile_info,
        "startedAt": started_at,
        "finishedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "elapsedSeconds": round(time.monotonic() - t0, 2),
        "config": {
            "startSeed": args.seed,
            "seeds": args.seeds,
            "stepsPerSeed": args.steps,
            "checkEvery": args.check_every,
            "knownBugsCount": len(known_bugs),
        },
        "totals": {
            "seedsRun": len(seed_results),
            "seedsPassed": passed_seeds,
            "seedsFailed": failed_seeds,
            "totalSteps": total_steps,
            "positiveSteps": total_pos,
            "adversarialSteps": total_adv,
            "adversarialRatio": round(total_adv / total_steps, 4) if total_steps else 0.0,
            "totalOracleChecks": total_checks,
            "exemptedViolations": exempted_total,
        },
        "actionHistogram": dict(sorted(merged_actions.items())),
        "statusHistogram": dict(sorted(merged_statuses.items())),
        "seeds": seed_results,
    }

    if args.output:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"JSON 汇总报告已写入：{out_path}", flush=True)

    print(
        f"=== 汇总 === seeds={passed_seeds}/{len(seed_results)} 通过 | "
        f"总步数={total_steps} | 对抗占比={summary['totals']['adversarialRatio']*100:.1f}% | "
        f"全局校验={total_checks}次 | 已豁免已知缺陷={exempted_total} | 耗时={summary['elapsedSeconds']}s",
        flush=True,
    )
    return 0 if failed_seeds == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
