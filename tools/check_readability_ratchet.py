#!/usr/bin/env python3
"""Unified readability ratchet engine and CLI for Java and frontend metrics.

Centralizes canonical thresholds, baseline JSON persistence, monotonic shrinking,
CI trusted-baseline anti-expansion checks, and Wave 4 strict zero-debt checks.

Cross-collector contract (lazily loaded unless injected):
    tools/readability_frontend.py -> collect(root: pathlib.Path) -> dict[str, dict[str, int]]
    tools/readability_java.py     -> collect(root: pathlib.Path) -> dict[str, dict[str, int]]
"""
from __future__ import annotations

import argparse
import dataclasses
import importlib
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import uuid
from typing import Callable, Mapping, Sequence

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

SCHEMA_VERSION = 1
SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
DEFAULT_ROOT = SCRIPT_DIR.parent
DEFAULT_BASELINE_REL = pathlib.Path("tools/readability-ratchet.json")

CollectorFn = Callable[[pathlib.Path], dict[str, dict[str, int]]]


@dataclasses.dataclass(frozen=True)
class MetricSpec:
    name: str
    group: str
    collector: str
    threshold: int
    unit: str
    description: str


# Seven canonical counts organized into six readability groups:
# 1. frontend_file_lines          -> frontend_file_lines (<= 450)
# 2. frontend_component_use_state -> frontend_component_use_state (<= 8)
# 3. mini_app_wxss_lines          -> mini_app_wxss_lines (<= 400)
# 4. java_method_complexity       -> java_method_lines (<= 65), java_control_depth (<= 4)
# 5. java_business_map            -> java_business_map (<= 0)
# 6. java_magic_string            -> java_magic_string (<= 0)
METRIC_SPECS: tuple[MetricSpec, ...] = (
    MetricSpec("frontend_file_lines", "frontend_file_lines", "frontend", 450, "lines", "Frontend TS/TSX/JS file lines"),
    MetricSpec("frontend_component_use_state", "frontend_component_use_state", "frontend", 8, "hooks", "React component useState hooks"),
    MetricSpec("mini_app_wxss_lines", "mini_app_wxss_lines", "frontend", 400, "lines", "Mini-program WXSS file lines"),
    MetricSpec("java_method_lines", "java_method_complexity", "java", 65, "lines", "Java method body lines"),
    MetricSpec("java_control_depth", "java_method_complexity", "java", 4, "levels", "Java method control nesting depth"),
    MetricSpec("java_business_map", "java_business_map", "java", 0, "occurrences", "Untyped Map usage in Java business code"),
    MetricSpec("java_magic_string", "java_magic_string", "java", 0, "occurrences", "Bare magic string literals in Java business code"),
)

METRIC_ORDER: tuple[str, ...] = tuple(s.name for s in METRIC_SPECS)
METRIC_BY_NAME: dict[str, MetricSpec] = {s.name: s for s in METRIC_SPECS}
THRESHOLDS: dict[str, int] = {s.name: s.threshold for s in METRIC_SPECS}
GROUP_ORDER: tuple[str, ...] = tuple(dict.fromkeys(s.group for s in METRIC_SPECS))
GROUPS: dict[str, tuple[str, ...]] = {
    g: tuple(s.name for s in METRIC_SPECS if s.group == g) for g in GROUP_ORDER
}
COLLECTOR_MODULES: dict[str, str] = {"frontend": "readability_frontend", "java": "readability_java"}
COLLECTOR_METRICS: dict[str, tuple[str, ...]] = {
    c: tuple(s.name for s in METRIC_SPECS if s.collector == c) for c in COLLECTOR_MODULES
}


class RatchetError(Exception):
    """Base error for operational/contract failures in the readability ratchet."""


class CollectorError(RatchetError):
    """Raised when a collector cannot be loaded, fails during scanning, or breaks contract."""


class BaselineError(RatchetError):
    """Raised when a baseline file is missing, malformed, tampered, or cannot be written."""


class TrustedBaseError(RatchetError):
    """Raised when a trusted base ref or trusted baseline cannot be resolved."""


@dataclasses.dataclass(frozen=True)
class BaselineData:
    schema_version: int
    thresholds: dict[str, int]
    metrics: dict[str, dict[str, int]]

    def total_entries(self) -> int:
        return sum(len(entries) for entries in self.metrics.values())

    def to_json_dict(self) -> dict[str, object]:
        return {
            "schemaVersion": self.schema_version,
            "thresholds": {m: self.thresholds[m] for m in METRIC_ORDER},
            "metrics": {m: dict(sorted(self.metrics[m].items())) for m in METRIC_ORDER},
        }


@dataclasses.dataclass(frozen=True)
class Finding:
    kind: str
    metric: str
    target: str
    actual: int | None
    allowed: int | None
    threshold: int
    detail: str

    def to_dict(self) -> dict[str, object]:
        return {
            "kind": self.kind,
            "metric": self.metric,
            "group": METRIC_BY_NAME[self.metric].group,
            "target": self.target,
            "actual": self.actual,
            "allowed": self.allowed,
            "threshold": self.threshold,
            "detail": self.detail,
        }


@dataclasses.dataclass(frozen=True)
class ShrinkChange:
    metric: str
    target: str
    previous: int
    current: int | None
    new_ceiling: int | None
    action: str  # "removed_deleted" | "removed_compliant" | "tightened"

    def to_dict(self) -> dict[str, object]:
        return {
            "metric": self.metric,
            "group": METRIC_BY_NAME[self.metric].group,
            "target": self.target,
            "previous": self.previous,
            "current": self.current,
            "new_ceiling": self.new_ceiling,
            "action": self.action,
        }


