#!/usr/bin/env python3
"""Unit and integration tests for tools/readability_frontend.py."""
from __future__ import annotations

import pathlib
import shutil
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import readability_frontend as rf  # noqa: E402


def _write_bytes(base: pathlib.Path, rel_path: str, content: bytes) -> pathlib.Path:
    target = base / rel_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    return target


def _write_text(base: pathlib.Path, rel_path: str, content: str) -> pathlib.Path:
    return _write_bytes(base, rel_path, content.encode("utf-8"))


class ReadabilityFrontendTests(unittest.TestCase):
    def test_line_counting_semantics_lf_crlf_trailing_newline_and_empty(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            cases = {
                "clients/admin-web/src/empty.ts": (b"", 0),
                "clients/admin-web/src/one_no_nl.ts": (b"export const a = 1;", 1),
                "clients/admin-web/src/one_lf.ts": (b"export const a = 1;\n", 1),
                "clients/admin-web/src/one_crlf.ts": (b"export const a = 1;\r\n", 1),
                "clients/admin-web/src/multi_lf_nl.ts": (b"export const a = 1;\nexport const b = 2;\nexport const c = 3;\n", 3),
                "clients/admin-web/src/multi_lf_no_nl.ts": (b"export const a = 1;\nexport const b = 2;\nexport const c = 3;", 3),
                "clients/admin-web/src/multi_crlf_nl.ts": (b"export const a = 1;\r\nexport const b = 2;\r\nexport const c = 3;\r\n", 3),
                "clients/admin-web/src/multi_crlf_no_nl.ts": (b"export const a = 1;\r\nexport const b = 2;\r\nexport const c = 3;", 3),
                "clients/admin-web/src/trailing_blank_lf.css": (b".a { color: red; }\n\n", 2),
                "clients/admin-web/src/trailing_blank_crlf.css": (b".a { color: red; }\r\n\r\n", 2),
                "clients/admin-web/src/only_lf.css": (b"\n", 1),
                "clients/admin-web/src/only_crlf.css": (b"\r\n", 1),
                "clients/admin-web/src/mixed_endings.css": (b".a {}\r\n.b {}\n.c {}", 3),
                "clients/mini-program/app.wxss": (b".page {\r\n  color: #333;\r\n}\r\n", 3),
            }
            for rel_path, (raw, _) in cases.items():
                _write_bytes(root, rel_path, raw)

            result = rf.collect(root)
            self.assertEqual(set(result.keys()), set(rf.EXPECTED_METRICS))
            for rel_path, (_, expected) in cases.items():
                self.assertEqual(
                    result["frontend_file_lines"][rel_path],
                    expected,
                    msg=f"line count mismatch for {rel_path}",
                )
            # app.wxss must appear in BOTH frontend_file_lines and mini_app_wxss_lines.
            self.assertEqual(
                result["mini_app_wxss_lines"],
                {"clients/mini-program/app.wxss": 3},
            )

    def test_generated_and_build_directories_excluded_with_positive_and_negative_cases(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            # Positive exclusions (must NOT be counted)
            _write_text(root, "clients/admin-web/src/generated/contracts.ts", "export const X = 1;\n")
            _write_text(root, "clients/admin-web/src/nested/generated/api.ts", "export const Y = 2;\n")
            _write_text(root, "clients/mini-program/generated/commands.js", "module.exports = {};\n")
            _write_text(root, "clients/mini-program/generated/app.wxss", ".ignored {}\n")
            _write_text(root, "clients/admin-web/node_modules/fake-pkg/index.js", "module.exports = 1;\n")
            _write_text(root, "clients/admin-web/dist/assets/index.js", "console.log(1);\n")
            _write_text(root, "clients/mini-program/miniprogram_npm/pkg/index.js", "module.exports = 1;\n")
            _write_text(root, "clients/admin-web/README.md", "# Docs\n")
            _write_text(root, "clients/admin-web/package.json", "{}\n")

            # Negative exclusions (handwritten files that MUST be counted)
            _write_text(root, "clients/admin-web/src/domain/generatedSummary.ts", "export const ok = true;\n")
            _write_text(root, "clients/admin-web/src/styles.css", "body { margin: 0; }\n")
            _write_text(root, "clients/mini-program/app.wxss", ".root { padding: 8rpx; }\n.btn {}\n")
            _write_text(root, "clients/mini-program/pages/home/index.wxss", ".home {}\n")
            _write_text(root, "clients/mini-program/pages/home/index.wxml", "<view>hi</view>\n")
            _write_text(root, "clients/mini-program/app.js", "App({});\n")

            result = rf.collect(root)
            self.assertEqual(
                result["frontend_file_lines"],
                {
                    "clients/admin-web/src/domain/generatedSummary.ts": 1,
                    "clients/admin-web/src/styles.css": 1,
                    "clients/mini-program/app.js": 1,
                    "clients/mini-program/app.wxss": 2,
                    "clients/mini-program/pages/home/index.wxml": 1,
                    "clients/mini-program/pages/home/index.wxss": 1,
                },
            )
            self.assertEqual(
                result["mini_app_wxss_lines"],
                {"clients/mini-program/app.wxss": 2},
            )

    def test_component_use_state_aliases_subcomponents_hoc_shadowing_and_hooks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _write_text(
                root,
                "clients/admin-web/src/pages/Multi.tsx",
                """\
import React, { useState as useLocalState } from "react";
import * as R from "react";

function SiblingA() {
  const [a] = useLocalState(0);
  const [b] = React.useState(1);
  const [c] = R["useState"](2);
  return <div>{a}{b}{c}</div>;
}

export function Parent() {
  const [outer] = useLocalState("x");
  const { useState: destructuredState } = R;
  const [outer2] = destructuredState("y");

  function Child() {
    const [inner] = React.useState(false);
    return <span>{String(inner)}</span>;
  }

  const InlineChild = () => {
    const [k1] = R.useState(1);
    const [k2] = R.useState(2);
    return <p>{k1}{k2}</p>;
  };

  return (
    <section>
      {outer}{outer2}
      <SiblingA />
      <Child />
      <InlineChild />
    </section>
  );
}

export const MemoCard = React.memo(function MemoCard() {
  const [open] = useLocalState(false);
  return <div>{String(open)}</div>;
});

export const StatelessBadge = () => <span>ok</span>;
""",
            )
            _write_text(
                root,
                "clients/admin-web/src/pages/AmbientAndNegative.tsx",
                """\
import { useState as fakeState } from "./fake-hooks";
import FakeReact from "./fake-react";
import { useReducer as useState } from "react";

export function AmbientReactComp() {
  // Global React.useState without explicit import (valid under react-jsx)
  const [v] = React.useState(0);
  // Not React useState:
  fakeState(1);
  FakeReact.useState(2);
  useState((s: number) => s, 0);
  // Comment useState(99) and string "React.useState(99)" must be ignored.
  return <div>{v}</div>;
}

export function ShadowedComp({ React }: { React: { useState: (n: number) => [number] } }) {
  const [v] = React.useState(1);
  return <div>{v}</div>;
}

export function useCustomHook() {
  const [x] = React.useState(0);
  return x;
}
""",
            )
            _write_text(
                root,
                "clients/admin-web/src/pages/fake-hooks.ts",
                "export function useState<T>(v: T) { return [v]; }\n",
            )
            _write_text(
                root,
                "clients/admin-web/src/pages/fake-react.ts",
                "export default { useState<T>(v: T) { return [v]; } };\n",
            )
            _write_text(
                root,
                "clients/admin-web/src/hooks/useSample.ts",
                """\
import { useState } from "react";
export default function useSample() {
  const [v] = useState(0);
  return v;
}
""",
            )

            result = rf.collect(root)
            self.assertEqual(
                result["frontend_component_use_state"],
                {
                    "clients/admin-web/src/pages/AmbientAndNegative.tsx#AmbientReactComp": 1,
                    "clients/admin-web/src/pages/AmbientAndNegative.tsx#ShadowedComp": 0,
                    "clients/admin-web/src/pages/Multi.tsx#MemoCard": 1,
                    "clients/admin-web/src/pages/Multi.tsx#Parent": 2,
                    "clients/admin-web/src/pages/Multi.tsx#Parent.Child": 1,
                    "clients/admin-web/src/pages/Multi.tsx#Parent.InlineChild": 2,
                    "clients/admin-web/src/pages/Multi.tsx#SiblingA": 3,
                    "clients/admin-web/src/pages/Multi.tsx#StatelessBadge": 0,
                },
            )

    def test_runtime_separation_and_explicit_failures(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _write_text(
                root,
                "clients/admin-web/src/App.tsx",
                'import { useState } from "react";\nexport function App() { const [n] = useState(0); return <div>{n}</div>; }\n',
            )

            # 1. Fixture outside repo (no node_modules under root) succeeds using repo runtime.
            ok = rf.collect(root)
            self.assertEqual(ok["frontend_component_use_state"], {"clients/admin-web/src/App.tsx#App": 1})

            # 2. Missing TypeScript AST dependency fails explicitly (never returns empty dict).
            with self.assertRaises(rf.ReadabilityCollectionError) as ctx:
                rf.collect(root, env_overrides={"FE_READABILITY_TYPESCRIPT": "__missing_ts_dep__"})
            self.assertIn("TypeScript AST runtime dependency missing", str(ctx.exception))

            # 3. Collector script relocated outside node_modules fails explicitly on missing dependency.
            with tempfile.TemporaryDirectory() as isolated_runtime:
                copied_script = pathlib.Path(isolated_runtime) / "collect-readability.mjs"
                shutil.copy2(rf.DEFAULT_COLLECTOR_SCRIPT, copied_script)
                with self.assertRaises(rf.ReadabilityCollectionError) as ctx_iso:
                    rf.collect(root, collector_script=copied_script)
                self.assertIn("TypeScript AST runtime dependency missing", str(ctx_iso.exception))

            # 4. Missing Node executable fails explicitly.
            with self.assertRaises(rf.ReadabilityCollectionError):
                rf.collect(root, node_executable="__nonexistent_node_binary__")

    def test_explicit_failure_on_missing_clients_syntax_error_and_invalid_utf8(self) -> None:
        # Missing root
        with self.assertRaises(rf.ReadabilityCollectionError):
            rf.collect(pathlib.Path(tempfile.gettempdir()) / "__definitely_missing_readability_root__")

        # Root without clients/ directory
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(rf.ReadabilityCollectionError) as ctx:
                rf.collect(pathlib.Path(tmp))
            self.assertIn("Missing clients directory", str(ctx.exception))

        # Syntax error in TSX
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _write_text(
                root,
                "clients/admin-web/src/Broken.tsx",
                "export function Broken( { const [a = useState(0); return <div />; }\n",
            )
            with self.assertRaises(rf.ReadabilityCollectionError) as ctx:
                rf.collect(root)
            self.assertIn("Syntax error", str(ctx.exception))

        # Invalid UTF-8 bytes
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _write_bytes(root, "clients/mini-program/app.wxss", b"\xff\xfe\x80\x81")
            with self.assertRaises(rf.ReadabilityCollectionError) as ctx:
                rf.collect(root)
            self.assertIn("Invalid UTF-8", str(ctx.exception))

    def test_real_repository_collection_contract(self) -> None:
        result = rf.collect(ROOT)
        self.assertEqual(set(result.keys()), set(rf.EXPECTED_METRICS))

        file_lines = result["frontend_file_lines"]
        use_state = result["frontend_component_use_state"]
        mini_wxss = result["mini_app_wxss_lines"]

        self.assertGreater(len(file_lines), 100)
        self.assertGreater(len(use_state), 50)
        self.assertIn("clients/mini-program/app.wxss", mini_wxss)
        self.assertEqual(
            mini_wxss["clients/mini-program/app.wxss"],
            file_lines["clients/mini-program/app.wxss"],
        )

        # Generated files must never appear.
        self.assertNotIn("clients/admin-web/src/generated/contracts.ts", file_lines)
        self.assertNotIn("clients/mini-program/generated/commands.js", file_lines)

        # Multi-component file must report components separately, not merged.
        self.assertIn(
            "clients/admin-web/src/pages/storefront/StorefrontWidgets.tsx#MultiImageUploadGrid",
            use_state,
        )
        self.assertIn(
            "clients/admin-web/src/pages/storefront/StorefrontWidgets.tsx#SingleImageUploadCard",
            use_state,
        )
        self.assertGreater(
            use_state[
                "clients/admin-web/src/pages/storefront/StorefrontWidgets.tsx#MultiImageUploadGrid"
            ],
            0,
        )
        self.assertGreater(
            use_state[
                "clients/admin-web/src/pages/storefront/StorefrontWidgets.tsx#SingleImageUploadCard"
            ],
            0,
        )

        # Custom hooks must not be misclassified as components.
        self.assertFalse(any(key.startswith("clients/admin-web/src/hooks/") for key in use_state))

        # All values must be non-negative ints and all keys must use POSIX separators.
        for metric, mapping in result.items():
            for key, value in mapping.items():
                self.assertNotIn("\\", key, msg=f"non-POSIX key in {metric}: {key}")
                self.assertIs(type(value), int)
                self.assertGreaterEqual(value, 0)


if __name__ == "__main__":
    unittest.main()
