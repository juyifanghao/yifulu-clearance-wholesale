#!/usr/bin/env python3
"""Positive and negative falsification tests for production Java wildcard-import gate."""
from __future__ import annotations

import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import check_delivery as delivery  # noqa: E402


class ProductionJavaWildcardImportGateTests(unittest.TestCase):
    def test_clean_explicit_imports_and_comments_or_strings_pass(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            pkg = root / "market-domain/src/main/java/com/yifulu/market/domain/sample"
            pkg.mkdir(parents=True)
            (pkg / "CleanOrder.java").write_text(
                '''package com.yifulu.market.domain.sample;

import java.util.List;
import java.util.Map;
import static java.util.Objects.requireNonNull;

/**
 * Never write {@code import java.util.*;} or {@code import static java.util.Objects.*;}.
 */
public record CleanOrder(String id, List<String> lines, Map<String, Integer> counts) {
    // import java.io.*;
    /* import static java.util.Collections.*; */
    private static final String EXAMPLE = "import java.util.*;";
    private static final String BLOCK = """
            import java.sql.*;
            import static java.lang.Math.*;
            """;

    public CleanOrder {
        requireNonNull(id);
    }
}
''',
                encoding="utf-8",
            )
            delivery.check_production_java_wildcard_imports(root)

    def test_regular_wildcard_import_fails_gate(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            pkg = root / "market-domain/src/main/java/com/yifulu/market/domain/sample"
            pkg.mkdir(parents=True)
            (pkg / "BadWildcard.java").write_text(
                """package com.yifulu.market.domain.sample;

import java.util.*;

public record BadWildcard(List<String> items) {}
""",
                encoding="utf-8",
            )
            with self.assertRaises(AssertionError) as ctx:
                delivery.check_production_java_wildcard_imports(root)
            msg = str(ctx.exception)
            self.assertIn("BadWildcard.java:3", msg)
            self.assertIn("import java.util.*;", msg)

    def test_static_wildcard_import_and_multiline_wildcard_fail_gate(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            pkg = root / "market-case/src/main/java/com/yifulu/market/cases"
            pkg.mkdir(parents=True)
            (pkg / "BadStaticWildcard.java").write_text(
                """package com.yifulu.market.cases;

import static com.yifulu.market.types.BusinessException.*;
import
    java.time . * ;

public final class BadStaticWildcard {}
""",
                encoding="utf-8",
            )
            with self.assertRaises(AssertionError) as ctx:
                delivery.check_production_java_wildcard_imports(root)
            msg = str(ctx.exception)
            self.assertIn("BadStaticWildcard.java:3", msg)
            self.assertIn("import static com.yifulu.market.types.BusinessException.*;", msg)
            self.assertIn("BadStaticWildcard.java:4", msg)

    def test_same_line_multiple_wildcard_imports_all_detected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            pkg = root / "market-trigger/src/main/java/com/yifulu/market/trigger"
            pkg.mkdir(parents=True)
            (pkg / "SameLineWildcard.java").write_text(
                "package com.yifulu.market.trigger;\nimport java.util.*; import static java.util.Objects.*;\nclass SameLineWildcard {}\n",
                encoding="utf-8",
            )
            with self.assertRaises(AssertionError) as ctx:
                delivery.check_production_java_wildcard_imports(root)
            msg = str(ctx.exception)
            self.assertIn("import java.util.*;", msg)
            self.assertIn("import static java.util.Objects.*;", msg)

    def test_empty_root_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(AssertionError):
                delivery.check_production_java_wildcard_imports(pathlib.Path(tmp))

    def test_text_block_with_escaped_triple_quotes_does_not_false_positive(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            pkg = root / "market-domain/src/main/java/com/yifulu/market/domain/sample"
            pkg.mkdir(parents=True)
            (pkg / "EscapedBlockClean.java").write_text(
                'package com.yifulu.market.domain.sample;\n'
                'public final class EscapedBlockClean {\n'
                '    private static final String DOC = """\n'
                '        escaped delimiter: \\"""\n'
                '        import java.util.*;\n'
                '        line-continued \\\n'
                '        import static java.util.Objects.*;\n'
                '        """;\n'
                '}\n',
                encoding="utf-8",
            )
            delivery.check_production_java_wildcard_imports(root)

    def test_escaped_triple_quotes_in_annotation_cannot_smuggle_real_wildcard_import(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            pkg = root / "market-domain/src/main/java/com/yifulu/market/domain/sample"
            pkg.mkdir(parents=True)
            (pkg / "package-info.java").write_text(
                '@SuppressWarnings("""\n'
                '  \\"""\n'
                '  """)\n'
                'package com.yifulu.market.domain.sample;\n'
                'import java.util.*;\n'
                '// """\n',
                encoding="utf-8",
            )
            with self.assertRaises(AssertionError) as ctx:
                delivery.check_production_java_wildcard_imports(root)
            msg = str(ctx.exception)
            self.assertIn("package-info.java:5", msg)
            self.assertIn("import java.util.*;", msg)

    def test_real_repository_passes_zero_wildcard_imports(self) -> None:
        delivery.check_production_java_wildcard_imports(ROOT)


class MiniProgramUtcSliceAndTestIdGateTests(unittest.TestCase):
    def test_mini_program_utc_slice_gate_blocks_raw_slices_and_allows_format_helper(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            fmt = root / "clients/mini-program/utils/format.js"
            fmt.parent.mkdir(parents=True)
            fmt.write_text("function formatTime(raw) { return raw.replace('T', ' ').slice(0, 16); }\n", encoding="utf-8")
            page = root / "clients/mini-program/pages/orders/index.js"
            page.parent.mkdir(parents=True)
            page.write_text(
                "// createdAt.slice(0, 16) in comment is ignored\n"
                "const label = formatBeijingDateTime(order.createdAt);\n",
                encoding="utf-8",
            )
            delivery.check_mini_program_utc_slice_hygiene(root)

            page.write_text("const bad = order.createdAt.slice(0, 16);\n", encoding="utf-8")
            with self.assertRaises(AssertionError) as ctx:
                delivery.check_mini_program_utc_slice_hygiene(root)
            self.assertIn("pages/orders/index.js:1", str(ctx.exception))

            page.write_text("const bad2 = new Date().toISOString().split('T')[0];\n", encoding="utf-8")
            with self.assertRaises(AssertionError) as ctx2:
                delivery.check_mini_program_utc_slice_hygiene(root)
            self.assertIn("toISOString", str(ctx2.exception))

    def test_unique_verification_test_ids_gate_blocks_duplicates(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            jc = root / "verification/js/client-checks/sample.cjs"
            jc.parent.mkdir(parents=True)
            jc.write_text('test("C001", "a", () => {});\ntest("C002", "b", () => {});\n', encoding="utf-8")
            delivery.check_unique_verification_test_ids(root)

            jc.write_text('test("C001", "a", () => {});\ntest("C001", "dup", () => {});\n', encoding="utf-8")
            with self.assertRaises(AssertionError) as ctx:
                delivery.check_unique_verification_test_ids(root)
            self.assertIn("duplicate C001", str(ctx.exception))

            jv = root / "verification/java/com/yifulu/market/verification/SampleVerification.java"
            jv.parent.mkdir(parents=True)
            jc.write_text('test("C001", "a", () => {});\n', encoding="utf-8")
            jv.write_text(
                'check("M014_catalog_projection", () -> {});\n'
                'check("M014_mysql_query_newest", () -> {});\n',
                encoding="utf-8",
            )
            with self.assertRaises(AssertionError) as ctx2:
                delivery.check_unique_verification_test_ids(root)
            self.assertIn("duplicate M014", str(ctx2.exception))

    def test_real_repository_passes_mini_program_utc_and_unique_test_ids(self) -> None:
        delivery.check_mini_program_utc_slice_hygiene(ROOT)
        delivery.check_unique_verification_test_ids(ROOT)


class AgentDocHygieneGateTests(unittest.TestCase):
    def test_minimal_agents_md_and_valid_links_pass(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "AGENTS.md").write_text("# Rules\n\n- Run `python tools/pre_pr_check.py`.\n", encoding="utf-8")
            (root / "docs").mkdir()
            (root / "docs/README.md").write_text("[Root](../README.md)\n", encoding="utf-8")
            (root / "README.md").write_text("[Docs](docs/README.md)\n", encoding="utf-8")
            delivery.check_agent_doc_hygiene(root)

    def test_agents_md_exceeding_byte_ceiling_fails_gate(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "AGENTS.md").write_text("# Rules\n" + ("x" * (delivery.AGENTS_MD_MAX_BYTES + 1)), encoding="utf-8")
            with self.assertRaises(AssertionError) as ctx:
                delivery.check_agent_doc_hygiene(root)
            self.assertIn("exceeds post-ablation ratchet ceiling", str(ctx.exception))

    def test_agents_md_phantom_archived_symbols_fail_gate(self) -> None:
        for symbol in ("BuyerRef", "WMS", "openapi-p0-vnext"):
            with tempfile.TemporaryDirectory() as tmp:
                root = pathlib.Path(tmp)
                (root / "AGENTS.md").write_text(f"# Rules\n- Check {symbol}\n", encoding="utf-8")
                with self.assertRaises(AssertionError) as ctx:
                    delivery.check_agent_doc_hygiene(root)
                self.assertIn(symbol, str(ctx.exception))

    def test_broken_local_markdown_link_fails_gate(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "AGENTS.md").write_text("# Rules\n- Keep clean.\n", encoding="utf-8")
            (root / "docs").mkdir()
            (root / "docs/README.md").write_text("[Deleted](HANDOFF.md)\n", encoding="utf-8")
            with self.assertRaises(AssertionError) as ctx:
                delivery.check_agent_doc_hygiene(root)
            self.assertIn("docs/README.md:1 -> HANDOFF.md", str(ctx.exception))

    def test_real_repository_passes_agent_doc_hygiene(self) -> None:
        delivery.check_agent_doc_hygiene(ROOT)


if __name__ == "__main__":
    unittest.main()