@dataclasses.dataclass(frozen=True)
class EvaluationReport:
    mode: str
    ok: bool
    baseline_path: str
    trusted_source: str | None
    findings: tuple[Finding, ...]
    shrinkable: tuple[ShrinkChange, ...]
    scanned_counts: dict[str, int]
    over_threshold_counts: dict[str, int]
    baseline_counts: dict[str, int]
    notes: tuple[str, ...] = ()
    baseline_written: bool = False

    def to_dict(self) -> dict[str, object]:
        return {
            "mode": self.mode,
            "ok": self.ok,
            "baseline_path": self.baseline_path,
            "trusted_source": self.trusted_source,
            "baseline_written": self.baseline_written,
            "thresholds": dict(THRESHOLDS),
            "findings": [f.to_dict() for f in self.findings],
            "shrinkable": [s.to_dict() for s in self.shrinkable],
            "summary": {
                "metrics": {
                    m: {
                        "group": METRIC_BY_NAME[m].group,
                        "threshold": THRESHOLDS[m],
                        "scanned": self.scanned_counts[m],
                        "over_threshold": self.over_threshold_counts[m],
                        "baseline_entries": self.baseline_counts[m],
                        "findings": sum(1 for f in self.findings if f.metric == m),
                    }
                    for m in METRIC_ORDER
                },
                "groups": {
                    g: {
                        "metrics": list(ms),
                        "scanned": sum(self.scanned_counts[m] for m in ms),
                        "over_threshold": sum(self.over_threshold_counts[m] for m in ms),
                        "baseline_entries": sum(self.baseline_counts[m] for m in ms),
                        "findings": sum(1 for f in self.findings if METRIC_BY_NAME[f.metric].group == g),
                    }
                    for g, ms in GROUPS.items()
                },
                "total_findings": len(self.findings),
                "total_shrinkable": len(self.shrinkable),
            },
            "notes": list(self.notes),
        }


def _is_strict_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _is_non_negative_int(value: object) -> bool:
    return _is_strict_int(value) and value >= 0


def validate_target_key(key: object, *, context: str, error_cls: type[RatchetError]) -> str:
    """Validate that a metric target key is a stable POSIX repo-relative path[#symbol]."""
    if not isinstance(key, str) or not key:
        raise error_cls(f"{context}: target key must be a non-empty string, got {key!r}")
    if key != key.strip() or any(ch in key for ch in ("\r", "\n", "\t", "\0")):
        raise error_cls(f"{context}: target key contains illegal whitespace/control chars: {key!r}")

    if "#" in key:
        path_part, symbol_part = key.split("#", 1)
        if not symbol_part or symbol_part != symbol_part.strip():
            raise error_cls(f"{context}: target key has empty or untrimmed symbol suffix: {key!r}")
    else:
        path_part = key

    if not path_part:
        raise error_cls(f"{context}: target key missing file path before '#': {key!r}")
    if "\\" in path_part:
        raise error_cls(f"{context}: target key must use POSIX '/' separators, got {key!r}")
    if path_part.startswith("/") or (len(path_part) >= 2 and path_part[0].isalpha() and path_part[1] == ":"):
        raise error_cls(f"{context}: target key must be repository-relative, got {key!r}")
    if "//" in path_part or any(seg in ("", ".", "..") for seg in path_part.split("/")):
        raise error_cls(f"{context}: target key contains unnormalized path segment: {key!r}")
    return key


def load_collector(collector_name: str, *, collector_dir: pathlib.Path | None = None) -> CollectorFn:
    """Lazily load `collect(root)` from `tools/readability_<name>.py`."""
    if collector_name not in COLLECTOR_MODULES:
        raise CollectorError(f"Unknown collector name: {collector_name!r}")
    module_name = COLLECTOR_MODULES[collector_name]
    base_dir = (collector_dir or SCRIPT_DIR).resolve()
    module_path = base_dir / f"{module_name}.py"
    if not module_path.is_file():
        raise CollectorError(
            f"Collector '{collector_name}' module not found: {module_path} "
            f"(expected `collect(root: pathlib.Path) -> dict[str, dict[str, int]]`)"
        )

    is_default_dir = base_dir == SCRIPT_DIR.resolve()
    load_name = module_name if is_default_dir else f"_ratchet_dynamic_{module_name}_{uuid.uuid4().hex}"
    importlib.invalidate_caches()
    spec = importlib.util.spec_from_file_location(load_name, module_path)
    if spec is None or spec.loader is None:
        raise CollectorError(f"Collector '{collector_name}' could not create import spec for {module_path}")

    module = importlib.util.module_from_spec(spec)
    base_dir_str = str(base_dir)
    added_sys_path = base_dir_str not in sys.path
    prev_dont_write_bytecode = sys.dont_write_bytecode
    if not is_default_dir:
        sys.dont_write_bytecode = True
    if added_sys_path:
        sys.path.insert(0, base_dir_str)
    try:
        sys.modules[load_name] = module
        spec.loader.exec_module(module)
    except Exception as exc:
        sys.modules.pop(load_name, None)
        raise CollectorError(f"Failed to import collector '{collector_name}' ({module_path}): {exc}") from exc
    finally:
        sys.dont_write_bytecode = prev_dont_write_bytecode
        if added_sys_path:
            try:
                sys.path.remove(base_dir_str)
            except ValueError:
                pass

    collect_fn = getattr(module, "collect", None)
    if not callable(collect_fn):
        raise CollectorError(
            f"Collector '{collector_name}' ({module_path}) must expose callable `collect(root: pathlib.Path)`"
        )
    return collect_fn


