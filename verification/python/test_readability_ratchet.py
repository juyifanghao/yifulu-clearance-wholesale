"""Unit and end-to-end CLI tests for `tools/check_readability_ratchet.py`."""
from __future__ import annotations

import contextlib
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from typing import Mapping

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
TOOLS_DIR = REPO_ROOT / "tools"
SCRIPT_PATH = TOOLS_DIR / "check_readability_ratchet.py"
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import check_readability_ratchet as ratchet  # noqa: E402


def make_frontend_payload(
    *,
    file_lines: dict[str, int] | None = None,
    use_state: dict[str, int] | None = None,
    wxss_lines: dict[str, int] | None = None,
) -> dict[str, dict[str, int]]:
    return {
        "frontend_file_lines": dict(file_lines or {}),
        "frontend_component_use_state": dict(use_state or {}),
        "mini_app_wxss_lines": dict(wxss_lines or {}),
    }


def make_java_payload(
    *,
    method_lines: dict[str, int] | None = None,
    control_depth: dict[str, int] | None = None,
    business_map: dict[str, int] | None = None,
    magic_string: dict[str, int] | None = None,
) -> dict[str, dict[str, int]]:
    return {
        "java_method_lines": dict(method_lines or {}),
        "java_control_depth": dict(control_depth or {}),
        "java_business_map": dict(business_map or {}),
        "java_magic_string": dict(magic_string or {}),
    }


def make_collectors(
    frontend: dict[str, dict[str, int]] | None = None,
    java: dict[str, dict[str, int]] | None = None,
) -> dict[str, ratchet.CollectorFn]:
    fe_data = frontend if frontend is not None else make_frontend_payload()
    java_data = java if java is not None else make_java_payload()
    return {
        "frontend": lambda _root: fe_data,
        "java": lambda _root: java_data,
    }


def run_cli_inproc(
    argv: list[str],
    *,
    collectors: Mapping[str, ratchet.CollectorFn] | None = None,
) -> tuple[int, str, str]:
    out = io.StringIO()
    err = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = ratchet.main(argv, collectors=collectors)
    return code, out.getvalue(), err.getvalue()


