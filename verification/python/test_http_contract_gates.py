"""校验已退役历史命令在 HTTP 覆盖账本与命令矩阵门禁中的闭环拒绝约束。"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))

import check_command_http_matrix as matrix
import check_response_coverage as coverage


def _base_retired_rows(command: str, retired_code: str) -> set[tuple[str, ...]]:
    test_id = matrix.SUITE + "#retiredLegacyCommandsMatrix"
    return {
        (command, test_id, "support/retired", "target-merchant-inventory-reader", "different-role-first", "403", "FORBIDDEN", "error-only"),
        (command, test_id, "support/retired", "other-active-merchant-owner", "other-merchant-first", "403", "FORBIDDEN", "error-only"),
        (command, test_id, "support/retired", "support", "first", "422", retired_code, "retired-fail-closed"),
        (command, test_id, "support/retired", "other-active-merchant-owner", "other-merchant", "403", "FORBIDDEN", "error-only"),
        (command, test_id, "support/retired", "target-merchant-inventory-reader", "different-role", "403", "FORBIDDEN", "error-only"),
        (command, test_id, "support/retired", "support", "revoked", "403", "FORBIDDEN", "error-only"),
    }


def _complete_sample_rows() -> tuple[set[tuple[str, ...]], set[str]]:
    retired_codes = {
        "aftersales.attributeRefundSource": "HISTORICAL_REFUND_QUANTITY_EXCEEDED",
        "inventory.recordLegacyStocktake": "NO_LEGACY_STOCK_REVIEW",
        "inventory.verifyLegacyFulfillment": "NO_PENDING_LEGACY_FULFILLMENT",
        "inventory.verifyLegacyRestockUnit": "NOT_LEGACY_RESTOCK_SOURCE",
        "shipment.attributeHistoricalRefund": "HISTORICAL_REFUND_QUANTITY_EXCEEDED",
    }
    rows: set[tuple[str, ...]] = set()
    for cmd, code in retired_codes.items():
        rows |= _base_retired_rows(cmd, code)
    active = "order.cancel"
    active_test = matrix.SUITE + "#paidOrderShipmentReturnAndInvoice"
    rows |= {
        (active, active_test, "buyer/CANCELLED", "target-merchant-inventory-reader", "different-role-first", "403", "FORBIDDEN", "error-only"),
        (active, active_test, "buyer/CANCELLED", "other-active-merchant-owner", "other-merchant-first", "403", "FORBIDDEN", "error-only"),
        (active, active_test, "buyer/CANCELLED", "buyer", "first", "200", "200", "state"),
        (active, active_test, "buyer/CANCELLED", "buyer", "replay", "200", "200", "same-data"),
        (active, active_test, "buyer/CANCELLED", "other-active-merchant-owner", "other-merchant", "403", "FORBIDDEN", "error-only"),
        (active, active_test, "buyer/CANCELLED", "target-merchant-inventory-reader", "different-role", "403", "FORBIDDEN", "error-only"),
        (active, active_test, "buyer/CANCELLED", "buyer", "revoked", "403", "ACCOUNT_DISABLED", "error-only"),
    }
    return rows, set(retired_codes) | {active}


class HttpContractGatesTest(unittest.TestCase):
    def test_retired_commands_pass_when_422_first_and_403_denials_with_no_replay(self) -> None:
        rows, expected = _complete_sample_rows()
        validated = matrix.validate_observations(rows, expected)
        self.assertEqual(len(validated), len(rows))

    def test_retired_command_returning_200_on_first_is_rejected(self) -> None:
        rows, expected = _complete_sample_rows()
        rows = {r for r in rows if not (r[0] == "inventory.recordLegacyStocktake" and r[4] == "first")}
        rows.add(("inventory.recordLegacyStocktake", matrix.SUITE + "#retiredLegacyCommandsMatrix",
                  "support/retired", "support", "first", "200", "200", "id"))
        with self.assertRaisesRegex(ValueError, "must fail closed with 422"):
            matrix.validate_observations(rows, expected)

    def test_retired_command_with_replay_row_is_rejected(self) -> None:
        rows, expected = _complete_sample_rows()
        rows.add(("inventory.verifyLegacyRestockUnit", matrix.SUITE + "#retiredLegacyCommandsMatrix",
                  "support/retired", "support", "replay", "200", "200", "same-data"))
        with self.assertRaisesRegex(ValueError, "replay:"):
            matrix.validate_observations(rows, expected)

    def test_retired_command_missing_cross_merchant_denial_is_rejected(self) -> None:
        rows, expected = _complete_sample_rows()
        rows = {r for r in rows if not (r[0] == "shipment.attributeHistoricalRefund" and r[4] == "other-merchant")}
        with self.assertRaisesRegex(ValueError, "missing 403 other-merchant denial"):
            matrix.validate_observations(rows, expected)

    def test_response_coverage_accepts_only_explicit_retired_na_reason(self) -> None:
        for cmd in sorted(matrix.RETIRED_COMMANDS):
            row = {
                "path": "/api/commands/" + cmd,
                "method": "POST",
                "kind": "command",
                "view": "",
                "replay": "NA:" + coverage.RETIRED_LEGACY_NO_RECEIPT,
            }
            coverage.check_na(row, "replay")
            bad_row = {**row, "replay": "NA:arbitrary excuse"}
            with self.assertRaisesRegex(ValueError, "Unsupported NA"):
                coverage.check_na(bad_row, "replay")
        active_row = {
            "path": "/api/commands/order.cancel",
            "method": "POST",
            "kind": "command",
            "view": "",
            "replay": "NA:" + coverage.RETIRED_LEGACY_NO_RECEIPT,
        }
        with self.assertRaisesRegex(ValueError, "Unsupported NA"):
            coverage.check_na(active_row, "replay")


if __name__ == "__main__":
    unittest.main()