def validate_collector_payload(
    collector_name: str,
    payload: object,
    expected_metrics: Sequence[str],
) -> dict[str, dict[str, int]]:
    """Validate and normalize one collector's output against the cross-collector contract."""
    if not isinstance(payload, Mapping):
        raise CollectorError(
            f"Collector '{collector_name}' must return dict[str, dict[str, int]], got {type(payload).__name__}"
        )

    expected_set = set(expected_metrics)
    actual_keys = set(payload.keys())
    unknown = sorted(k for k in actual_keys if not isinstance(k, str) or k not in expected_set)
    if unknown:
        raise CollectorError(
            f"Collector '{collector_name}' returned unexpected metric keys: {unknown} "
            f"(expected exactly {list(expected_metrics)})"
        )
    missing = [m for m in expected_metrics if m not in actual_keys]
    if missing:
        raise CollectorError(
            f"Collector '{collector_name}' omitted required metric keys: {missing} "
            f"(collectors must fail explicitly on scan errors instead of returning empty results)"
        )

    normalized: dict[str, dict[str, int]] = {}
    for metric in expected_metrics:
        raw_items = payload[metric]
        if not isinstance(raw_items, Mapping):
            raise CollectorError(
                f"Collector '{collector_name}' metric '{metric}' must map to dict[str, int], "
                f"got {type(raw_items).__name__}"
            )
        cleaned: dict[str, int] = {}
        for raw_key, raw_val in raw_items.items():
            key = validate_target_key(
                raw_key, context=f"Collector '{collector_name}' metric '{metric}'", error_cls=CollectorError
            )
            if not _is_non_negative_int(raw_val):
                raise CollectorError(
                    f"Collector '{collector_name}' metric '{metric}' target '{key}' "
                    f"must have a non-negative int value, got {raw_val!r} ({type(raw_val).__name__})"
                )
            cleaned[key] = raw_val
        normalized[metric] = dict(sorted(cleaned.items()))
    return normalized


def collect_metrics(
    root: pathlib.Path,
    *,
    collectors: Mapping[str, CollectorFn] | None = None,
    collector_dir: pathlib.Path | None = None,
) -> dict[str, dict[str, int]]:
    """Invoke frontend and Java collectors and return validated measurements for all 7 metrics."""
    resolved_root = root.resolve()
    if not resolved_root.is_dir():
        raise CollectorError(f"Repository root does not exist or is not a directory: {resolved_root}")
    if collectors is not None:
        unknown_c = sorted(set(collectors.keys()) - set(COLLECTOR_MODULES.keys()))
        if unknown_c:
            raise CollectorError(
                f"Unknown injected collector names: {unknown_c} (allowed: {sorted(COLLECTOR_MODULES.keys())})"
            )

    merged: dict[str, dict[str, int]] = {}
    for collector_name, expected_metrics in COLLECTOR_METRICS.items():
        if collectors is not None and collector_name in collectors:
            collect_fn = collectors[collector_name]
            if not callable(collect_fn):
                raise CollectorError(f"Injected collector '{collector_name}' is not callable")
        else:
            collect_fn = load_collector(collector_name, collector_dir=collector_dir)

        try:
            payload = collect_fn(resolved_root)
        except CollectorError:
            raise
        except Exception as exc:
            raise CollectorError(f"Collector '{collector_name}' failed while scanning {resolved_root}: {exc}") from exc

        merged.update(validate_collector_payload(collector_name, payload, expected_metrics))

    return {m: merged[m] for m in METRIC_ORDER}


def parse_baseline(raw: object, *, source: str) -> BaselineData:
    """Strictly validate baseline JSON structure, thresholds, keys, and over-threshold ceilings."""
    if not isinstance(raw, Mapping):
        raise BaselineError(f"Baseline ({source}) must be a JSON object, got {type(raw).__name__}")

    required_top = {"schemaVersion", "thresholds", "metrics"}
    if set(raw.keys()) != required_top:
        raise BaselineError(
            f"Baseline ({source}) top-level keys mismatch: "
            f"missing={sorted(required_top - set(raw.keys()))}, "
            f"unexpected={sorted(set(raw.keys()) - required_top)}"
        )

    schema_version = raw["schemaVersion"]
    if not _is_strict_int(schema_version) or schema_version != SCHEMA_VERSION:
        raise BaselineError(f"Baseline ({source}) unsupported schemaVersion: {schema_version!r} (expected {SCHEMA_VERSION})")

    raw_thresholds = raw["thresholds"]
    if not isinstance(raw_thresholds, Mapping) or set(raw_thresholds.keys()) != set(METRIC_ORDER):
        raise BaselineError(f"Baseline ({source}) 'thresholds' must map exactly {list(METRIC_ORDER)}")
    for metric in METRIC_ORDER:
        t_val = raw_thresholds[metric]
        if not _is_strict_int(t_val) or t_val != THRESHOLDS[metric]:
            raise BaselineError(
                f"Baseline ({source}) threshold tampered or mismatched for '{metric}': "
                f"got {t_val!r}, expected canonical threshold {THRESHOLDS[metric]}"
            )

    raw_metrics = raw["metrics"]
    if not isinstance(raw_metrics, Mapping) or set(raw_metrics.keys()) != set(METRIC_ORDER):
        raise BaselineError(f"Baseline ({source}) 'metrics' must map exactly {list(METRIC_ORDER)}")

    parsed_metrics: dict[str, dict[str, int]] = {}
    for metric in METRIC_ORDER:
        threshold = THRESHOLDS[metric]
        raw_entries = raw_metrics[metric]
        if not isinstance(raw_entries, Mapping):
            raise BaselineError(f"Baseline ({source}) metric '{metric}' must map to an object")
        cleaned: dict[str, int] = {}
        for raw_key, raw_ceiling in raw_entries.items():
            key = validate_target_key(raw_key, context=f"Baseline ({source}) metric '{metric}'", error_cls=BaselineError)
            if not _is_non_negative_int(raw_ceiling):
                raise BaselineError(
                    f"Baseline ({source}) metric '{metric}' target '{key}' must have integer ceiling, got {raw_ceiling!r}"
                )
            if raw_ceiling <= threshold:
                raise BaselineError(
                    f"Baseline ({source}) metric '{metric}' target '{key}' has ceiling {raw_ceiling} "
                    f"<= threshold {threshold} (baseline may only store over-threshold entries)"
                )
            cleaned[key] = raw_ceiling
        parsed_metrics[metric] = dict(sorted(cleaned.items()))

    return BaselineData(SCHEMA_VERSION, dict(THRESHOLDS), parsed_metrics)


