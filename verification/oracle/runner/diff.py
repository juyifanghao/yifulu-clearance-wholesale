"""JSON 路径级差分比对器。"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class DiffEntry:
    """单条 JSON 路径级差异记录。"""

    path: str
    kind: str  # TYPE_MISMATCH | VALUE_MISMATCH | MISSING_KEY | EXTRA_KEY | LIST_LENGTH_MISMATCH
    expected: Any
    actual: Any

    def format_line(self) -> str:
        return (
            f"  [{self.kind}] {self.path}\n"
            f"    期望(golden): {self.expected!r}\n"
            f"    实际(replay): {self.actual!r}"
        )


def diff_json(expected: Any, actual: Any, path: str = "$") -> list[DiffEntry]:
    """递归比对两个归一化 JSON 结构，返回全部路径级差异。"""
    diffs: list[DiffEntry] = []

    # Python 中 bool 是 int 子类，必须严格区分
    if type(expected) is not type(actual):
        diffs.append(DiffEntry(path=path, kind="TYPE_MISMATCH", expected=expected, actual=actual))
        return diffs

    if isinstance(expected, dict):
        expected_keys = set(expected.keys())
        actual_keys = set(actual.keys())
        for missing_key in sorted(expected_keys - actual_keys):
            diffs.append(
                DiffEntry(
                    path=f"{path}.{missing_key}",
                    kind="MISSING_KEY",
                    expected=expected[missing_key],
                    actual="<MISSING>",
                )
            )
        for extra_key in sorted(actual_keys - expected_keys):
            diffs.append(
                DiffEntry(
                    path=f"{path}.{extra_key}",
                    kind="EXTRA_KEY",
                    expected="<MISSING>",
                    actual=actual[extra_key],
                )
            )
        for common_key in sorted(expected_keys & actual_keys):
            diffs.extend(diff_json(expected[common_key], actual[common_key], f"{path}.{common_key}"))
        return diffs

    if isinstance(expected, list):
        if len(expected) != len(actual):
            diffs.append(
                DiffEntry(
                    path=f"{path}.length",
                    kind="LIST_LENGTH_MISMATCH",
                    expected=len(expected),
                    actual=len(actual),
                )
            )
        for idx in range(min(len(expected), len(actual))):
            diffs.extend(diff_json(expected[idx], actual[idx], f"{path}[{idx}]"))
        return diffs

    if expected != actual:
        diffs.append(DiffEntry(path=path, kind="VALUE_MISMATCH", expected=expected, actual=actual))

    return diffs