def run_git(repo: pathlib.Path, *args: str) -> str:
    env = os.environ.copy()
    env.update(
        {
            "GIT_AUTHOR_NAME": "Ratchet Test",
            "GIT_AUTHOR_EMAIL": "ratchet@example.com",
            "GIT_COMMITTER_NAME": "Ratchet Test",
            "GIT_COMMITTER_EMAIL": "ratchet@example.com",
        }
    )
    proc = subprocess.run(
        ["git", *args],
        cwd=str(repo),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if proc.returncode != 0:
        raise AssertionError(f"git {args} failed ({proc.returncode}): {proc.stdout}\n{proc.stderr}")
    return proc.stdout.strip()


class ReadabilityRatchetUnitTests(unittest.TestCase):
    def test_lazy_import_and_seven_metrics_in_six_groups(self) -> None:
        # Verify in a clean subprocess so sibling test modules discovered in the same
        # unittest process cannot mask or break the lazy-import invariant.
        probe = subprocess.run(
            [
                sys.executable,
                "-c",
                (
                    f"import sys; sys.path.insert(0, {str(TOOLS_DIR)!r}); "
                    "import check_readability_ratchet; "
                    "assert 'readability_java' not in sys.modules, 'readability_java eagerly imported'; "
                    "assert 'readability_frontend' not in sys.modules, 'readability_frontend eagerly imported'"
                ),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        self.assertEqual(probe.returncode, 0, f"lazy-import probe failed: {probe.stderr}")
        self.assertEqual(len(ratchet.METRIC_SPECS), 7)
        self.assertEqual(len(ratchet.GROUPS), 6)
        self.assertEqual(
            ratchet.THRESHOLDS,
            {
                "frontend_file_lines": 450,
                "frontend_component_use_state": 8,
                "mini_app_wxss_lines": 400,
                "java_method_lines": 65,
                "java_control_depth": 4,
                "java_business_map": 0,
                "java_magic_string": 0,
            },
        )
        self.assertEqual(
            ratchet.GROUPS["java_method_complexity"],
            ("java_method_lines", "java_control_depth"),
        )

    def test_boundary_values_for_all_seven_metrics(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            at_threshold = make_collectors(
                frontend=make_frontend_payload(
                    file_lines={"clients/admin-web/src/Exact.tsx": 450},
                    use_state={"clients/admin-web/src/Exact.tsx#Exact": 8},
                    wxss_lines={"clients/mini-program/pages/exact/index.wxss": 400},
                ),
                java=make_java_payload(
                    method_lines={"market-case/src/main/java/Foo.java#Foo.m()": 65},
                    control_depth={"market-case/src/main/java/Foo.java#Foo.m()": 4},
                    business_map={"market-case/src/main/java/Foo.java#Foo.m()": 0},
                    magic_string={"market-case/src/main/java/Foo.java#Foo.m()": 0},
                ),
            )
            code, out, _ = run_cli_inproc(["--root", str(root), "--init"], collectors=at_threshold)
            self.assertEqual(code, 0, out)
            baseline_file = root / "tools/readability-ratchet.json"
            data = json.loads(baseline_file.read_text(encoding="utf-8"))
            self.assertEqual(data["schemaVersion"], 1)
            self.assertEqual(data["thresholds"], ratchet.THRESHOLDS)
            for metric in ratchet.METRIC_ORDER:
                self.assertEqual(data["metrics"][metric], {}, f"{metric} at threshold must not enter baseline")

            # threshold + 1 across all 7 metrics must all fail as NEW_VIOLATION.
            over_by_one = make_collectors(
                frontend=make_frontend_payload(
                    file_lines={"clients/admin-web/src/Exact.tsx": 451},
                    use_state={"clients/admin-web/src/Exact.tsx#Exact": 9},
                    wxss_lines={"clients/mini-program/pages/exact/index.wxss": 401},
                ),
                java=make_java_payload(
                    method_lines={"market-case/src/main/java/Foo.java#Foo.m()": 66},
                    control_depth={"market-case/src/main/java/Foo.java#Foo.m()": 5},
                    business_map={"market-case/src/main/java/Foo.java#Foo.m()": 1},
                    magic_string={"market-case/src/main/java/Foo.java#Foo.m()": 1},
                ),
            )
            code_fail, out_json, _ = run_cli_inproc(
                ["--root", str(root), "--json"], collectors=over_by_one
            )
            self.assertEqual(code_fail, 1)
            report = json.loads(out_json)
            self.assertFalse(report["ok"])
            self.assertEqual(len(report["findings"]), 7)
            self.assertEqual({f["metric"] for f in report["findings"]}, set(ratchet.METRIC_ORDER))
            for f in report["findings"]:
                self.assertEqual(f["kind"], "NEW_VIOLATION")
                self.assertEqual(f["actual"], f["threshold"] + 1)
                self.assertEqual(f["allowed"], f["threshold"])

    def test_same_file_components_and_overloaded_methods_counted_separately(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            init_collectors = make_collectors(
                frontend=make_frontend_payload(
                    use_state={
                        "clients/admin-web/src/Views.tsx#Alpha": 10,
                        "clients/admin-web/src/Views.tsx#Beta": 6,
                    }
                ),
                java=make_java_payload(
                    method_lines={
                        "market-case/src/main/java/OrderCases.java#OrderCases.place(String)": 75,
                        "market-case/src/main/java/OrderCases.java#OrderCases.place(String, int)": 80,
                    }
                ),
            )
            self.assertEqual(run_cli_inproc(["--root", str(root), "--init"], collectors=init_collectors)[0], 0)

            # Beta newly exceeds 8; place(String) shrinks 75->70; place(String, int) worsens 80->81.
            next_collectors = make_collectors(
                frontend=make_frontend_payload(
                    use_state={
                        "clients/admin-web/src/Views.tsx#Alpha": 10,
                        "clients/admin-web/src/Views.tsx#Beta": 9,
                    }
                ),
                java=make_java_payload(
                    method_lines={
                        "market-case/src/main/java/OrderCases.java#OrderCases.place(String)": 70,
                        "market-case/src/main/java/OrderCases.java#OrderCases.place(String, int)": 81,
                    }
                ),
            )
            code, out, _ = run_cli_inproc(["--root", str(root)], collectors=next_collectors)
            self.assertEqual(code, 1)
            self.assertIn("metric=frontend_component_use_state target=clients/admin-web/src/Views.tsx#Beta actual=9 allowed=8", out)
            self.assertIn(
                "metric=java_method_lines target=market-case/src/main/java/OrderCases.java#OrderCases.place(String, int) actual=81 allowed=80",
                out,
            )
            self.assertNotIn("Alpha", out)

    def test_init_refuses_overwrite_and_default_check_is_read_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            baseline_file = root / "tools/readability-ratchet.json"
            initial = make_collectors(
                frontend=make_frontend_payload(
                    file_lines={"clients/admin-web/src/Big.tsx": 520, "clients/admin-web/src/Small.tsx": 100}
                )
            )
            code, _, _ = run_cli_inproc(["--root", str(root), "--init"], collectors=initial)
            self.assertEqual(code, 0)
            original_bytes = baseline_file.read_bytes()
            self.assertNotIn(b"\r\n", original_bytes)

            # Second --init must refuse overwrite even if metrics worsened.
            worse = make_collectors(
                frontend=make_frontend_payload(file_lines={"clients/admin-web/src/Big.tsx": 600})
            )
            code2, _, err2 = run_cli_inproc(["--root", str(root), "--init"], collectors=worse)
            self.assertEqual(code2, 1)
            self.assertIn("already exists", err2)
            self.assertEqual(baseline_file.read_bytes(), original_bytes)

            # Default check when improved must PASS and NEVER modify baseline.
            improved = make_collectors(
                frontend=make_frontend_payload(file_lines={"clients/admin-web/src/Big.tsx": 470})
            )
            code3, out3, _ = run_cli_inproc(["--root", str(root)], collectors=improved)
            self.assertEqual(code3, 0, out3)
            self.assertIn("--shrink", out3)
            self.assertEqual(baseline_file.read_bytes(), original_bytes)

            # Exact ceiling boundary (520 == 520) passes; 521 fails.
            at_ceiling = make_collectors(
                frontend=make_frontend_payload(file_lines={"clients/admin-web/src/Big.tsx": 520})
            )
            self.assertEqual(run_cli_inproc(["--root", str(root)], collectors=at_ceiling)[0], 0)
            over_ceiling = make_collectors(
                frontend=make_frontend_payload(file_lines={"clients/admin-web/src/Big.tsx": 521})
            )
            self.assertEqual(run_cli_inproc(["--root", str(root)], collectors=over_ceiling)[0], 1)

    def test_shrink_tightens_removes_compliant_and_deleted_and_rejects_bad_changes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            baseline_file = root / "tools/readability-ratchet.json"
            init_c = make_collectors(
                frontend=make_frontend_payload(
                    file_lines={
                        "clients/admin-web/src/KeepSame.tsx": 500,
                        "clients/admin-web/src/Tighten.tsx": 530,
                        "clients/admin-web/src/FixAll.tsx": 490,
                        "clients/admin-web/src/DeleteMe.tsx": 480,
                    },
                ),
                java=make_java_payload(
                    business_map={
                        "market-case/src/main/java/Legacy.java#Legacy.a()": 3,
                        "market-case/src/main/java/Legacy.java#Legacy.b()": 2,
                    }
                ),
            )
            self.assertEqual(run_cli_inproc(["--root", str(root), "--init"], collectors=init_c)[0], 0)
            before_reject = baseline_file.read_bytes()

            # Mixed: Tighten improved, BUT KeepSame worsened -> --shrink MUST reject and NOT modify file.
            mixed_regress = make_collectors(
                frontend=make_frontend_payload(
                    file_lines={
                        "clients/admin-web/src/KeepSame.tsx": 501,
                        "clients/admin-web/src/Tighten.tsx": 460,
                    }
                ),
                java=make_java_payload(
                    business_map={"market-case/src/main/java/Legacy.java#Legacy.a()": 1}
                ),
            )
            code_bad, out_bad, _ = run_cli_inproc(["--root", str(root), "--shrink"], collectors=mixed_regress)
            self.assertEqual(code_bad, 1)
            self.assertIn("REGRESSION", out_bad)
            self.assertEqual(baseline_file.read_bytes(), before_reject)

            # Mixed: Tighten improved, BUT brand new violation introduced -> --shrink MUST reject atomically.
            mixed_new = make_collectors(
                frontend=make_frontend_payload(
                    file_lines={
                        "clients/admin-web/src/KeepSame.tsx": 500,
                        "clients/admin-web/src/Tighten.tsx": 460,
                        "clients/admin-web/src/BrandNew.tsx": 451,
                    }
                ),
                java=make_java_payload(
                    business_map={"market-case/src/main/java/Legacy.java#Legacy.a()": 1}
                ),
            )
            code_new, out_new, _ = run_cli_inproc(["--root", str(root), "--shrink"], collectors=mixed_new)
            self.assertEqual(code_new, 1)
            self.assertIn("NEW_VIOLATION", out_new)
            self.assertEqual(baseline_file.read_bytes(), before_reject)

            # Valid shrink: Tighten 530->470, FixAll 490->450 (compliant->removed), DeleteMe absent (removed),
            # Legacy.a 3->1, Legacy.b 2->0 (compliant->removed), KeepSame unchanged 500.
            good_shrink = make_collectors(
                frontend=make_frontend_payload(
                    file_lines={
                        "clients/admin-web/src/KeepSame.tsx": 500,
                        "clients/admin-web/src/Tighten.tsx": 470,
                        "clients/admin-web/src/FixAll.tsx": 450,
                    }
                ),
                java=make_java_payload(
                    business_map={
                        "market-case/src/main/java/Legacy.java#Legacy.a()": 1,
                        "market-case/src/main/java/Legacy.java#Legacy.b()": 0,
                    }
                ),
            )
            code_ok, out_ok, _ = run_cli_inproc(["--root", str(root), "--shrink"], collectors=good_shrink)
            self.assertEqual(code_ok, 0, out_ok)
            self.assertIn("tightened", out_ok)
            self.assertIn("removed_compliant", out_ok)
            self.assertIn("removed_deleted", out_ok)

            shrunk = json.loads(baseline_file.read_text(encoding="utf-8"))
            self.assertEqual(
                shrunk["metrics"]["frontend_file_lines"],
                {
                    "clients/admin-web/src/KeepSame.tsx": 500,
                    "clients/admin-web/src/Tighten.tsx": 470,
                },
            )
            self.assertEqual(
                shrunk["metrics"]["java_business_map"],
                {"market-case/src/main/java/Legacy.java#Legacy.a()": 1},
            )

            # Second --shrink is a clean no-op.
            report_noop = ratchet.run_ratchet(root=root, mode="shrink", collectors=good_shrink)
            self.assertTrue(report_noop.ok)
            self.assertFalse(report_noop.baseline_written)
            self.assertEqual(report_noop.shrinkable, ())

    def test_wave4_strict_mode(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            clean = make_collectors(
                frontend=make_frontend_payload(file_lines={"clients/admin-web/src/App.tsx": 450}),
                java=make_java_payload(method_lines={"market-case/src/main/java/A.java#A.run()": 65}),
            )
            # Clean repo with no baseline file passes --strict.
            self.assertEqual(run_cli_inproc(["--root", str(root), "--strict"], collectors=clean)[0], 0)

            # Clean repo with an empty (0-entry) baseline passes --strict.
            self.assertEqual(run_cli_inproc(["--root", str(root), "--init"], collectors=clean)[0], 0)
            self.assertEqual(run_cli_inproc(["--root", str(root), "--strict"], collectors=clean)[0], 0)

            # Any measurement over threshold fails --strict.
            dirty = make_collectors(
                java=make_java_payload(magic_string={"market-case/src/main/java/A.java#A.run()": 1})
            )
            code_dirty, out_dirty, _ = run_cli_inproc(["--root", str(root), "--strict"], collectors=dirty)
            self.assertEqual(code_dirty, 1)
            self.assertIn("STRICT_VIOLATION", out_dirty)
            self.assertIn("metric=java_magic_string", out_dirty)

            # Non-empty stale baseline fails --strict even when code is clean.
            baseline_file = root / "tools/readability-ratchet.json"
            stale = json.loads(baseline_file.read_text(encoding="utf-8"))
            stale["metrics"]["java_magic_string"]["market-case/src/main/java/A.java#A.run()"] = 2
            baseline_file.write_text(json.dumps(stale, indent=2) + "\n", encoding="utf-8")
            code_stale, out_stale, _ = run_cli_inproc(["--root", str(root), "--strict"], collectors=clean)
            self.assertEqual(code_stale, 1)
            self.assertIn("STRICT_BASELINE_NOT_EMPTY", out_stale)

            # --strict cannot be combined with --base-ref or --allow-initial-baseline.
            code_combo, _, err_combo = run_cli_inproc(
                ["--root", str(root), "--strict", "--base-ref", "HEAD"], collectors=clean
            )
            self.assertEqual(code_combo, 1)
            self.assertIn("cannot be combined", err_combo)

    def test_baseline_schema_tampering_rejected(self) -> None:
        valid = ratchet.build_initial_baseline(
            {
                **make_frontend_payload(file_lines={"clients/admin-web/src/Big.tsx": 500}),
                **make_java_payload(),
            }
        ).to_json_dict()

        bad_cases: list[tuple[str, object]] = [
            ("wrong_version", {**valid, "schemaVersion": 2}),
            ("bool_version", {**valid, "schemaVersion": True}),
            ("extra_top_key", {**valid, "extra": 1}),
            (
                "tampered_threshold",
                {**valid, "thresholds": {**ratchet.THRESHOLDS, "frontend_file_lines": 600}},
            ),
            (
                "ceiling_at_threshold",
                {
                    **valid,
                    "metrics": {
                        **valid["metrics"],  # type: ignore[dict-item]
                        "frontend_file_lines": {"clients/admin-web/src/Big.tsx": 450},
                    },
                },
            ),
            (
                "ceiling_bool",
                {
                    **valid,
                    "metrics": {
                        **valid["metrics"],  # type: ignore[dict-item]
                        "java_business_map": {"market-case/src/main/java/A.java#A.m()": True},
                    },
                },
            ),
            (
                "windows_backslash_key",
                {
                    **valid,
                    "metrics": {
                        **valid["metrics"],  # type: ignore[dict-item]
                        "frontend_file_lines": {r"clients\admin-web\src\Big.tsx": 500},
                    },
                },
            ),
        ]
        for label, payload in bad_cases:
            with self.subTest(label=label):
                with self.assertRaises(ratchet.BaselineError):
                    ratchet.parse_baseline(payload, source=label)

        # Duplicate JSON keys and NaN must also fail.
        with self.assertRaises(ratchet.BaselineError):
            ratchet.load_baseline_text('{"schemaVersion": 1, "schemaVersion": 1}', source="dup")
        with self.assertRaises(ratchet.BaselineError):
            ratchet.load_baseline_text('{"schemaVersion": NaN}', source="nan")

    def test_collector_failure_modes_report_errors_never_silent_empty(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            baseline_file = root / "tools/readability-ratchet.json"

            # 1. Missing collector modules in custom --collector-dir.
            empty_dir = root / "empty_collectors"
            empty_dir.mkdir()
            code_miss, _, err_miss = run_cli_inproc(
                ["--root", str(root), "--strict", "--collector-dir", str(empty_dir)]
            )
            self.assertEqual(code_miss, 1)
            self.assertIn("CollectorError", err_miss)
            self.assertIn("not found", err_miss)

            # 1b. Collector with syntax error or missing collect() callable.
            bad_syntax_dir = root / "bad_syntax_collectors"
            bad_syntax_dir.mkdir()
            (bad_syntax_dir / "readability_frontend.py").write_text("def collect(:\n", encoding="utf-8")
            (bad_syntax_dir / "readability_java.py").write_text("def collect(root): return {}\n", encoding="utf-8")
            code_syn, _, err_syn = run_cli_inproc(
                ["--root", str(root), "--strict", "--collector-dir", str(bad_syntax_dir)]
            )
            self.assertEqual(code_syn, 1)
            self.assertIn("Failed to import collector", err_syn)

            no_fn_dir = root / "no_fn_collectors"
            no_fn_dir.mkdir()
            (no_fn_dir / "readability_frontend.py").write_text("VALUE = 1\n", encoding="utf-8")
            (no_fn_dir / "readability_java.py").write_text("VALUE = 1\n", encoding="utf-8")
            code_nofn, _, err_nofn = run_cli_inproc(
                ["--root", str(root), "--strict", "--collector-dir", str(no_fn_dir)]
            )
            self.assertEqual(code_nofn, 1)
            self.assertIn("callable `collect", err_nofn)

            # 1c. Missing baseline file in default check and --shrink modes.
            code_nobase, _, err_nobase = run_cli_inproc(
                ["--root", str(root)], collectors=make_collectors()
            )
            self.assertEqual(code_nobase, 1)
            self.assertIn("Baseline file not found", err_nobase)
            code_noshrink, _, err_noshrink = run_cli_inproc(
                ["--root", str(root), "--shrink"], collectors=make_collectors()
            )
            self.assertEqual(code_noshrink, 1)
            self.assertIn("Cannot run `--shrink`", err_noshrink)

            # 2. Collector raising RuntimeError during --init must fail and NOT create baseline.
            def boom(_root: pathlib.Path) -> dict[str, dict[str, int]]:
                raise RuntimeError("javac scan crashed")

            code_boom, _, err_boom = run_cli_inproc(
                ["--root", str(root), "--init"],
                collectors={"frontend": lambda _r: make_frontend_payload(), "java": boom},
            )
            self.assertEqual(code_boom, 1)
            self.assertIn("javac scan crashed", err_boom)
            self.assertFalse(baseline_file.exists())

            # 3. Contract violations from collector return payloads.
            bad_java_payloads: list[tuple[str, object]] = [
                ("returns_none", None),
                ("returns_empty_dict", {}),
                ("omits_metric", {"java_method_lines": {}, "java_control_depth": {}, "java_business_map": {}}),
                ("unknown_metric", {**make_java_payload(), "java_extra": {}}),
                ("cross_collector_metric", {**make_java_payload(), "frontend_file_lines": {}}),
                ("non_dict_inner", {**make_java_payload(), "java_method_lines": []}),
                ("negative_value", make_java_payload(method_lines={"market-case/A.java#A.m()": -1})),
                ("bool_value", make_java_payload(business_map={"market-case/A.java#A.m()": True})),  # type: ignore[dict-item]
                ("float_value", make_java_payload(method_lines={"market-case/A.java#A.m()": 10.5})),  # type: ignore[dict-item]
                ("backslash_key", make_java_payload(method_lines={r"market-case\A.java#A.m()": 10})),
                ("absolute_key", make_java_payload(method_lines={"/market-case/A.java#A.m()": 10})),
                ("dotdot_key", make_java_payload(method_lines={"market-case/../A.java#A.m()": 10})),
                ("empty_symbol", make_java_payload(method_lines={"market-case/A.java#": 10})),
            ]
            for label, bad_payload in bad_java_payloads:
                with self.subTest(label=label):
                    with self.assertRaises(ratchet.CollectorError):
                        ratchet.collect_metrics(
                            root,
                            collectors={
                                "frontend": lambda _r: make_frontend_payload(),
                                "java": lambda _r, p=bad_payload: p,  # type: ignore[misc]
                            },
                        )


class TrustedBaselineGitTests(unittest.TestCase):
    def _init_git_repo(self, root: pathlib.Path) -> None:
        run_git(root, "init", "-b", "main")
        src_file = root / "clients/admin-web/src/Legacy.tsx"
        src_file.parent.mkdir(parents=True, exist_ok=True)
        src_file.write_text("// legacy file\n", encoding="utf-8")
        run_git(root, "add", ".")
        run_git(root, "commit", "-m", "chore: initial repo without baseline")

    def test_initial_landing_vs_post_landing_anti_expansion_with_real_git(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            self._init_git_repo(root)
            base_without_baseline = run_git(root, "rev-parse", "HEAD")

            legacy_measured = make_collectors(
                frontend=make_frontend_payload(file_lines={"clients/admin-web/src/Legacy.tsx": 500})
            )
            # Generate exact-fit initial baseline in working tree.
            self.assertEqual(run_cli_inproc(["--root", str(root), "--init"], collectors=legacy_measured)[0], 0)

            # 1) Without --allow-initial-baseline: missing baseline at base-ref MUST fail.
            code_no_flag, _, err_no_flag = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_without_baseline],
                collectors=legacy_measured,
            )
            self.assertEqual(code_no_flag, 1)
            self.assertIn("--allow-initial-baseline", err_no_flag)

            # 2) With --allow-initial-baseline and exact-fit (no touched baselined file): PASSES.
            code_init_ok, out_init_ok, _ = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_without_baseline, "--allow-initial-baseline"],
                collectors=legacy_measured,
            )
            self.assertEqual(code_init_ok, 0, out_init_ok)
            self.assertIn("initial-landing:", out_init_ok)

            # 3) Initial landing with padded ceiling (520 > actual 500) MUST FAIL.
            baseline_file = root / "tools/readability-ratchet.json"
            exact_text = baseline_file.read_text(encoding="utf-8")
            padded = json.loads(exact_text)
            padded["metrics"]["frontend_file_lines"]["clients/admin-web/src/Legacy.tsx"] = 520
            baseline_file.write_text(json.dumps(padded, indent=2) + "\n", encoding="utf-8")
            code_pad, out_pad, _ = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_without_baseline, "--allow-initial-baseline"],
                collectors=legacy_measured,
            )
            self.assertEqual(code_pad, 1)
            self.assertIn("INITIAL_BASELINE_PADDED_CEILING", out_pad)

            # 3b) Initial landing with extra/phantom key MUST FAIL.
            phantom = json.loads(exact_text)
            phantom["metrics"]["frontend_file_lines"]["clients/admin-web/src/Ghost.tsx"] = 500
            baseline_file.write_text(json.dumps(phantom, indent=2) + "\n", encoding="utf-8")
            code_ghost, out_ghost, _ = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_without_baseline, "--allow-initial-baseline"],
                collectors=legacy_measured,
            )
            self.assertEqual(code_ghost, 1)
            self.assertIn("INITIAL_BASELINE_EXTRA_KEY", out_ghost)

            # 4) Initial landing that ALSO edits the baselined file in the same PR MUST FAIL.
            baseline_file.write_text(exact_text, encoding="utf-8")
            legacy_file = root / "clients/admin-web/src/Legacy.tsx"
            legacy_file.write_text("// bloated in initial PR\n", encoding="utf-8")
            code_touched, out_touched, _ = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_without_baseline, "--allow-initial-baseline"],
                collectors=legacy_measured,
            )
            self.assertEqual(code_touched, 1)
            self.assertIn("INITIAL_BASELINE_TOUCHED_TARGET", out_touched)

            # Restore Legacy.tsx and commit initial baseline onto `main`.
            run_git(root, "checkout", "--", "clients/admin-web/src/Legacy.tsx")
            run_git(root, "add", "tools/readability-ratchet.json")
            run_git(root, "commit", "-m", "chore: land initial readability baseline")
            base_with_baseline = run_git(root, "rev-parse", "HEAD")

            # 5) Post-landing PR: simultaneously worsen code (500->540) + raise baseline ceiling (500->540)
            #    AND add new violating file (New.tsx=480) + add it to baseline.
            #    Must FAIL EVEN IF --allow-initial-baseline is passed!
            tampered = json.loads(baseline_file.read_text(encoding="utf-8"))
            tampered["metrics"]["frontend_file_lines"]["clients/admin-web/src/Legacy.tsx"] = 540
            tampered["metrics"]["frontend_file_lines"]["clients/admin-web/src/New.tsx"] = 480
            baseline_file.write_text(json.dumps(tampered, indent=2) + "\n", encoding="utf-8")
            sneaky_measured = make_collectors(
                frontend=make_frontend_payload(
                    file_lines={
                        "clients/admin-web/src/Legacy.tsx": 540,
                        "clients/admin-web/src/New.tsx": 480,
                    }
                )
            )
            code_sneaky, out_sneaky, _ = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_with_baseline, "--allow-initial-baseline"],
                collectors=sneaky_measured,
            )
            self.assertEqual(code_sneaky, 1)
            self.assertIn("BASELINE_RAISED_CEILING", out_sneaky)
            self.assertIn("BASELINE_ADDED_KEY", out_sneaky)
            self.assertIn("REGRESSION", out_sneaky)
            self.assertIn("NEW_VIOLATION", out_sneaky)

            # 6) Pre-emptive baseline expansion (code unchanged at 500, baseline raised to 510) MUST FAIL.
            preemptive = json.loads(exact_text)
            preemptive["metrics"]["frontend_file_lines"]["clients/admin-web/src/Legacy.tsx"] = 510
            baseline_file.write_text(json.dumps(preemptive, indent=2) + "\n", encoding="utf-8")
            code_pre, out_pre, _ = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_with_baseline],
                collectors=legacy_measured,
            )
            self.assertEqual(code_pre, 1)
            self.assertIn("BASELINE_RAISED_CEILING", out_pre)

            # 7) --shrink with --base-ref rejects a locally hand-expanded baseline.
            code_shrink_exp, out_shrink_exp, _ = run_cli_inproc(
                ["--root", str(root), "--shrink", "--base-ref", base_with_baseline],
                collectors=legacy_measured,
            )
            self.assertEqual(code_shrink_exp, 1)
            self.assertIn("BASELINE_RAISED_CEILING", out_shrink_exp)

            # 8) Legitimate shrink (code 500->470 + baseline 500->470) PASSES against base_with_baseline.
            baseline_file.write_text(exact_text, encoding="utf-8")
            improved = make_collectors(
                frontend=make_frontend_payload(file_lines={"clients/admin-web/src/Legacy.tsx": 470})
            )
            self.assertEqual(run_cli_inproc(["--root", str(root), "--shrink"], collectors=improved)[0], 0)
            code_shrunk_ok, out_shrunk_ok, _ = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_with_baseline],
                collectors=improved,
            )
            self.assertEqual(code_shrunk_ok, 0, out_shrunk_ok)

            # 8b) Over-eager shrink (baseline lowered to 460 while code is still 470) MUST FAIL.
            over_shrunk = json.loads(baseline_file.read_text(encoding="utf-8"))
            over_shrunk["metrics"]["frontend_file_lines"]["clients/admin-web/src/Legacy.tsx"] = 460
            baseline_file.write_text(json.dumps(over_shrunk, indent=2) + "\n", encoding="utf-8")
            code_over, out_over, _ = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_with_baseline],
                collectors=improved,
            )
            self.assertEqual(code_over, 1)
            self.assertIn("REGRESSION", out_over)

            # 8c) Deleting baseline file in normal check mode when base has baseline MUST FAIL.
            baseline_file.unlink()
            code_del, _, err_del = run_cli_inproc(
                ["--root", str(root), "--base-ref", base_with_baseline],
                collectors=improved,
            )
            self.assertEqual(code_del, 1)
            self.assertIn("Baseline file not found", err_del)
            baseline_file.write_text(exact_text, encoding="utf-8")

            # 9) Invalid git ref MUST ALWAYS FAIL (never treated as initial landing).
            code_bad_ref, _, err_bad_ref = run_cli_inproc(
                ["--root", str(root), "--base-ref", "refs/heads/does-not-exist", "--allow-initial-baseline"],
                collectors=improved,
            )
            self.assertEqual(code_bad_ref, 1)
            self.assertIn("TrustedBaseError", err_bad_ref)

    def test_base_baseline_file_comparison_and_init_guard(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            trusted_path = root / "trusted.json"
            cand_path = root / "tools/readability-ratchet.json"

            base_c = make_collectors(
                java=make_java_payload(control_depth={"market-case/A.java#A.f()": 6})
            )
            self.assertEqual(
                run_cli_inproc(["--root", str(root), "--baseline", str(trusted_path), "--init"], collectors=base_c)[0],
                0,
            )
            # Refuses --init when trusted baseline already exists.
            code_init_blocked, _, err_init = run_cli_inproc(
                ["--root", str(root), "--base-baseline", str(trusted_path), "--init"],
                collectors=base_c,
            )
            self.assertEqual(code_init_blocked, 1)
            self.assertIn("already exists", err_init)

            # Candidate raises ceiling 6 -> 7 while trusted has 6 -> FAIL.
            worse_c = make_collectors(
                java=make_java_payload(control_depth={"market-case/A.java#A.f()": 7})
            )
            self.assertEqual(run_cli_inproc(["--root", str(root), "--init"], collectors=worse_c)[0], 0)
            code_exp, out_exp, _ = run_cli_inproc(
                ["--root", str(root), "--base-baseline", str(trusted_path)],
                collectors=worse_c,
            )
            self.assertEqual(code_exp, 1)
            self.assertIn("BASELINE_RAISED_CEILING", out_exp)
            self.assertIn("REGRESSION", out_exp)


class SubprocessCliEndToEndTests(unittest.TestCase):
    def _write_fixture_collectors(self, cdir: pathlib.Path, fe_lines: int, java_lines: int, crash_java: bool = False) -> None:
        cdir.mkdir(parents=True, exist_ok=True)
        (cdir / "readability_frontend.py").write_text(
            "def collect(root):\n"
            "    return {\n"
            f"        'frontend_file_lines': {{'clients/admin-web/src/Page.tsx': {fe_lines}}},\n"
            "        'frontend_component_use_state': {},\n"
            "        'mini_app_wxss_lines': {},\n"
            "    }\n",
            encoding="utf-8",
        )
        if crash_java:
            (cdir / "readability_java.py").write_text(
                "def collect(root):\n    raise RuntimeError('simulated java parser failure')\n",
                encoding="utf-8",
            )
        else:
            (cdir / "readability_java.py").write_text(
                "def collect(root):\n"
                "    return {\n"
                f"        'java_method_lines': {{'market-case/src/main/java/X.java#X.run()': {java_lines}}},\n"
                "        'java_control_depth': {},\n"
                "        'java_business_map': {},\n"
                "        'java_magic_string': {},\n"
                "    }\n",
                encoding="utf-8",
            )

    def _exec_cli(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(SCRIPT_PATH), *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

    def test_cli_help_and_full_lifecycle_via_subprocess(self) -> None:
        help_res = self._exec_cli("--help")
        self.assertEqual(help_res.returncode, 0, help_res.stderr)
        self.assertIn("--shrink", help_res.stdout)
        self.assertIn("--base-ref", help_res.stdout)
        self.assertIn("--strict", help_res.stdout)

        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            cdir = root / "collectors"
            self._write_fixture_collectors(cdir, fe_lines=480, java_lines=70)

            res_init = self._exec_cli("--root", str(root), "--collector-dir", str(cdir), "--init")
            self.assertEqual(res_init.returncode, 0, res_init.stderr)

            res_check = self._exec_cli("--root", str(root), "--collector-dir", str(cdir), "--json")
            self.assertEqual(res_check.returncode, 0, res_check.stderr)
            payload = json.loads(res_check.stdout)
            self.assertTrue(payload["ok"])
            self.assertEqual(payload["summary"]["metrics"]["frontend_file_lines"]["baseline_entries"], 1)

            # Worsen java_method_lines 70 -> 72 -> exit 1 with exact output.
            self._write_fixture_collectors(cdir, fe_lines=480, java_lines=72)
            res_fail = self._exec_cli("--root", str(root), "--collector-dir", str(cdir))
            self.assertEqual(res_fail.returncode, 1)
            self.assertIn("metric=java_method_lines", res_fail.stdout)
            self.assertIn("actual=72 allowed=70", res_fail.stdout)

            # Improve both below thresholds -> --shrink clears all entries -> --strict passes!
            self._write_fixture_collectors(cdir, fe_lines=400, java_lines=50)
            res_shrink = self._exec_cli("--root", str(root), "--collector-dir", str(cdir), "--shrink")
            self.assertEqual(res_shrink.returncode, 0, res_shrink.stderr)

            res_strict = self._exec_cli("--root", str(root), "--collector-dir", str(cdir), "--strict")
            self.assertEqual(res_strict.returncode, 0, res_strict.stdout + res_strict.stderr)

            # Collector crash must exit 1 with explicit error on stderr.
            self._write_fixture_collectors(cdir, fe_lines=400, java_lines=50, crash_java=True)
            res_crash = self._exec_cli("--root", str(root), "--collector-dir", str(cdir), "--strict")
            self.assertEqual(res_crash.returncode, 1)
            self.assertIn("simulated java parser failure", res_crash.stderr)


if __name__ == "__main__":
    unittest.main()