def _reject_duplicate_json_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key!r}")
        result[key] = value
    return result


def _reject_json_constant(token: str) -> object:
    raise ValueError(f"non-standard JSON constant not allowed: {token!r}")


def load_baseline_text(text: str, *, source: str) -> BaselineData:
    try:
        raw = json.loads(text, object_pairs_hook=_reject_duplicate_json_keys, parse_constant=_reject_json_constant)
    except (json.JSONDecodeError, ValueError) as exc:
        raise BaselineError(f"Baseline ({source}) is not valid JSON: {exc}") from exc
    return parse_baseline(raw, source=source)


def load_baseline_file(path: pathlib.Path) -> BaselineData:
    if not path.is_file():
        raise BaselineError(f"Baseline file not found: {path}")
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise BaselineError(f"Failed to read baseline file {path}: {exc}") from exc
    return load_baseline_text(text, source=str(path))


def serialize_baseline(baseline: BaselineData) -> str:
    return json.dumps(baseline.to_json_dict(), ensure_ascii=False, indent=2) + "\n"


def write_baseline_file(path: pathlib.Path, baseline: BaselineData) -> bool:
    """Atomically write baseline JSON with UTF-8 LF encoding. Returns True if file changed."""
    content = serialize_baseline(baseline)
    if path.is_file():
        try:
            if path.read_bytes().decode("utf-8") == content:
                return False
        except (OSError, UnicodeDecodeError):
            pass

    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: pathlib.Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", newline="\n", dir=path.parent,
            prefix=f".{path.name}.", suffix=".tmp", delete=False,
        ) as handle:
            handle.write(content)
            tmp_path = pathlib.Path(handle.name)
        os.replace(tmp_path, path)
        return True
    except OSError as exc:
        if tmp_path is not None and tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise BaselineError(f"Failed to write baseline file {path}: {exc}") from exc


def build_initial_baseline(measured: Mapping[str, Mapping[str, int]]) -> BaselineData:
    """Create a baseline containing ONLY items strictly exceeding their threshold."""
    metrics = {
        m: {k: v for k, v in sorted(measured[m].items()) if v > THRESHOLDS[m]}
        for m in METRIC_ORDER
    }
    return BaselineData(SCHEMA_VERSION, dict(THRESHOLDS), metrics)


def _run_git(root: pathlib.Path, args: Sequence[str]) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            ["git", "-c", "core.quotepath=false", *args],
            cwd=str(root), capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
    except OSError as exc:
        raise TrustedBaseError(f"Failed to execute git {' '.join(args)}: {exc}") from exc


def _resolve_git_commit(root: pathlib.Path, base_ref: str) -> str:
    rev = _run_git(root, ["rev-parse", "--verify", "--quiet", f"{base_ref}^{{commit}}"])
    if rev.returncode != 0 or not rev.stdout.strip():
        detail = rev.stderr.strip() or f"commit ref {base_ref!r} not found"
        raise TrustedBaseError(
            f"Cannot resolve trusted git commit for --base-ref {base_ref!r} in {root}: {detail}. "
            f"(In shallow CI clones, fetch the base commit first, e.g. `git fetch --no-tags --depth=1 origin <base-sha>`.)"
        )
    return rev.stdout.strip()


def collect_changed_repo_files(root: pathlib.Path, base_ref: str) -> set[str]:
    """Return repo-relative POSIX paths added/modified relative to `merge-base(base_ref, HEAD)`."""
    base_commit = _resolve_git_commit(root, base_ref)
    mb = _run_git(root, ["merge-base", base_commit, "HEAD"])
    anchor = mb.stdout.strip() if mb.returncode == 0 and mb.stdout.strip() else base_commit

    changed: set[str] = set()
    for git_args in (["diff", "--name-only", anchor], ["ls-files", "--others", "--exclude-standard"]):
        proc = _run_git(root, git_args)
        if proc.returncode != 0:
            raise TrustedBaseError(f"git {' '.join(git_args)} failed: {proc.stderr.strip()}")
        for line in proc.stdout.splitlines():
            norm = line.strip().replace("\\", "/")
            if norm:
                changed.add(norm)
    return changed


def load_baseline_from_git_ref(root: pathlib.Path, base_ref: str, baseline_rel_posix: str) -> BaselineData | None:
    """Load baseline JSON from `<base_ref>:<baseline_rel_posix>`. Returns None only if absent in that commit."""
    commit_sha = _resolve_git_commit(root, base_ref)
    git_spec = f"{commit_sha}:{baseline_rel_posix}"
    obj_type = _run_git(root, ["cat-file", "-t", git_spec])
    if obj_type.returncode != 0:
        return None
    if obj_type.stdout.strip() != "blob":
        raise TrustedBaseError(
            f"Trusted baseline path {baseline_rel_posix!r} at {base_ref!r} is {obj_type.stdout.strip()!r}, expected blob"
        )
    show = _run_git(root, ["show", git_spec])
    if show.returncode != 0:
        raise TrustedBaseError(f"Failed to read trusted baseline {git_spec}: {show.stderr.strip()}")
    return load_baseline_text(show.stdout, source=f"git:{base_ref}:{baseline_rel_posix}")


