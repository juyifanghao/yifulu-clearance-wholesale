#!/usr/bin/env python3
"""Unit tests for check_api_docs ErrorCode enum & legacy string dual-mode extraction."""
from __future__ import annotations

import pathlib
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import check_api_docs as docs  # noqa: E402


class ErrorCodeGateExtractionTests(unittest.TestCase):
    def test_dual_mode_extracts_legacy_strings_and_typed_error_code_enums(self) -> None:
        enum_map = {
            ("TradeErrorCode", "ORDER_NOT_PAID"): "ORDER_NOT_PAID",
            ("CatalogErrorCode", "TAKE_ALL_REQUIRES_ONE_LOT"): "TAKE_ALL_REQUIRES_ONE_LOT",
            ("CatalogErrorCode", "BELOW_MINIMUM"): "BELOW_MINIMUM",
            ("OperationsErrorCode", "INVALID_APPOINTMENT_STATE"): "INVALID_APPOINTMENT_STATE",
            ("CommonErrorCode", "CUSTOM_WIRE"): "CUSTOM_WIRE_CODE_V1",
        }
        sample_java = """
        public final class SampleCase {
            void handle(String mode, boolean ok) {
                require(ok, TradeErrorCode.ORDER_NOT_PAID);
                require(ok, "LEGACY_STRING_ERROR");
                require(ok, "TAKE_ALL".equals(mode)
                        ? CatalogErrorCode.TAKE_ALL_REQUIRES_ONE_LOT
                        : CatalogErrorCode.BELOW_MINIMUM);
                if (!ok) {
                    throw new BusinessException(CommonErrorCode.CUSTOM_WIRE);
                }
            }
        }
        enum SampleCoded implements CodedEnum {
            A;
            @Override
            public ErrorCode invalidError() {
                return OperationsErrorCode.INVALID_APPOINTMENT_STATE;
            }
        }
        """
        clean = docs._strip_java_comments(sample_java)
        extracted = docs._extract_error_codes_from_java(clean, "SampleCase.java", True, enum_map)

        self.assertIn("ORDER_NOT_PAID", extracted)
        self.assertIn("LEGACY_STRING_ERROR", extracted)
        self.assertIn("TAKE_ALL_REQUIRES_ONE_LOT", extracted)
        self.assertIn("BELOW_MINIMUM", extracted)
        self.assertIn("INVALID_APPOINTMENT_STATE", extracted)
        self.assertIn("CUSTOM_WIRE_CODE_V1", extracted)
        # Ternary condition literal "TAKE_ALL" MUST NOT be mistaken for an error code!
        self.assertNotIn("TAKE_ALL", extracted)

    def test_collect_error_code_enum_map_parses_enum_declarations(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            enum_dir = root / "market-domain/src/main/java/com/yifulu/market/domain/trade/model/valobj"
            enum_dir.mkdir(parents=True)
            (enum_dir / "TradeErrorCode.java").write_text(
                """
                package com.yifulu.market.domain.trade.model.valobj;
                import com.yifulu.market.types.ErrorCategory;
                import com.yifulu.market.types.ErrorCode;
                public enum TradeErrorCode implements ErrorCode {
                    ORDER_NOT_PAID,
                    CHECKOUT_CHANGED_REPREVIEW(ErrorCategory.CONFLICT),
                    ALIASED_CODE("REAL_WIRE_NAME", ErrorCategory.UNPROCESSABLE);
                    @Override public String code() { return name(); }
                }
                """,
                encoding="utf-8",
            )
            parsed = docs.collect_error_code_enum_map(root)
            self.assertEqual(parsed[("TradeErrorCode", "ORDER_NOT_PAID")], "ORDER_NOT_PAID")
            self.assertEqual(parsed[("TradeErrorCode", "CHECKOUT_CHANGED_REPREVIEW")], "CHECKOUT_CHANGED_REPREVIEW")
            self.assertEqual(parsed[("TradeErrorCode", "ALIASED_CODE")], "REAL_WIRE_NAME")

    def test_collect_operation_error_codes_resolves_command_spec_command_id_constants(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            types_dir = root / "market-types/src/main/java/com/yifulu/market/types"
            infra_dir = root / "market-infrastructure/src/main/java/com/yifulu/market/infrastructure/json"
            domain_dir = root / "market-domain/src/main/java/com/yifulu/market/domain/cart/model/valobj"
            case_dir = root / "market-case/src/main/java/com/yifulu/market/cases"
            trigger_dir = root / "market-trigger/src/main/java/com/yifulu/market/trigger"
            for directory in (types_dir, infra_dir, domain_dir, case_dir, trigger_dir):
                directory.mkdir(parents=True, exist_ok=True)

            (infra_dir / "RecordJsonCodec.java").write_text(
                'public final class RecordJsonCodec { void decode() { throw new BusinessException("INVALID_JSON"); } }',
                encoding="utf-8",
            )
            (types_dir / "Checks.java").write_text(
                'public final class Checks { static void qty() { throw new BusinessException("INVALID_QUANTITY"); } }',
                encoding="utf-8",
            )
            (case_dir / "CaseSupport.java").write_text(
                'public class CaseSupport { void guard() { throw new BusinessException("VERSION_CONFLICT"); } }',
                encoding="utf-8",
            )
            (domain_dir / "CartErrorCode.java").write_text(
                """
                package com.yifulu.market.domain.cart.model.valobj;
                import com.yifulu.market.types.ErrorCode;
                public enum CartErrorCode implements ErrorCode {
                    CART_LIMIT_EXCEEDED,
                    CART_BATCH_EMPTY;
                    @Override public String code() { return name(); }
                }
                """,
                encoding="utf-8",
            )
            (case_dir / "CommandId.java").write_text(
                """
                package com.yifulu.market.cases;
                public enum CommandId {
                    CART_CHANGE("cart.change", "ChangeCart"),
                    CART_BATCH_CHANGE("cart.batchChange", "BatchChangeCart"),
                    EVIDENCE_UPLOAD("evidence.upload", "UploadEvidence"),
                    INTERNAL_RECEIPT_ONLY(null, "InternalReceiptOnly");
                }
                """,
                encoding="utf-8",
            )
            (case_dir / "CartCases.java").write_text(
                """
                package com.yifulu.market.cases;
                import com.yifulu.market.domain.cart.model.valobj.CartErrorCode;
                import com.yifulu.market.types.BusinessException;
                public final class CartCases {
                    public Object change(Object actor, String key, Object cmd) {
                        throw new BusinessException(CartErrorCode.CART_LIMIT_EXCEEDED);
                    }
                    public Object batchChange(Object actor, String key, Object cmd) {
                        throw new BusinessException(CartErrorCode.CART_BATCH_EMPTY);
                    }
                    public Object upload(Object actor, String key, Object cmd) {
                        return null;
                    }
                }
                """,
                encoding="utf-8",
            )
            (trigger_dir / "CartCommandRegistry.java").write_text(
                """
                package com.yifulu.market.trigger;
                import com.yifulu.market.cases.CartCases;
                import com.yifulu.market.cases.CommandId;
                import static com.yifulu.market.cases.CommandId.CART_BATCH_CHANGE;
                final class CartCommandRegistry {
                    static void register(CommandCatalog catalog, CartCases cartCases) {
                        catalog.add(CommandSpec.of(CommandId.CART_CHANGE, Object.class, cartCases::change));
                        catalog.add(CommandSpec.of(CART_BATCH_CHANGE, Object.class,
                                (actor, key, body) -> cartCases.batchChange(actor, key, body)));
                        catalog.add(CommandSpec.of(CommandId.EVIDENCE_UPLOAD, Object.class, cartCases::upload));
                        catalog.add(CommandSpec.of(CommandId.INTERNAL_RECEIPT_ONLY, Object.class, cartCases::upload));
                        catalog.add(CommandSpec.of("legacy.command", Object.class, cartCases::change));
                    }
                }
                """,
                encoding="utf-8",
            )

            op_codes = docs.collect_operation_error_codes(root)
            self.assertIn("POST /api/commands/cart.change", op_codes)
            self.assertIn("CART_LIMIT_EXCEEDED", op_codes["POST /api/commands/cart.change"])
            self.assertNotIn("CART_BATCH_EMPTY", op_codes["POST /api/commands/cart.change"])

            self.assertIn("POST /api/commands/cart.batchChange", op_codes)
            self.assertIn("CART_BATCH_EMPTY", op_codes["POST /api/commands/cart.batchChange"])

            self.assertIn("POST /api/commands/evidence.upload", op_codes)
            self.assertIn("RATE_LIMITED", op_codes["POST /api/commands/evidence.upload"])

            self.assertIn("POST /api/commands/legacy.command", op_codes)
            self.assertIn("CART_LIMIT_EXCEEDED", op_codes["POST /api/commands/legacy.command"])

            # Internal-only CommandId entries (httpName == null) must never synthesize HTTP command operations
            self.assertFalse(any("InternalReceiptOnly" in k or "INTERNAL_RECEIPT_ONLY" in k for k in op_codes))

    def test_imports_cleanly_in_stdlib_only_environment(self) -> None:
        import importlib.util

        saved = {k: sys.modules.get(k) for k in ("jsonschema", "openapi_schema_validator", "referencing")}
        try:
            for k in saved:
                sys.modules[k] = None  # type: ignore[assignment]
            spec = importlib.util.spec_from_file_location("check_api_docs_stdlib_probe", ROOT / "tools/check_api_docs.py")
            assert spec is not None and spec.loader is not None
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            self.assertTrue(callable(mod.collect_error_code_enum_map))
        finally:
            for k, v in saved.items():
                if v is None:
                    sys.modules.pop(k, None)
                else:
                    sys.modules[k] = v


if __name__ == "__main__":
    unittest.main()
