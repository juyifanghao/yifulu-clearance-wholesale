#!/usr/bin/env python3
"""反例自动缩减器（Delta-Debugging ddmin + 单步剪枝）。

当随机序列在某一步触发守恒不变量违例时，自动：
1. 截断违例步骤之后的无关尾部；
2. 采用二进制分块剔除（ddmin）快速剪去无关前缀与中间块；
3. 从后向前逐条尝试删除单步，收敛到极小可复现动作序列；
4. 输出最小复现包 JSON（支持 --reproduce 一键回放验证）。
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from .http_client import ActionStep
from .oracle import Violation


@dataclass
class ShrinkResult:
    """反例缩减结果摘要。"""

    original_length: int
    shrunk_length: int
    attempts: int
    minimal_steps: list[ActionStep]
    violation: Violation

    def to_repro_payload(self, seed: int, extra_meta: Optional[dict] = None) -> dict:
        return {
            "formatVersion": 1,
            "seed": seed,
            "originalStepCount": self.original_length,
            "minimalStepCount": self.shrunk_length,
            "shrinkAttempts": self.attempts,
            "violation": self.violation.to_dict(),
            "meta": dict(extra_meta or {}),
            "steps": [s.to_dict() for s in self.minimal_steps],
        }


def shrink_counterexample(
    steps: list[ActionStep],
    initial_violation: Violation,
    replay_fn: Callable[[list[ActionStep]], Optional[Violation]],
    match_same_invariant: bool = True,
    max_attempts: int = 80,
) -> ShrinkResult:
    """对触发违例的动作序列执行 ddmin 分块二分缩减 + 单步剪枝。

    replay_fn: 接受候选步骤列表并在干净环境中回放，若仍复现违例则返回 Violation，否则返回 None。
    """
    # 1. 先截断首次违例之后的尾部步骤
    cutoff = min(len(steps), max(1, initial_violation.step_index + 1))
    current = list(steps[:cutoff])
    best_violation = initial_violation
    attempts = 0
    target_inv = initial_violation.invariant_id

    seen_candidates: set[tuple[int, ...]] = {tuple(id(s) for s in current)}

    def still_fails(candidate: list[ActionStep]) -> Optional[Violation]:
        nonlocal attempts
        if not candidate or attempts >= max_attempts:
            return None
        sig = tuple(id(s) for s in candidate)
        if sig in seen_candidates:
            return None
        seen_candidates.add(sig)
        attempts += 1
        found = replay_fn(candidate)
        if found is None:
            return None
        if match_same_invariant and found.invariant_id != target_inv:
            return None
        return found

    # 2. Delta-Debugging (ddmin) 分块二分缩减（仅在块大小 >= 2 时运行，避免与单步剪枝重复）
    n = 2
    while len(current) >= 4 and attempts < max_attempts:
        chunk_size = (len(current) + n - 1) // n
        if chunk_size <= 1:
            break
        reduced = False

        # 仅在粗粒度分块（n <= 4）时尝试直接保留单块，快速跳过大段无关前缀
        if n <= 4:
            for start in range(0, len(current), chunk_size):
                subset = current[start : start + chunk_size]
                if len(subset) >= len(current):
                    continue
                found = still_fails(subset)
                if found is not None:
                    current = subset
                    best_violation = found
                    n = 2
                    reduced = True
                    break
            if reduced:
                continue

        # 尝试删除单个块（保留补集）
        for start in range(0, len(current), chunk_size):
            complement = current[:start] + current[start + chunk_size :]
            if not complement or len(complement) >= len(current):
                continue
            found = still_fails(complement)
            if found is not None:
                current = complement
                best_violation = found
                n = max(n - 1, 2)
                reduced = True
                break

        if not reduced:
            if chunk_size <= 2:
                break
            next_n = min(len(current), n * 2)
            if next_n <= n:
                break
            n = next_n

    # 3. 单步向后精细剪枝，剔除残留无关动作
    idx = len(current) - 1
    while idx >= 0 and len(current) > 1 and attempts < max_attempts:
        candidate = current[:idx] + current[idx + 1 :]
        found = still_fails(candidate)
        if found is not None:
            current = candidate
            best_violation = found
            idx = min(idx - 1, len(current) - 1)
        else:
            idx -= 1

    # 重新编号，便于阅读和 --reproduce 回放
    renumbered = [
        ActionStep(
            index=i,
            kind=s.kind,
            category=s.category,
            actor=s.actor,
            method=s.method,
            path=s.path,
            payload=s.payload,
            idempotency_key=s.idempotency_key,
            headers=dict(s.headers),
            target_kind=s.target_kind,
            target_id=s.target_id,
            meta=dict(s.meta),
        )
        for i, s in enumerate(current)
    ]

    return ShrinkResult(
        original_length=len(steps),
        shrunk_length=len(renumbered),
        attempts=attempts,
        minimal_steps=renumbered,
        violation=best_violation,
    )


def save_repro_file(path: Path, payload: dict) -> Path:
    """将最小复现包落盘为 UTF-8 JSON。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def load_repro_file(path: Path) -> tuple[int, list[ActionStep], dict]:
    """从复现 JSON 文件读取种子、动作序列与元信息。"""
    raw = json.loads(path.read_text(encoding="utf-8"))
    seed = int(raw["seed"])
    steps = [ActionStep.from_dict(s) for s in raw.get("steps", [])]
    return seed, steps, raw