def resolve_baseline_path(root: pathlib.Path, baseline_arg: str | pathlib.Path | None) -> pathlib.Path:
    if baseline_arg is None:
        return (root / DEFAULT_BASELINE_REL).resolve()
    raw_path = pathlib.Path(baseline_arg)
    return raw_path.resolve() if raw_path.is_absolute() else (root / raw_path).resolve()


def load_trusted_baseline(
    root: pathlib.Path,
    baseline_path: pathlib.Path,
    *,
    base_ref: str | None = None,
    base_baseline_path: pathlib.Path | None = None,
) -> tuple[BaselineData | None, str | None]:
    """Resolve optional trusted baseline from `--base-ref` or `--base-baseline`."""
    if base_ref is not None and base_baseline_path is not None:
        raise TrustedBaseError("--base-ref and --base-baseline are mutually exclusive")

    resolved_root = root.resolve()
    if base_ref is not None:
        try:
            rel_posix = baseline_path.resolve().relative_to(resolved_root).as_posix()
        except ValueError as exc:
            raise TrustedBaseError(
                f"Baseline path {baseline_path} is outside repository root {resolved_root}; "
                f"cannot load from --base-ref {base_ref!r}"
            ) from exc
        return load_baseline_from_git_ref(resolved_root, base_ref, rel_posix), f"git:{base_ref}"

    if base_baseline_path is not None:
        resolved_base = resolve_baseline_path(resolved_root, base_baseline_path)
        if not resolved_base.exists():
            return None, f"file:{resolved_base}"
        return load_baseline_file(resolved_base), f"file:{resolved_base}"

    return None, None


def compare_baseline_monotonicity(
    trusted: BaselineData,
    candidate: BaselineData,
    *,
    trusted_label: str = "trusted baseline",
) -> list[Finding]:
    """Detect any baseline expansion (new keys or raised ceilings) vs a trusted baseline."""
    findings: list[Finding] = []
    for metric in METRIC_ORDER:
        threshold = THRESHOLDS[metric]
        t_map, c_map = trusted.metrics[metric], candidate.metrics[metric]
        for target, cand_ceiling in sorted(c_map.items()):
            if target not in t_map:
                findings.append(
                    Finding(
                        "BASELINE_ADDED_KEY", metric, target, cand_ceiling, threshold, threshold,
                        f"baseline added new grandfathered key with ceiling {cand_ceiling} "
                        f"(absent from {trusted_label}; threshold={threshold})",
                    )
                )
            elif cand_ceiling > t_map[target]:
                t_val = t_map[target]
                findings.append(
                    Finding(
                        "BASELINE_RAISED_CEILING", metric, target, cand_ceiling, t_val, threshold,
                        f"baseline raised ceiling from {t_val} to {cand_ceiling} vs {trusted_label}",
                    )
                )
    return findings


def compare_initial_baseline_exact(
    measured: Mapping[str, Mapping[str, int]],
    candidate: BaselineData,
    *,
    changed_files: set[str] | None = None,
    base_label: str = "base ref",
) -> list[Finding]:
    """Ensure initial-landing baseline has zero padding, zero phantom keys, and no touched baselined files."""
    expected = build_initial_baseline(measured)
    findings: list[Finding] = []
    for metric in METRIC_ORDER:
        threshold = THRESHOLDS[metric]
        exp_map, cand_map = expected.metrics[metric], candidate.metrics[metric]
        for target, cand_ceiling in sorted(cand_map.items()):
            file_path = target.split("#", 1)[0]
            if changed_files is not None and file_path in changed_files:
                findings.append(
                    Finding(
                        "INITIAL_BASELINE_TOUCHED_TARGET", metric, target, cand_ceiling, threshold, threshold,
                        f"initial baseline cannot grandfather target in file '{file_path}' "
                        f"modified/added in the same change vs {base_label}",
                    )
                )
            if target not in exp_map:
                actual_val = measured[metric].get(target, 0)
                findings.append(
                    Finding(
                        "INITIAL_BASELINE_EXTRA_KEY", metric, target, actual_val, cand_ceiling, threshold,
                        f"initial baseline contains non-violating or absent target "
                        f"(baseline={cand_ceiling}, actual={actual_val}, threshold={threshold})",
                    )
                )
            elif cand_ceiling > exp_map[target]:
                actual_val = exp_map[target]
                findings.append(
                    Finding(
                        "INITIAL_BASELINE_PADDED_CEILING", metric, target, actual_val, cand_ceiling, threshold,
                        f"initial baseline padded ceiling to {cand_ceiling} above actual {actual_val}",
                    )
                )
    return findings


def intersect_min_baselines(trusted: BaselineData, candidate: BaselineData) -> BaselineData:
    """Compute element-wise stricter baseline (keys in both, ceiling = min(trusted, candidate))."""
    metrics = {
        m: {
            k: min(trusted.metrics[m][k], candidate.metrics[m][k])
            for k in sorted(trusted.metrics[m].keys() & candidate.metrics[m].keys())
        }
        for m in METRIC_ORDER
    }
    return BaselineData(SCHEMA_VERSION, dict(THRESHOLDS), metrics)


