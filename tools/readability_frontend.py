#!/usr/bin/env python3
"""Frontend and mini-program readability metrics collector.

Cross-track contract:
    collect(root: pathlib.Path) -> dict[str, dict[str, int]]

Metrics returned:
    - frontend_file_lines: handwritten frontend/mini-program source file line counts
      (excluding generated/, node_modules/, dist/, and build outputs; includes app.wxss)
    - frontend_component_use_state: per-React-component useState call counts
      (keys formatted as `<repo-rel-posix-path>#<ComponentName>`)
    - mini_app_wxss_lines: dedicated line count for `clients/mini-program/app.wxss`

The AST parser runtime (`clients/admin-web/scripts/collect-readability.mjs` and its
locked `clients/admin-web/node_modules/typescript`) is resolved relative to this tool's
repository location rather than `root`, allowing `collect(root)` to scan external
fixtures while failing explicitly whenever runtime dependencies or inputs are invalid.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import shutil
import subprocess
import sys
from typing import Mapping, Sequence

RUNTIME_REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
DEFAULT_COLLECTOR_SCRIPT = (
    RUNTIME_REPO_ROOT / "clients" / "admin-web" / "scripts" / "collect-readability.mjs"
)
EXPECTED_METRICS: tuple[str, ...] = (
    "frontend_file_lines",
    "frontend_component_use_state",
    "mini_app_wxss_lines",
)


class ReadabilityCollectionError(RuntimeError):
    """Raised when frontend/mini-program readability metric collection fails."""


def _resolve_node_executable(explicit: str | None = None) -> str:
    candidate = explicit or os.environ.get("FE_READABILITY_NODE")
    if candidate:
        resolved = shutil.which(candidate)
        if resolved:
            return resolved
        candidate_path = pathlib.Path(candidate)
        if candidate_path.is_file():
            return str(candidate_path)
        raise ReadabilityCollectionError(
            f"Configured Node.js executable not found: {candidate}"
        )

    resolved = shutil.which("node")
    if not resolved:
        raise ReadabilityCollectionError(
            "Node.js runtime ('node') not found on PATH; cannot run frontend AST collector."
        )
    return resolved


def _resolve_collector_script(explicit: pathlib.Path | None = None) -> pathlib.Path:
    if explicit is not None:
        script = pathlib.Path(explicit)
    elif os.environ.get("FE_READABILITY_COLLECTOR"):
        script = pathlib.Path(os.environ["FE_READABILITY_COLLECTOR"])
    else:
        script = DEFAULT_COLLECTOR_SCRIPT

    if not script.is_file():
        raise ReadabilityCollectionError(
            f"Frontend readability collector script not found: {script}"
        )
    return script.resolve()


def _validate_payload(payload: object) -> dict[str, dict[str, int]]:
    if not isinstance(payload, dict):
        raise ReadabilityCollectionError(
            f"Collector returned non-object JSON payload: {type(payload).__name__}"
        )

    actual_keys = set(payload.keys())
    expected_keys = set(EXPECTED_METRICS)
    if actual_keys != expected_keys:
        missing = sorted(expected_keys - actual_keys)
        extra = sorted(actual_keys - expected_keys)
        raise ReadabilityCollectionError(
            f"Collector metric keys mismatch (missing={missing}, extra={extra})"
        )

    normalized: dict[str, dict[str, int]] = {}
    for metric in EXPECTED_METRICS:
        raw_map = payload[metric]
        if not isinstance(raw_map, dict):
            raise ReadabilityCollectionError(
                f"Metric '{metric}' must map to a JSON object, got {type(raw_map).__name__}"
            )
        metric_values: dict[str, int] = {}
        for key in sorted(raw_map.keys()):
            value = raw_map[key]
            if not isinstance(key, str) or not key:
                raise ReadabilityCollectionError(
                    f"Metric '{metric}' contains invalid key: {key!r}"
                )
            if "\\" in key:
                raise ReadabilityCollectionError(
                    f"Metric '{metric}' contains non-POSIX path key: {key!r}"
                )
            if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                raise ReadabilityCollectionError(
                    f"Metric '{metric}' entry {key!r} must be a non-negative int, got {value!r}"
                )
            metric_values[key] = value
        normalized[metric] = metric_values

    return normalized


def collect(
    root: pathlib.Path,
    *,
    collector_script: pathlib.Path | None = None,
    node_executable: str | None = None,
    env_overrides: Mapping[str, str] | None = None,
) -> dict[str, dict[str, int]]:
    """Collect frontend and mini-program readability metrics for ``root``."""
    target_root = pathlib.Path(root)
    if not target_root.exists():
        raise ReadabilityCollectionError(f"Target root does not exist: {target_root}")
    if not target_root.is_dir():
        raise ReadabilityCollectionError(f"Target root is not a directory: {target_root}")

    script_path = _resolve_collector_script(collector_script)
    node_bin = _resolve_node_executable(node_executable)

    env = os.environ.copy()
    if env_overrides:
        env.update(env_overrides)

    try:
        proc = subprocess.run(
            [node_bin, str(script_path), "--root", str(target_root.resolve())],
            cwd=str(script_path.parent),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            check=False,
        )
    except OSError as exc:
        raise ReadabilityCollectionError(
            f"Failed to launch Node.js collector ({node_bin} {script_path}): {exc}"
        ) from exc

    if proc.returncode != 0:
        detail = proc.stderr.strip() or proc.stdout.strip() or f"exit code {proc.returncode}"
        raise ReadabilityCollectionError(
            f"Frontend readability collector failed (exit={proc.returncode}): {detail}"
        )

    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise ReadabilityCollectionError(
            f"Frontend readability collector emitted invalid JSON: {exc}"
        ) from exc

    return _validate_payload(payload)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Collect frontend and mini-program readability metrics."
    )
    parser.add_argument(
        "--root",
        default=str(RUNTIME_REPO_ROOT),
        help="Repository or fixture root directory (defaults to current repository root).",
    )
    args = parser.parse_args(argv)
    try:
        result = collect(pathlib.Path(args.root))
    except ReadabilityCollectionError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
