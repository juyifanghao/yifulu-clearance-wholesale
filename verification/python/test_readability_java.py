"""Unit and fixture tests for `tools/readability_java.py` and `tools/readability/JavaReadabilityAudit.java`."""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import tempfile
import textwrap
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parents[2]
if str(ROOT / "tools") not in sys.path:
    sys.path.insert(0, str(ROOT / "tools"))

import readability_java  # noqa: E402


def _write_java(root: pathlib.Path, rel_path: str, source: str) -> str:
    target = root / rel_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(textwrap.dedent(source).lstrip("\n"), encoding="utf-8")
    return rel_path


class ReadabilityJavaCollectorTest(unittest.TestCase):
    def test_method_lines_overloads_constructors_multiline_comments_and_text_blocks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            sample_rel = _write_java(
                root,
                "market-domain/src/main/java/demo/Sample.java",
                """
                package demo;

                import java.util.List;

                /** Leading class Javadoc should never affect method lines. */
                public class Sample {
                    /** Leading constructor Javadoc is excluded from span. */
                    public Sample() {
                        int x = 1;
                    }

                    public Sample(String id) {
                        // } fake closing brace inside line comment
                        /* } fake closing brace inside block comment */
                        String raw = "}";
                        String block = \"\"\"
                                }
                                if (fake) {
                                    for (;;) {}
                                }
                                \"\"\";
                    }

                    public int compute(String a) {
                        return a.length();
                    }

                    public int compute(int n) {
                        return n + 1;
                    }

                    @SuppressWarnings("all")
                    public String compute(
                            /* inline comment */
                            final List<String> items,
                            String... tags) {
                        return items.isEmpty() ? "" : tags[0];
                    }

                    @Deprecated(forRemoval = false)
                    public record Rec(String id, int count) {
                        @SuppressWarnings("all")
                        public Rec {
                            id = id.strip();
                        }

                        public Rec(String id) {
                            this(id, 0);
                        }

                        public Rec() {
                            this("", 0);
                        }
                    }

                    public record BareRec(String id) {}

                    public interface Hook {
                        void abstractMethod(String a);

                        default int defaultMethod() {
                            return 42;
                        }
                    }

                    public enum Mode {
                        FAST {
                            @Override
                            int score() {
                                return 10;
                            }
                        };
                        abstract int score();
                    }

                    static final Hook ANON = new Hook() {
                        @Override
                        public void abstractMethod(String a) {
                            int y = a.length();
                        }
                    };
                }
                """,
            )

            metrics = readability_java.collect(root)
            lines = metrics["java_method_lines"]
            depths = metrics["java_control_depth"]

            # Overloaded constructors & methods all get distinct stable signature keys.
            self.assertEqual(lines[f"{sample_rel}#Sample.<init>()"], 3)
            self.assertEqual(lines[f"{sample_rel}#Sample.<init>(String)"], 11)
            self.assertEqual(depths[f"{sample_rel}#Sample.<init>(String)"], 0)
            self.assertEqual(lines[f"{sample_rel}#Sample.compute(String)"], 3)
            self.assertEqual(lines[f"{sample_rel}#Sample.compute(int)"], 3)
            self.assertEqual(lines[f"{sample_rel}#Sample.compute(List<String>,String[])"], 7)

            # Record compact constructor (even when annotated) resolves canonical component types
            # without colliding with overloaded/no-arg constructors; bare record has no synthetic ctor.
            self.assertEqual(lines[f"{sample_rel}#Sample.Rec.<init>(String,int)"], 4)
            self.assertEqual(lines[f"{sample_rel}#Sample.Rec.<init>(String)"], 3)
            self.assertEqual(lines[f"{sample_rel}#Sample.Rec.<init>()"], 3)
            self.assertFalse(any("BareRec" in key for key in lines))

            # Abstract interface method omitted; default method, enum constant body, and anonymous class included.
            self.assertNotIn(f"{sample_rel}#Sample.Hook.abstractMethod(String)", lines)
            self.assertEqual(lines[f"{sample_rel}#Sample.Hook.defaultMethod()"], 3)
            self.assertEqual(lines[f"{sample_rel}#Sample.Mode.FAST.score()"], 4)
            self.assertEqual(lines[f"{sample_rel}#Sample$anon1.abstractMethod(String)"], 4)

            # Reformatting multi-line signature whitespace/comments must keep the exact same method key.
            _write_java(
                root,
                sample_rel,
                """
                package demo;

                import java.util.List;

                public class Sample {
                    public String compute(List<String> items, String... tags) { return ""; }
                }
                """,
            )
            reformatted = readability_java.collect(root)
            self.assertIn(f"{sample_rel}#Sample.compute(List<String>,String[])", reformatted["java_method_lines"])
            self.assertEqual(reformatted["java_method_lines"][f"{sample_rel}#Sample.compute(List<String>,String[])"], 1)

    def test_control_depth_real_nesting_vs_non_control_constructs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            rel = _write_java(
                root,
                "market-case/src/main/java/demo/ControlFlow.java",
                """
                package demo;

                import java.util.List;
                import java.util.function.Consumer;

                public class ControlFlow {
                    private final Object lock = new Object();

                    public int noiseOnly(int a, int b) {
                        {
                            {
                                int nested = (((a + b)));
                                synchronized (lock) {
                                    String fake = "if (a > 0) { for (int i = 0; i < 1; i++) { while (true) {} } }";
                                    String tb = \"\"\"
                                            if (x) {
                                                switch (y) {
                                                    case 1 -> {}
                                                }
                                            }
                                            \"\"\";
                                    // if (a) { for (;;) { while (b) {} } }
                                    return nested > 0 ? a : b;
                                }
                            }
                        }
                    }

                    public int elseIfChain(int x) {
                        if (x == 1) {
                            return 1;
                        } else if (x == 2) {
                            return 2;
                        } else if (x == 3) {
                            return 3;
                        } else {
                            return 0;
                        }
                    }

                    public int elseExplicitBlockNestedIf(int x, int y) {
                        if (x == 1) {
                            return 1;
                        } else {
                            if (y == 2) {
                                return 2;
                            }
                            return 0;
                        }
                    }

                    public int switchExprInsideLoop(List<Integer> items) {
                        int total = 0;
                        for (int item : items) {
                            total += switch (item) {
                                case 1 -> {
                                    if (total > 0) {
                                        yield 2;
                                    }
                                    yield 1;
                                }
                                default -> 0;
                            };
                        }
                        return total;
                    }

                    public void tryCatchDoesNotDoubleCount(boolean flag) {
                        try {
                            if (flag) {
                                for (int i = 0; i < 2; i++) {
                                    // depth 3: try -> if -> for
                                }
                            }
                        } catch (RuntimeException ex) {
                            if (flag) {
                                // depth 2: try/catch -> if
                            }
                        }
                    }

                    public void lambdaCarriesMethodControlFlow(Consumer<Runnable> runner, boolean flag) {
                        runner.accept(() -> {
                            if (flag) {
                                int i = 0;
                                while (i < 2) {
                                    i++;
                                }
                            }
                        });
                    }

                    public Runnable anonymousClassDoesNotPolluteOuterDepth() {
                        return new Runnable() {
                            @Override
                            public void run() {
                                if (true) {
                                    for (int i = 0; i < 1; i++) {
                                        do {
                                            break;
                                        } while (false);
                                    }
                                }
                            }
                        };
                    }

                    public void localClassesAreTrackedSeparately() {
                        {
                            class Helper {
                                void run() {
                                    if (true) {}
                                }
                            }
                            new Helper().run();
                        }
                        {
                            class Helper {
                                void run() {
                                    if (true) {
                                        if (true) {}
                                    }
                                }
                            }
                            new Helper().run();
                        }
                    }
                }
                """,
            )

            depths = readability_java.collect(root)["java_control_depth"]
            self.assertEqual(depths[f"{rel}#ControlFlow.noiseOnly(int,int)"], 0)
            self.assertEqual(depths[f"{rel}#ControlFlow.elseIfChain(int)"], 1)
            self.assertEqual(depths[f"{rel}#ControlFlow.elseExplicitBlockNestedIf(int,int)"], 2)
            self.assertEqual(depths[f"{rel}#ControlFlow.switchExprInsideLoop(List<Integer>)"], 3)
            self.assertEqual(depths[f"{rel}#ControlFlow.tryCatchDoesNotDoubleCount(boolean)"], 3)
            self.assertEqual(depths[f"{rel}#ControlFlow.lambdaCarriesMethodControlFlow(Consumer<Runnable>,boolean)"], 2)
            self.assertEqual(depths[f"{rel}#ControlFlow.anonymousClassDoesNotPolluteOuterDepth()"], 0)
            self.assertEqual(
                depths[f"{rel}#ControlFlow.anonymousClassDoesNotPolluteOuterDepth()$anon1.run()"],
                3,
            )
            self.assertEqual(depths[f"{rel}#ControlFlow.localClassesAreTrackedSeparately()"], 0)
            self.assertEqual(
                depths[f"{rel}#ControlFlow.localClassesAreTrackedSeparately()$Helper.run()"],
                1,
            )
            self.assertEqual(
                depths[f"{rel}#ControlFlow.localClassesAreTrackedSeparately()$Helper$2.run()"],
                2,
            )

    def test_business_map_scope_declarations_and_named_boundaries(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            domain_rel = _write_java(
                root,
                "market-domain/src/main/java/demo/DomainMaps.java",
                """
                package demo;

                import java.util.*;

                public class DomainMaps {
                    // 1: Map<String, Object> field
                    private Map<String, Object> payload;
                    // 2: Map<String, ?> field
                    private Map<String, ?> wildcardPayload;
                    // 3: Map<String, ? extends Object> field
                    private Map<String, ? extends Object> boundedObjectPayload;
                    // 4: List<Map<String, Object>> field
                    private List<Map<String, Object>> rows;
                    // Non-business typed maps (0)
                    private Map<String, String> labels;
                    private Map<String, Integer> quantities;
                    private Map<String, ? extends Number> numbers;

                    // 5: return type + 6: parameter
                    public Map<String, Object> build(Map<String, ?> input) {
                        // 7: var + new LinkedHashMap<String, Object>()
                        var dynamic = new LinkedHashMap<String, Object>();
                        // 8: pre-diamond declaration counted ONCE, not twice
                        Map<String, Object> preDiamond = new HashMap<String, Object>();
                        // 9: fully-qualified java.util.TreeMap<String, Object>
                        var sorted = new java.util.TreeMap<String, Object>();
                        // Fake occurrences in comments/strings/text blocks (0)
                        // Map<String, Object> ignoredComment;
                        String ignored = "Map<String, Object> Map<String, ?>";
                        String block = \"\"\"
                                Map<String, Object> ignoredBlock = new LinkedHashMap<String, Object>();
                                \"\"\";
                        if (input instanceof Map<?, ?>) {
                            return dynamic;
                        }
                        return preDiamond;
                    }

                    // 10: record component with compact constructor counted ONCE (not duplicated by synthetic param)
                    public record CompactPayload(Map<String, Object> extra) {
                        @SuppressWarnings("all")
                        public CompactPayload {
                        }
                    }

                    // 11: multi-variable declaration sharing one parameterized type AST counted ONCE
                    private Map<String, Object> firstBag, secondBag;
                }
                """,
            )
            custom_map_rel = _write_java(
                root,
                "market-case/src/main/java/demo/CustomMapClass.java",
                """
                package demo;

                import com.acme.Map;

                public class CustomMapClass {
                    private Map<String, Object> notJavaUtilMap;
                }
                """,
            )
            # Outside map scope: market-infrastructure & market-app
            infra_rel = _write_java(
                root,
                "market-infrastructure/src/main/java/demo/InfraJson.java",
                """
                package demo;

                import java.util.LinkedHashMap;
                import java.util.Map;

                public class InfraJson {
                    public Map<String, Object> parse() {
                        return new LinkedHashMap<String, Object>();
                    }
                }
                """,
            )
            # Named whole-file exclusion: DiagnosticLogPort + HttpEnvelope
            diag_rel = _write_java(
                root,
                "market-domain/src/main/java/com/yifulu/market/domain/shared/adapter/port/DiagnosticLogPort.java",
                """
                package com.yifulu.market.domain.shared.adapter.port;

                import java.util.Map;

                public interface DiagnosticLogPort {
                    void info(String event, Map<String, Object> fields);
                }
                """,
            )
            env_rel = _write_java(
                root,
                "market-trigger/src/main/java/com/yifulu/market/trigger/HttpEnvelope.java",
                """
                package com.yifulu.market.trigger;

                import java.util.Map;

                final class HttpEnvelope {
                    private final Map<String, ?> fields;
                    HttpEnvelope(Map<String, ?> fields) {
                        this.fields = fields;
                    }
                }
                """,
            )
            # Named method-level exclusion: ApiRouter exempts ONLY logRejection & requestFields
            router_rel = _write_java(
                root,
                "market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java",
                """
                package com.yifulu.market.trigger;

                import java.util.LinkedHashMap;
                import java.util.Map;

                public class ApiRouter {
                    private void logRejection(Map<String, Object> fields) {}

                    private static Map<String, Object> requestFields() {
                        return new LinkedHashMap<String, Object>();
                    }

                    public Map<String, Object> leakedBusinessRoute() {
                        return Map.of();
                    }
                }
                """,
            )
            # Named method-level exclusion: ScalarRequests exempts ONLY fingerprintFields
            scalar_rel = _write_java(
                root,
                "market-api/src/main/java/com/yifulu/market/api/dto/ScalarRequests.java",
                """
                package com.yifulu.market.api.dto;

                import java.util.Map;
                import java.util.TreeMap;

                public final class ScalarRequests {
                    public Object fingerprintFields() {
                        var fields = new TreeMap<String, Object>();
                        return fields;
                    }

                    public Map<String, Object> unexpectedPayload() {
                        return Map.of();
                    }
                }
                """,
            )

            metrics = readability_java.collect(root)
            maps = metrics["java_business_map"]

            self.assertEqual(maps[domain_rel], 11)
            self.assertEqual(maps[custom_map_rel], 0)
            self.assertEqual(maps[diag_rel], 0)
            self.assertEqual(maps[env_rel], 0)
            # Method-level boundaries must NOT hide leaked business maps in other methods of the same file.
            self.assertEqual(maps[router_rel], 1)
            self.assertEqual(maps[scalar_rel], 1)
            # market-infrastructure is out of map scope, but still covered by method metrics.
            self.assertNotIn(infra_rel, maps)
            self.assertIn(f"{infra_rel}#InfraJson.parse()", metrics["java_method_lines"])

    def test_magic_string_bidirectional_scope_and_protocol_skips(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            case_rel = _write_java(
                root,
                "market-case/src/main/java/demo/MagicCases.java",
                """
                package demo;

                import static java.util.Objects.equals;
                import java.util.Objects;

                public class MagicCases {
                    public int businessMagic(
                            String scene,
                            String type,
                            String status,
                            String pool,
                            String action,
                            Order order) {
                        int hits = 0;
                        if ("CLEARANCE".equals(scene)) hits++;              // 1: literal receiver
                        if (scene.equals("WHOLESALE")) hits++;              // 2: literal arg
                        if ("RETURN_REFUND".equalsIgnoreCase(type)) hits++; // 3: equalsIgnoreCase receiver
                        if (type.equalsIgnoreCase("REFUND_ONLY")) hits++;   // 4: equalsIgnoreCase arg
                        if (Objects.equals("PAID", status)) hits++;         // 5: Objects.equals arg0
                        if (Objects.equals(status, "SHIPPED")) hits++;      // 6: Objects.equals arg1
                        if (("PRE_RECEIPT").equals(pool)) hits++;           // 7: parenthesized literal
                        if (status.equals(\"\"\"
                                PENDING_PAYMENT\"\"\")) hits++;              // 8: text block literal
                        if (order.status().equals("CANCELLED")) hits++;     // 9: internal business status()
                        if (action.equals("DELETE")) hits++;                // 10: business action DELETE
                        if ("FOO".equals("BAR")) hits++;                    // 11: both literals counted once
                        if (equals(status, "CLOSED_ORDER")) hits++;         // 12: static-imported Objects.equals
                        return hits;
                    }

                    public int skippedNonBusiness(
                            PaymentFact fact,
                            RefundFact refundFact,
                            String providerStatus,
                            WireBox wireBox,
                            HttpReq req,
                            DeleteCmd cmd,
                            DomainEx ex,
                            String scope,
                            String raw) {
                        int skipped = 0;
                        // Standard ISO/protocol literals
                        if ("CNY".equals(fact.currency())) skipped++;
                        if (raw.equals("USD")) skipped++;
                        if ("POST".equals(req.method())) skipped++;
                        if ("DELETE".equals(req.method())) skipped++;
                        if ("DELETE".equals(wireBox.httpMethod)) skipped++;
                        if ("UTF_8".equals(raw)) skipped++;
                        // External gateway HTTP status error codes
                        if (ex.code().equals("WECHAT_HTTP_404")) skipped++;
                        if ("HTTP_503".equals(ex.code())) skipped++;
                        // External payment channel wire operands (accessor, local var, and field select)
                        if ("SUCCESS".equals(fact.tradeState())) skipped++;
                        if (fact.tradeState().equals("CLOSED")) skipped++;
                        if (refundFact.status().equals("SUCCESS")) skipped++;
                        if (providerStatus.equals("CLOSED")) skipped++;
                        if (wireBox.providerStatus.equals("CLOSED")) skipped++;
                        // Non-business user confirmation phrase (accessor and field select)
                        if ("DELETE".equals(cmd.confirmation())) skipped++;
                        if ("CONFIRM".equals(wireBox.confirmation)) skipped++;
                        // Non-uppercase / single-char / digit-start / comments / strings / text blocks
                        if ("platform".equals(scope)) skipped++;
                        if ("InvoiceRequest".equals(raw)) skipped++;
                        if ("A".equals(raw)) skipped++;
                        if ("200".equals(raw)) skipped++;
                        if ("".equals(raw)) skipped++;
                        // "CLEARANCE".equals(scope)
                        String fake = "scope.equals(\\"CLEARANCE\\")";
                        String block = \"\"\"
                                if ("PAID".equals(scope)) {}
                                \"\"\";
                        return skipped;
                    }

                    interface Order { String status(); }
                    interface PaymentFact { String tradeState(); String currency(); }
                    interface RefundFact { String status(); }
                    interface HttpReq { String method(); }
                    interface DeleteCmd { String confirmation(); }
                    interface DomainEx { String code(); }
                    static final class WireBox {
                        String providerStatus;
                        String httpMethod;
                        String confirmation;
                    }
                }
                """,
            )
            trigger_rel = _write_java(
                root,
                "market-trigger/src/main/java/demo/TriggerMagic.java",
                """
                package demo;

                public class TriggerMagic {
                    public boolean isClearance(String scene) {
                        return "CLEARANCE".equals(scene);
                    }
                }
                """,
            )

            metrics = readability_java.collect(root)
            magic = metrics["java_magic_string"]
            self.assertEqual(magic[case_rel], 12)
            self.assertNotIn(trigger_rel, magic)

    def test_failure_modes_raise_explicit_errors_never_silent_empty(self) -> None:
        # 1. Missing root directory
        with tempfile.TemporaryDirectory() as tmp:
            missing_root = pathlib.Path(tmp) / "does-not-exist"
            with self.assertRaises(readability_java.JavaReadabilityError):
                readability_java.collect(missing_root)

        # 2. Empty root with no market-*/src/main/java files
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(readability_java.JavaReadabilityError):
                readability_java.collect(pathlib.Path(tmp))

        # 3. Broken Java syntax must raise error with parse diagnostics
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _write_java(
                root,
                "market-domain/src/main/java/demo/Broken.java",
                """
                package demo;
                public class Broken {
                    public void unclosed( {
                """,
            )
            with self.assertRaises(readability_java.JavaReadabilityError) as ctx:
                readability_java.collect(root)
            self.assertIn("parse error", str(ctx.exception).lower())

        # 4. Invalid UTF-8 bytes must raise error
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            bad_file = root / "market-domain/src/main/java/demo/BadEncoding.java"
            bad_file.parent.mkdir(parents=True, exist_ok=True)
            bad_file.write_bytes(b"package demo;\n// \xff\xfe\npublic class BadEncoding {}\n")
            with self.assertRaises(readability_java.JavaReadabilityError):
                readability_java.collect(root)

        # 5. Missing java executable must raise error
        with mock.patch.object(readability_java.shutil, "which", return_value=None):
            with self.assertRaises(readability_java.JavaReadabilityError):
                readability_java._resolve_java_executable(env={})

        # 6. Malformed or mismatched payload validation must raise error
        discovered = ["market-domain/src/main/java/demo/Clean.java"]
        with self.assertRaises(readability_java.JavaReadabilityError):
            readability_java._validate_payload({"schemaVersion": 999, "metrics": {}}, discovered)
        with self.assertRaises(readability_java.JavaReadabilityError):
            readability_java._validate_payload(
                {
                    "schemaVersion": 1,
                    "metrics": {
                        "java_method_lines": {"market-domain/src/main/java/demo/Clean.java#Clean.a()": True},
                        "java_control_depth": {"market-domain/src/main/java/demo/Clean.java#Clean.a()": 0},
                        "java_business_map": {"market-domain/src/main/java/demo/Clean.java": 0},
                        "java_magic_string": {"market-domain/src/main/java/demo/Clean.java": 0},
                    },
                },
                discovered,
            )
        with self.assertRaises(readability_java.JavaReadabilityError):
            readability_java._validate_payload(
                {
                    "schemaVersion": 1,
                    "metrics": {
                        "java_method_lines": {},
                        "java_control_depth": {},
                        "java_business_map": {},
                        "java_magic_string": {"market-domain/src/main/java/demo/Clean.java": 0},
                    },
                },
                discovered,
            )
        with self.assertRaises(readability_java.JavaReadabilityError):
            readability_java._validate_payload(
                {
                    "schemaVersion": 1,
                    "metrics": {
                        "java_method_lines": {"market-domain/src/main/java/demo/Unknown.java#Unknown.a()": 3},
                        "java_control_depth": {"market-domain/src/main/java/demo/Unknown.java#Unknown.a()": 0},
                        "java_business_map": {"market-domain/src/main/java/demo/Clean.java": 0},
                        "java_magic_string": {"market-domain/src/main/java/demo/Clean.java": 0},
                    },
                },
                discovered,
            )
        with self.assertRaises(readability_java.JavaReadabilityError):
            readability_java._validate_payload(
                {
                    "schemaVersion": 1,
                    "metrics": {
                        "java_method_lines": {},
                        "java_control_depth": {},
                        "java_business_map": {"market-domain/src/main/java/demo/Clean.java": 0},
                        "java_magic_string": {"market-domain/src/main/java/demo/Clean.java": 0},
                        "unexpected_metric": {},
                    },
                },
                discovered,
            )

    def test_cross_track_contract_shape_and_determinism(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _write_java(
                root,
                "market-domain/src/main/java/demo/CleanDomain.java",
                """
                package demo;

                public class CleanDomain {
                    public int id() {
                        return 1;
                    }
                }
                """,
            )
            first = readability_java.collect(root)
            second = readability_java.collect(root)

            self.assertEqual(first, second)
            self.assertEqual(tuple(first.keys()), readability_java.METRICS)
            for metric_name, values in first.items():
                self.assertIsInstance(values, dict, metric_name)
                for key, count in values.items():
                    self.assertIsInstance(key, str)
                    self.assertNotIn("\\", key)
                    self.assertIs(type(count), int)
                    self.assertGreaterEqual(count, 0)
            self.assertEqual(
                set(first["java_method_lines"].keys()),
                set(first["java_control_depth"].keys()),
            )

            # Verify CLI entrypoint emits identical, stable UTF-8 JSON.
            proc = subprocess.run(
                [sys.executable, "-B", str(ROOT / "tools" / "readability_java.py"), "--root", str(root)],
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=True,
            )
            self.assertEqual(json.loads(proc.stdout), first)

    def test_raw_map_and_switch_magic_string_detection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            raw_rel = _write_java(
                root,
                "market-case/src/main/java/demo/RawMapAndSwitch.java",
                """
                package demo;

                import java.util.HashMap;
                import java.util.List;
                import java.util.Map;

                public class RawMapAndSwitch {
                    public Map badRawReturn(Map rawParam) {
                        Map local = new HashMap();
                        List<Map> nested = List.of();
                        Map<String, String> typed = new HashMap<>();
                        return local;
                    }

                    public int badSwitch(String state, String tradeState) {
                        int a = switch (state) {
                            case "PAID" -> 1;
                            case "SHIPPED", "CLOSED" -> 2;
                            default -> 0;
                        };
                        switch (tradeState) {
                            case "SUCCESS":
                                return a;
                            default:
                                return 0;
                        }
                    }
                }
                """,
            )
            collected = readability_java.collect(root)
            # rawReturn + rawParam + local (deduped with new HashMap()) + nested List<Map> = 4 raw Map hits; typed HashMap<> = 0
            self.assertEqual(collected["java_business_map"][raw_rel], 4)
            # "PAID", "SHIPPED", "CLOSED" = 3 magic string hits; tradeState "SUCCESS" is exempt external wire status
            self.assertEqual(collected["java_magic_string"][raw_rel], 3)


if __name__ == "__main__":
    unittest.main()