def evaluate_against_baseline(
    measured: Mapping[str, Mapping[str, int]],
    baseline: BaselineData,
) -> tuple[list[Finding], list[ShrinkChange]]:
    """Evaluate measurements against a single baseline, returning (violations, shrinkable_changes)."""
    findings: list[Finding] = []
    shrinkable: list[ShrinkChange] = []

    for metric in METRIC_ORDER:
        threshold = THRESHOLDS[metric]
        meas_map, base_map = measured[metric], baseline.metrics[metric]
        for target, actual in sorted(meas_map.items()):
            if actual <= threshold:
                if target in base_map:
                    shrinkable.append(ShrinkChange(metric, target, base_map[target], actual, None, "removed_compliant"))
                continue
            if target not in base_map:
                findings.append(
                    Finding("NEW_VIOLATION", metric, target, actual, threshold, threshold, f"new over-threshold item ({actual} > threshold {threshold})")
                )
            elif actual > base_map[target]:
                allowed = base_map[target]
                findings.append(
                    Finding("REGRESSION", metric, target, actual, allowed, threshold, f"worsened above baseline ceiling ({actual} > allowed {allowed})")
                )
            elif actual < base_map[target]:
                shrinkable.append(ShrinkChange(metric, target, base_map[target], actual, actual, "tightened"))

        for target, prev in sorted(base_map.items()):
            if target not in meas_map:
                shrinkable.append(ShrinkChange(metric, target, prev, None, None, "removed_deleted"))

    return findings, shrinkable


def compute_shrunk_baseline(
    measured: Mapping[str, Mapping[str, int]],
    baseline: BaselineData,
) -> tuple[BaselineData, list[Finding], list[ShrinkChange]]:
    """Compute a strictly non-expanding baseline; returns original baseline if any violation exists."""
    findings, shrinkable = evaluate_against_baseline(measured, baseline)
    if findings:
        return baseline, findings, shrinkable
    shrunk_metrics = {
        m: {
            k: measured[m][k]
            for k in sorted(baseline.metrics[m].keys())
            if k in measured[m] and measured[m][k] > THRESHOLDS[m]
        }
        for m in METRIC_ORDER
    }
    return BaselineData(SCHEMA_VERSION, dict(THRESHOLDS), shrunk_metrics), [], shrinkable


def _metric_counts(
    measured: Mapping[str, Mapping[str, int]],
    baseline: BaselineData | None,
) -> tuple[dict[str, int], dict[str, int], dict[str, int]]:
    scanned = {m: len(measured[m]) for m in METRIC_ORDER}
    over_t = {m: sum(1 for v in measured[m].values() if v > THRESHOLDS[m]) for m in METRIC_ORDER}
    base_c = {m: len(baseline.metrics[m]) for m in METRIC_ORDER} if baseline is not None else {m: 0 for m in METRIC_ORDER}
    return scanned, over_t, base_c


def _display_path(root: pathlib.Path, path: pathlib.Path) -> str:
    try:
        return path.relative_to(root).as_posix()
    except ValueError:
        return str(path)


def _run_init(
    resolved_root: pathlib.Path,
    resolved_baseline: pathlib.Path,
    display_baseline: str,
    *,
    base_ref: str | None,
    base_baseline_path: pathlib.Path | None,
    allow_initial_baseline: bool,
    collectors: Mapping[str, CollectorFn] | None,
    collector_dir: pathlib.Path | None,
) -> EvaluationReport:
    if allow_initial_baseline:
        raise TrustedBaseError("`--allow-initial-baseline` cannot be used with `--init`.")
    if resolved_baseline.exists():
        raise BaselineError(
            f"Baseline already exists at {resolved_baseline}; `--init` only creates an initial "
            f"baseline and refuses to overwrite existing files. Use `--shrink` to tighten it."
        )
    trusted, trusted_source = load_trusted_baseline(
        resolved_root, resolved_baseline, base_ref=base_ref, base_baseline_path=base_baseline_path
    )
    if trusted is not None:
        raise BaselineError(f"A trusted baseline already exists in {trusted_source}; refusing `--init`.")

    measured = collect_metrics(resolved_root, collectors=collectors, collector_dir=collector_dir)
    initial = build_initial_baseline(measured)
    written = write_baseline_file(resolved_baseline, initial)
    scanned, over_t, base_c = _metric_counts(measured, initial)
    return EvaluationReport(
        "init", True, display_baseline, trusted_source, (), (), scanned, over_t, base_c,
        notes=(f"Initialized baseline with {initial.total_entries()} over-threshold entries.",),
        baseline_written=written,
    )


def _run_strict(
    resolved_root: pathlib.Path,
    resolved_baseline: pathlib.Path,
    display_baseline: str,
    *,
    base_ref: str | None,
    base_baseline_path: pathlib.Path | None,
    allow_initial_baseline: bool,
    collectors: Mapping[str, CollectorFn] | None,
    collector_dir: pathlib.Path | None,
) -> EvaluationReport:
    if base_ref is not None or base_baseline_path is not None:
        raise TrustedBaseError(
            "`--strict` enforces hard thresholds with zero baseline exemptions and "
            "cannot be combined with `--base-ref` or `--base-baseline`."
        )
    if allow_initial_baseline:
        raise TrustedBaseError("`--allow-initial-baseline` cannot be used with `--strict`.")

    measured = collect_metrics(resolved_root, collectors=collectors, collector_dir=collector_dir)
    findings = [
        Finding("STRICT_VIOLATION", m, k, v, THRESHOLDS[m], THRESHOLDS[m], f"exceeds strict threshold ({v} > {THRESHOLDS[m]})")
        for m in METRIC_ORDER
        for k, v in sorted(measured[m].items())
        if v > THRESHOLDS[m]
    ]

    loaded_baseline: BaselineData | None = None
    notes: list[str] = []
    if resolved_baseline.exists():
        loaded_baseline = load_baseline_file(resolved_baseline)
        for m in METRIC_ORDER:
            for k, ceiling in sorted(loaded_baseline.metrics[m].items()):
                findings.append(
                    Finding(
                        "STRICT_BASELINE_NOT_EMPTY", m, k, ceiling, THRESHOLDS[m], THRESHOLDS[m],
                        f"baseline file still retains grandfathered ceiling {ceiling} in --strict mode; "
                        f"clear it with --shrink or remove {display_baseline}",
                    )
                )
        if loaded_baseline.total_entries() == 0:
            notes.append("Baseline file exists with 0 entries (clean strict state).")
    else:
        notes.append("Strict zero-debt mode active (no baseline exemptions).")

    scanned, over_t, base_c = _metric_counts(measured, loaded_baseline)
    return EvaluationReport(
        "strict", len(findings) == 0, display_baseline, None, tuple(findings), (), scanned, over_t, base_c,
        notes=tuple(notes), baseline_written=False,
    )


