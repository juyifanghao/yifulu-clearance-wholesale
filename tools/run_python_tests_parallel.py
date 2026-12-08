#!/usr/bin/env python3
"""Multi-process parallel runner for `verification/python/test_*.py` suites.

Uses pure Python stdlib (`ProcessPoolExecutor`) to execute independent unittest modules
concurrently without weakening any assertion or dropping any test case.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import os
import pathlib
import subprocess
import sys
import time
from typing import Sequence

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = pathlib.Path(__file__).resolve().parents[1]


def _run_test_file(file_rel: str, cwd_str: str) -> tuple[str, int, float, str]:
    t0 = time.monotonic()
    proc = subprocess.run(
        [sys.executable, "-m", "unittest", "-v", file_rel],
        cwd=cwd_str,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    elapsed = time.monotonic() - t0
    return file_rel, proc.returncode, elapsed, proc.stdout or ""


def discover_test_files(root: pathlib.Path, test_dir: str = "verification/python", pattern: str = "test_*.py") -> list[str]:
    base = root / test_dir
    if not base.is_dir():
        return []
    return [p.relative_to(root).as_posix() for p in sorted(base.glob(pattern)) if p.is_file()]


def run_parallel(
    test_files: Sequence[str],
    cwd: pathlib.Path,
    *,
    jobs: int,
) -> tuple[int, list[tuple[str, int, float, str]], float]:
    t_wall0 = time.monotonic()
    if not test_files:
        return 1, [], 0.0

    results: list[tuple[str, int, float, str]] = []
    workers = max(1, min(jobs, len(test_files)))
    if workers == 1:
        for tf in test_files:
            results.append(_run_test_file(tf, str(cwd)))
    else:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            futs = [pool.submit(_run_test_file, tf, str(cwd)) for tf in test_files]
            for fut in as_completed(futs):
                results.append(fut.result())

    results.sort(key=lambda r: r[0])
    wall = time.monotonic() - t_wall0
    rc = 0 if all(r[1] == 0 for r in results) else 1
    return rc, results, wall


def main(argv: Sequence[str] | None = None) -> int:
    default_jobs = min(6, max(1, os.cpu_count() or 2))
    parser = argparse.ArgumentParser(description="Run Python unittest modules concurrently across processes.")
    parser.add_argument("--cwd", default=str(ROOT), help="Repository root directory")
    parser.add_argument("--dir", default="verification/python", help="Test directory relative to cwd")
    parser.add_argument("--pattern", default="test_*.py", help="Glob pattern for test files")
    parser.add_argument("-j", "--jobs", type=int, default=default_jobs, help=f"Parallel workers (default: {default_jobs})")
    parser.add_argument("files", nargs="*", help="Optional explicit test file paths")
    args = parser.parse_args(argv)

    cwd = pathlib.Path(args.cwd).resolve()
    files = list(args.files) if args.files else discover_test_files(cwd, args.dir, args.pattern)
    if not files:
        print(f"[py-parallel FAIL] no test files matched in {cwd / args.dir}", file=sys.stderr)
        return 1

    print(f"[py-parallel] running {len(files)} test module(s) with jobs={max(1, args.jobs)} ...")
    rc, results, wall = run_parallel(files, cwd, jobs=max(1, args.jobs))
    cumulative = sum(r[2] for r in results)
    speedup = (cumulative / wall) if wall > 0.05 else 1.0

    for rel, code, secs, out in results:
        tag = "PASS" if code == 0 else "FAIL"
        print(f"  {tag:4s}  {secs:6.2f}s  {rel}")
        if code != 0:
            print(f"\n--- failure output: {rel} ---", file=sys.stderr)
            print(out.rstrip(), file=sys.stderr)
            print(f"--- end: {rel} ---\n", file=sys.stderr)

    print(f"[py-parallel {'PASS' if rc == 0 else 'FAIL'}] wall={wall:.2f}s (cumulative={cumulative:.2f}s, speedup={speedup:.2f}x)")
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
