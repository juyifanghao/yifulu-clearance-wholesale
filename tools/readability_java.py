#!/usr/bin/env python3
"""Java readability metric collector backed by JDK 17 ``com.sun.source`` AST parsing.

Cross-track contract:
    ``collect(root: pathlib.Path) -> dict[str, dict[str, int]]``

Emitted metrics:
    - ``java_method_lines``: physical AST line span per bodied method/constructor across
      ``market-*/src/main/java``.
    - ``java_control_depth``: maximum real control-flow nesting depth per bodied method/constructor
      across ``market-*/src/main/java``.
    - ``java_business_map``: per-file count of real ``Map<String, Object>`` / ``Map<String, ?>``
      declarations across ``market-domain``, ``market-case``, ``market-api``, and ``market-trigger``.
    - ``java_magic_string``: per-file count of bidirectional uppercase business string literal
      ``equals`` / ``equalsIgnoreCase`` / ``Objects.equals`` comparisons across
      ``market-domain`` and ``market-case``.

Known remaining limitations (syntax-only ``JavacTask.parse()`` without Maven classpath):
    - ``java_business_map`` inspects explicit parameterized type declarations (including ``var`` +
      ``new LinkedHashMap<String, Object>()``); raw ``Map``, ``Map.of(...)`` without explicit type
      declarations, and custom subclasses implementing ``Map<String, Object>`` are not inferred.
    - ``java_magic_string`` inspects direct uppercase string literals (``^[A-Z][A-Z0-9_]{1,}$``) in
      ``equals`` / ``equalsIgnoreCase`` / ``Objects.equals``; ``switch`` case labels,
      ``Set.of(...).contains(...)``, constant-aliased strings, and lowercase/mixed-case literals
      are outside this metric's scope. External-protocol skipping uses AST operand/accessor
      semantics (``tradeState()``, ``currency()``, ``providerStatus``, ``refundFact.status()``,
      ``*_HTTP_NNN``, ``confirmation()``), so an external wire state copied into a generically
      named local variable (e.g. ``outcome``) remains conservatively counted.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
from typing import Final

METRICS: Final[tuple[str, ...]] = (
    "java_method_lines",
    "java_control_depth",
    "java_business_map",
    "java_magic_string",
)

MAP_SCOPE_MODULES: Final[frozenset[str]] = frozenset(
    {
        "market-domain",
        "market-case",
        "market-api",
        "market-trigger",
    }
)

MAGIC_STRING_SCOPE_MODULES: Final[frozenset[str]] = frozenset(
    {
        "market-domain",
        "market-case",
    }
)

SCHEMA_VERSION: Final[int] = 1
DEFAULT_TIMEOUT_SECONDS: Final[int] = 120
AUDIT_SOURCE: Final[pathlib.Path] = (
    pathlib.Path(__file__).resolve().parent / "readability" / "JavaReadabilityAudit.java"
)


class JavaReadabilityError(RuntimeError):
    """Raised when Java readability collection fails; never silently degrades to empty results."""


def _resolve_java_executable(env: dict[str, str] | None = None) -> str:
    environ = env if env is not None else os.environ
    java_home = environ.get("JAVA_HOME")
    if java_home:
        bin_dir = pathlib.Path(java_home) / "bin"
        candidates = ("java.exe", "java") if os.name == "nt" else ("java",)
        for candidate in candidates:
            exe = bin_dir / candidate
            if exe.is_file():
                return str(exe)
    found = shutil.which("java")
    if found:
        return found
    raise JavaReadabilityError("Java 17 executable not found on PATH or in JAVA_HOME.")


def discover_java_sources(root: pathlib.Path) -> list[str]:
    """Discover all ``market-*/src/main/java/**/*.java`` files as sorted POSIX repo-relative paths."""
    resolved_root = pathlib.Path(root).resolve()
    if not resolved_root.exists() or not resolved_root.is_dir():
        raise JavaReadabilityError(f"Target root directory does not exist: {resolved_root}")

    relative_files: list[str] = []
    for entry in sorted(resolved_root.iterdir(), key=lambda p: p.name):
        if not entry.is_dir() or not entry.name.startswith("market-"):
            continue
        java_root = entry / "src" / "main" / "java"
        if not java_root.is_dir():
            continue
        for java_file in java_root.rglob("*.java"):
            if java_file.is_file():
                relative_files.append(java_file.relative_to(resolved_root).as_posix())

    relative_files.sort()
    if not relative_files:
        raise JavaReadabilityError(
            f"No Java production sources found under market-*/src/main/java in {resolved_root}"
        )
    return relative_files


def _validate_payload(
    payload: object,
    discovered_files: list[str],
) -> dict[str, dict[str, int]]:
    if not isinstance(payload, dict):
        raise JavaReadabilityError("Java audit output must be a JSON object.")

    version = payload.get("schemaVersion")
    if type(version) is not int or version != SCHEMA_VERSION:
        raise JavaReadabilityError(
            f"Unsupported Java audit schemaVersion: expected {SCHEMA_VERSION}, got {version!r}"
        )

    raw_metrics = payload.get("metrics")
    if not isinstance(raw_metrics, dict):
        raise JavaReadabilityError("Java audit output missing 'metrics' object.")

    missing = [name for name in METRICS if name not in raw_metrics]
    if missing:
        raise JavaReadabilityError(f"Java audit output missing required metrics: {', '.join(missing)}")
    unexpected = sorted(set(raw_metrics.keys()) - set(METRICS))
    if unexpected:
        raise JavaReadabilityError(f"Java audit output contains unexpected metrics: {', '.join(unexpected)}")

    result: dict[str, dict[str, int]] = {}
    for metric_name in METRICS:
        raw_entries = raw_metrics[metric_name]
        if not isinstance(raw_entries, dict):
            raise JavaReadabilityError(f"Metric '{metric_name}' must map keys to integers.")
        cleaned: dict[str, int] = {}
        for key, value in sorted(raw_entries.items()):
            if not isinstance(key, str) or not key or "\\" in key:
                raise JavaReadabilityError(f"Invalid metric key in '{metric_name}': {key!r}")
            if type(value) is not int or value < 0:
                raise JavaReadabilityError(
                    f"Metric '{metric_name}' key {key!r} must have non-negative int value, got {value!r}"
                )
            cleaned[key] = value
        result[metric_name] = cleaned

    discovered_set = set(discovered_files)
    for key, line_count in result["java_method_lines"].items():
        if "#" not in key:
            raise JavaReadabilityError(f"Method metric key missing '#symbol' qualifier: {key!r}")
        file_part, symbol_part = key.split("#", 1)
        if file_part not in discovered_set or not symbol_part:
            raise JavaReadabilityError(f"Method metric key references unknown source or empty symbol: {key!r}")
        if line_count < 1:
            raise JavaReadabilityError(f"Method metric key {key!r} must have positive line count, got {line_count}")

    expected_map_files = {
        path for path in discovered_files if path.split("/", 1)[0] in MAP_SCOPE_MODULES
    }
    actual_map_files = set(result["java_business_map"].keys())
    if actual_map_files != expected_map_files:
        raise JavaReadabilityError(
            "java_business_map file coverage mismatch: "
            f"expected {len(expected_map_files)} files, got {len(actual_map_files)}"
        )

    expected_magic_files = {
        path for path in discovered_files if path.split("/", 1)[0] in MAGIC_STRING_SCOPE_MODULES
    }
    actual_magic_files = set(result["java_magic_string"].keys())
    if actual_magic_files != expected_magic_files:
        raise JavaReadabilityError(
            "java_magic_string file coverage mismatch: "
            f"expected {len(expected_magic_files)} files, got {len(actual_magic_files)}"
        )

    if set(result["java_method_lines"].keys()) != set(result["java_control_depth"].keys()):
        raise JavaReadabilityError(
            "java_method_lines and java_control_depth method key sets do not match."
        )

    return result


def collect(root: pathlib.Path) -> dict[str, dict[str, int]]:
    """Collect all four Java readability metrics under ``root``.

    Raises ``JavaReadabilityError`` on any discovery, Java runtime, syntax parse,
    or output decoding failure.
    """
    resolved_root = pathlib.Path(root).resolve()
    discovered_files = discover_java_sources(resolved_root)

    if not AUDIT_SOURCE.is_file():
        raise JavaReadabilityError(f"Missing Java AST audit source file: {AUDIT_SOURCE}")

    java_exe = _resolve_java_executable()

    with tempfile.TemporaryDirectory(prefix="readability-java-") as tmp_dir:
        tmp_path = pathlib.Path(tmp_dir)
        files_list = tmp_path / "java-files.txt"
        output_json = tmp_path / "metrics.json"
        files_list.write_text("\n".join(discovered_files) + "\n", encoding="utf-8")

        command = [
            java_exe,
            "-Xms16m",
            "-Xmx320m",
            "-XX:+UseSerialGC",
            "-XX:ActiveProcessorCount=2",
            "-Dfile.encoding=UTF-8",
            str(AUDIT_SOURCE),
            str(resolved_root),
            str(files_list),
            str(output_json),
        ]

        try:
            proc = subprocess.run(
                command,
                cwd=str(resolved_root),
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=DEFAULT_TIMEOUT_SECONDS,
                check=False,
            )
        except OSError as exc:
            raise JavaReadabilityError(f"Failed to invoke Java audit subprocess: {exc}") from exc
        except subprocess.TimeoutExpired as exc:
            raise JavaReadabilityError(
                f"Java audit subprocess timed out after {DEFAULT_TIMEOUT_SECONDS}s."
            ) from exc

        if proc.returncode != 0:
            details = (proc.stderr or proc.stdout or "").strip()
            raise JavaReadabilityError(
                f"Java readability audit failed (exit {proc.returncode}): {details}"
            )

        if not output_json.is_file():
            raise JavaReadabilityError("Java readability audit exited 0 but wrote no JSON output.")

        try:
            raw_text = output_json.read_text(encoding="utf-8")
            payload = json.loads(raw_text)
        except (OSError, json.JSONDecodeError) as exc:
            raise JavaReadabilityError(f"Failed to decode Java audit JSON output: {exc}") from exc

    return _validate_payload(payload, discovered_files)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Collect Java readability metrics as JSON.")
    parser.add_argument(
        "--root",
        type=pathlib.Path,
        default=pathlib.Path(__file__).resolve().parents[1],
        help="Repository root directory (defaults to current repository).",
    )
    args = parser.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    metrics = collect(args.root)
    print(json.dumps(metrics, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