def run_ratchet(
    *,
    root: pathlib.Path = DEFAULT_ROOT,
    baseline_path: pathlib.Path | None = None,
    mode: str = "check",
    base_ref: str | None = None,
    base_baseline_path: pathlib.Path | None = None,
    allow_initial_baseline: bool = False,
    collectors: Mapping[str, CollectorFn] | None = None,
    collector_dir: pathlib.Path | None = None,
) -> EvaluationReport:
    """Execute one ratchet workflow (`check`, `strict`, `init`, or `shrink`)."""
    if mode not in {"check", "strict", "init", "shrink"}:
        raise RatchetError(f"Unsupported mode: {mode!r}")

    resolved_root = root.resolve()
    resolved_baseline = resolve_baseline_path(resolved_root, baseline_path)
    display_baseline = _display_path(resolved_root, resolved_baseline)

    if mode == "init":
        return _run_init(
            resolved_root, resolved_baseline, display_baseline,
            base_ref=base_ref, base_baseline_path=base_baseline_path,
            allow_initial_baseline=allow_initial_baseline, collectors=collectors, collector_dir=collector_dir,
        )
    if mode == "strict":
        return _run_strict(
            resolved_root, resolved_baseline, display_baseline,
            base_ref=base_ref, base_baseline_path=base_baseline_path,
            allow_initial_baseline=allow_initial_baseline, collectors=collectors, collector_dir=collector_dir,
        )

    if not resolved_baseline.is_file():
        hint = (
            "Run `--init` to generate the initial baseline, or `--strict` for Wave 4 zero-debt checks."
            if mode == "check"
            else "Cannot run `--shrink` because no baseline exists yet; run `--init` first."
        )
        raise BaselineError(f"Baseline file not found: {resolved_baseline}. {hint}")

    candidate = load_baseline_file(resolved_baseline)
    trusted, trusted_source = load_trusted_baseline(
        resolved_root, resolved_baseline, base_ref=base_ref, base_baseline_path=base_baseline_path
    )
    if allow_initial_baseline and trusted_source is None:
        raise TrustedBaseError("`--allow-initial-baseline` requires `--base-ref` or `--base-baseline`.")

    measured = collect_metrics(resolved_root, collectors=collectors, collector_dir=collector_dir)
    notes: list[str] = []
    findings: list[Finding] = []

    if trusted_source is not None:
        if trusted is None:
            if not allow_initial_baseline:
                raise TrustedBaseError(
                    f"Trusted baseline '{display_baseline}' does not exist at {trusted_source}. "
                    f"Pass `--allow-initial-baseline` only when landing the initial baseline for the first time."
                )
            trusted_source = f"initial-landing:{trusted_source}"
            changed_files = collect_changed_repo_files(resolved_root, base_ref) if base_ref is not None else None
            notes.append(f"Initial baseline landing ({trusted_source}): enforcing exact-fit with zero padding.")
            findings.extend(
                compare_initial_baseline_exact(
                    measured, candidate, changed_files=changed_files, base_label=str(base_ref or base_baseline_path)
                )
            )
            code_findings, shrinkable = evaluate_against_baseline(measured, candidate)
            findings.extend(code_findings)
        else:
            notes.append(f"Comparing candidate baseline and code against trusted base ({trusted_source}).")
            findings.extend(compare_baseline_monotonicity(trusted, candidate, trusted_label=trusted_source))
            code_findings, _ = evaluate_against_baseline(measured, intersect_min_baselines(trusted, candidate))
            _, shrinkable = evaluate_against_baseline(measured, candidate)
            findings.extend(code_findings)
    else:
        code_findings, shrinkable = evaluate_against_baseline(measured, candidate)
        findings.extend(code_findings)

    if mode == "check":
        if not findings and shrinkable:
            notes.append(f"{len(shrinkable)} baseline entry/entries can be tightened; run `--shrink` to ratchet down.")
        scanned, over_t, base_c = _metric_counts(measured, candidate)
        return EvaluationReport(
            "check", len(findings) == 0, display_baseline, trusted_source, tuple(findings), tuple(shrinkable),
            scanned, over_t, base_c, notes=tuple(notes), baseline_written=False,
        )

    if findings:
        notes.append("Refused to modify baseline because violations or baseline expansions were detected.")
        scanned, over_t, base_c = _metric_counts(measured, candidate)
        return EvaluationReport(
            "shrink", False, display_baseline, trusted_source, tuple(findings), tuple(shrinkable),
            scanned, over_t, base_c, notes=tuple(notes), baseline_written=False,
        )

    shrunk, _, shrink_changes = compute_shrunk_baseline(measured, candidate)
    written = write_baseline_file(resolved_baseline, shrunk)
    if shrink_changes:
        notes.append(f"Shrunk baseline ({len(shrink_changes)} tightened/removed; remaining: {shrunk.total_entries()}).")
    else:
        notes.append(f"Baseline is already minimal (remaining entries: {shrunk.total_entries()}).")
    scanned, over_t, base_c = _metric_counts(measured, shrunk)
    return EvaluationReport(
        "shrink", True, display_baseline, trusted_source, (), tuple(shrink_changes),
        scanned, over_t, base_c, notes=tuple(notes), baseline_written=written,
    )


def format_text_report(report: EvaluationReport) -> str:
    status = "PASS" if report.ok else "FAIL"
    trusted_part = f" trusted={report.trusted_source}" if report.trusted_source else ""
    lines = [f"[readability-ratchet {status}] mode={report.mode} baseline={report.baseline_path}{trusted_part}"]

    if report.findings:
        lines.append(f"Violations ({len(report.findings)}):")
        for f in report.findings:
            actual_s = "-" if f.actual is None else str(f.actual)
            allowed_s = "-" if f.allowed is None else str(f.allowed)
            lines.append(
                f"  [FAIL][{f.kind}] metric={f.metric} target={f.target} "
                f"actual={actual_s} allowed={allowed_s} threshold={f.threshold} -- {f.detail}"
            )

    if report.mode == "shrink" and report.ok and report.shrinkable:
        lines.append(f"Shrunk entries ({len(report.shrinkable)}):")
        for s in report.shrinkable:
            if s.action == "tightened":
                lines.append(f"  [SHRINK][tightened] metric={s.metric} target={s.target} {s.previous} -> {s.new_ceiling}")
            elif s.action == "removed_compliant":
                lines.append(f"  [SHRINK][removed_compliant] metric={s.metric} target={s.target} previous={s.previous} actual={s.current}")
            else:
                lines.append(f"  [SHRINK][removed_deleted] metric={s.metric} target={s.target} previous={s.previous} (deleted)")

    lines.append("Summary (7 metrics / 6 groups):")
    for group in GROUP_ORDER:
        ms = GROUPS[group]
        lines.append(
            f"  group={group} scanned={sum(report.scanned_counts[m] for m in ms)} "
            f"over_threshold={sum(report.over_threshold_counts[m] for m in ms)} "
            f"baseline={sum(report.baseline_counts[m] for m in ms)} "
            f"failures={sum(1 for f in report.findings if METRIC_BY_NAME[f.metric].group == group)}"
        )
        for m in ms:
            lines.append(
                f"    metric={m} threshold={THRESHOLDS[m]} scanned={report.scanned_counts[m]} "
                f"over_threshold={report.over_threshold_counts[m]} baseline={report.baseline_counts[m]}"
            )

    for note in report.notes:
        lines.append(f"Note: {note}")
    return "\n".join(lines)


def format_json_report(report: EvaluationReport) -> str:
    return json.dumps(report.to_dict(), ensure_ascii=False, indent=2)


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Unified readability ratchet gate for Java and frontend metrics (default: read-only check)."
    )
    parser.add_argument("--root", default=str(DEFAULT_ROOT), help="Repository root directory to scan")
    parser.add_argument(
        "--baseline", default=str(DEFAULT_BASELINE_REL),
        help="Baseline JSON path relative to --root or absolute (default: tools/readability-ratchet.json)",
    )

    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument("--init", action="store_true", help="Create initial baseline once (refuses overwrite)")
    mode_group.add_argument("--shrink", action="store_true", help="Tighten/remove old entries; rejects new/worsened items")
    mode_group.add_argument("--strict", action="store_true", help="Wave 4 strict mode: reject any value > threshold")

    trusted_group = parser.add_mutually_exclusive_group()
    trusted_group.add_argument("--base-ref", default=None, help="Git ref (e.g. origin/main or PR base SHA) for trusted baseline")
    trusted_group.add_argument("--base-baseline", default=None, help="Explicit trusted baseline JSON path for comparison")
    parser.add_argument(
        "--allow-initial-baseline", action="store_true",
        help="With --base-ref/--base-baseline, permit initial landing when base lacks baseline (exact-fit only)",
    )
    parser.add_argument("--collector-dir", default=None, help="Override directory for readability_{frontend,java}.py")
    parser.add_argument("--json", action="store_true", dest="json_output", help="Emit structured JSON report to stdout")
    return parser


def main(argv: Sequence[str] | None = None, *, collectors: Mapping[str, CollectorFn] | None = None) -> int:
    args = build_arg_parser().parse_args(argv)
    mode = "init" if args.init else "shrink" if args.shrink else "strict" if args.strict else "check"

    try:
        report = run_ratchet(
            root=pathlib.Path(args.root).resolve(),
            baseline_path=pathlib.Path(args.baseline),
            mode=mode,
            base_ref=args.base_ref,
            base_baseline_path=pathlib.Path(args.base_baseline) if args.base_baseline is not None else None,
            allow_initial_baseline=args.allow_initial_baseline,
            collectors=collectors,
            collector_dir=pathlib.Path(args.collector_dir).resolve() if args.collector_dir is not None else None,
        )
    except RatchetError as exc:
        if args.json_output:
            print(json.dumps({"mode": mode, "ok": False, "error_type": type(exc).__name__, "error": str(exc)}, ensure_ascii=False, indent=2))
        else:
            print(f"[readability-ratchet ERROR][{type(exc).__name__}] {exc}", file=sys.stderr)
        return 1

    print(format_json_report(report) if args.json_output else format_text_report(report))
    return 0 if report.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
