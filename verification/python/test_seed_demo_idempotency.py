#!/usr/bin/env python3
"""Deterministic regression tests for tools/seed_demo.py order-lookup idempotency (FIND-SEED-01)."""
from __future__ import annotations

from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import seed_demo  # noqa: E402


class SeedDemoIdempotencyUnitTests(unittest.TestCase):
    def test_find_seeded_paid_order_skips_unpaid_bank_order_created_later(self) -> None:
        # /api/resources/orders returns newest-first: the unpaid 2-line BANK order
        # (Step 7.8) appears ahead of the paid 1-line SHIP order (Step 7.2).
        orders = [
            {
                "id": "ord_bank_unpaid",
                "state": "PENDING_PAYMENT",
                "paymentState": "UNPAID",
                "delivery": {"method": "SHIP"},
                "lines": [
                    {"listingId": "lst_bin", "quantity": 10},
                    {"listingId": "lst_shelf", "quantity": 2},
                ],
            },
            {
                "id": "ord_paid_wait_ship",
                "state": "ACTIVE",
                "paymentState": "PAID",
                "delivery": {"method": "SHIP"},
                "lines": [{"listingId": "lst_bin", "quantity": 20}],
            },
        ]

        picked = seed_demo.find_seeded_paid_order(
            orders,
            listing_id="lst_bin",
            delivery_method="SHIP",
        )
        self.assertIsNotNone(picked)
        self.assertEqual(picked["id"], "ord_paid_wait_ship")

    def test_find_seeded_paid_order_skips_paid_two_line_bank_order_after_finance_approval(self) -> None:
        # Even after a finance operator verifies the BANK voucher and transitions the
        # 2-line order to PAID/ACTIVE, Step 7.2 must still resolve its own 1-line order.
        orders = [
            {
                "id": "ord_bank_now_paid",
                "state": "ACTIVE",
                "paymentState": "PAID",
                "delivery": {"method": "SHIP"},
                "lines": [
                    {"listingId": "lst_bin", "quantity": 10},
                    {"listingId": "lst_shelf", "quantity": 2},
                ],
            },
            {
                "id": "ord_paid_wait_ship",
                "state": "ACTIVE",
                "paymentState": "PAID",
                "delivery": {"method": "SHIP"},
                "lines": [{"listingId": "lst_bin", "quantity": 20}],
            },
        ]

        picked = seed_demo.find_seeded_paid_order(
            orders,
            listing_id="lst_bin",
            delivery_method="SHIP",
        )
        self.assertIsNotNone(picked)
        self.assertEqual(picked["id"], "ord_paid_wait_ship")

    def test_find_seeded_paid_order_ignores_cancelled_exception_and_wrong_delivery(self) -> None:
        orders = [
            {
                "id": "ord_cancelled",
                "state": "CANCELLED",
                "paymentState": "PAID",
                "delivery": {"method": "SHIP"},
                "lines": [{"listingId": "lst_bin", "quantity": 20}],
            },
            {
                "id": "ord_payment_exception",
                "state": "PAYMENT_EXCEPTION",
                "paymentState": "PAID",
                "delivery": {"method": "SHIP"},
                "lines": [{"listingId": "lst_bin", "quantity": 20}],
            },
            {
                "id": "ord_pickup_instead",
                "state": "ACTIVE",
                "paymentState": "PAID",
                "delivery": {"method": "PICKUP"},
                "lines": [{"listingId": "lst_bin", "quantity": 20}],
            },
            {
                "id": "ord_completed_valid",
                "state": "COMPLETED",
                "paymentState": "PAID",
                "delivery": {"method": "SHIP"},
                "lines": [{"listingId": "lst_cup", "quantity": 10}],
            },
        ]

        self.assertIsNone(
            seed_demo.find_seeded_paid_order(orders, listing_id="lst_bin", delivery_method="SHIP")
        )
        picked_cup = seed_demo.find_seeded_paid_order(orders, listing_id="lst_cup")
        self.assertIsNotNone(picked_cup)
        self.assertEqual(picked_cup["id"], "ord_completed_valid")

    def test_seed_demo_uses_helper_for_all_paid_demo_orders(self) -> None:
        source = (ROOT / "tools/seed_demo.py").read_text(encoding="utf-8")
        self.assertGreaterEqual(
            source.count("find_seeded_paid_order("),
            5,  # 1 definition + >=4 call sites (Steps 7.2, 7.3, 7.4, 7.5, 7.10)
            "Expected Steps 7.2-7.5 and 7.10 in tools/seed_demo.py to locate paid orders via find_seeded_paid_order()",
        )

    def test_find_seeded_active_order_matches_freight_confirm_and_skips_cancelled(self) -> None:
        orders = [
            {
                "id": "ord_cancelled",
                "state": "CANCELLED",
                "paymentState": "UNPAID",
                "delivery": {"method": "SHIP"},
                "lines": [{"listingId": "lot_bulk", "quantity": 2}],
            },
            {
                "id": "ord_wait_freight_confirm",
                "state": "AWAITING_FREIGHT_CONFIRM",
                "paymentState": "UNPAID",
                "delivery": {"method": "SHIP"},
                "lines": [{"listingId": "lot_bulk", "quantity": 2}],
            },
        ]
        picked = seed_demo.find_seeded_active_order(
            orders,
            listing_id="lot_bulk",
            delivery_method="SHIP",
        )
        self.assertIsNotNone(picked)
        self.assertEqual(picked["id"], "ord_wait_freight_confirm")

    def test_tax_and_freight_policy_idempotency_matchers(self) -> None:
        desired_tax = {
            "supportedInvoiceTypes": ["NORMAL", "SPECIAL"],
            "priceTaxInclusive": True,
            "freightInvoicable": True,
            "issueLeadDays": 3,
        }
        self.assertTrue(
            seed_demo.tax_policy_matches(
                {
                    "supportedInvoiceTypes": ["SPECIAL", "NORMAL"],
                    "priceTaxInclusive": True,
                    "freightInvoicable": True,
                    "issueLeadDays": 3,
                },
                desired_tax,
            )
        )
        self.assertFalse(seed_demo.tax_policy_matches({"supportedInvoiceTypes": ["NORMAL"], "issueLeadDays": 3}, desired_tax))

        desired_freight = {
            "mode": "FREIGHT_COLLECT",
            "estimatedMinCents": 4000,
            "estimatedMaxCents": 8000,
            "logisticsNote": "安能/德邦快运专线到付，卸货后线下付给承运物流商",
        }
        self.assertTrue(
            seed_demo.freight_policy_matches(
                {
                    "mode": "FREIGHT_COLLECT",
                    "fixedFeeCents": None,
                    "firstUnits": None,
                    "firstFeeCents": None,
                    "nextUnits": None,
                    "nextFeeCents": None,
                    "unitGrossWeightGrams": None,
                    "firstWeightGrams": None,
                    "stepWeightGrams": None,
                    "stepFeeCents": None,
                    "estimatedMinCents": 4000,
                    "estimatedMaxCents": 8000,
                    "logisticsNote": "安能/德邦快运专线到付，卸货后线下付给承运物流商",
                    "handlingTerms": "",
                },
                desired_freight,
            )
        )
        self.assertFalse(
            seed_demo.freight_policy_matches(
                {"mode": "FREIGHT_COLLECT", "estimatedMinCents": 3000, "estimatedMaxCents": 8000},
                desired_freight,
            )
        )

    def test_phase2_specs_cover_packaging_sample_single_unit_and_freight_modes(self) -> None:
        wholesale_by_sku = {item["skuCode"]: item for item in seed_demo.WHOLESALE_SPECS}
        expected_packaging = {
            "SKU-CUP-500": ("只", 500),
            "SKU-CUP-700": ("只", 500),
            "SKU-TAPE-45": ("卷", 72),
            "SKU-TAPE-60": ("卷", 54),
            "SKU-TAPE-SELF-DROP": ("卷", 60),
            "SKU-GLOVE-12": ("双", 12),
            "SKU-A4-70G": ("包", 8),
            "SKU-PEN-05-BLK": ("支", 12),
        }
        for sku, (unit, ratio) in expected_packaging.items():
            self.assertEqual(wholesale_by_sku[sku].get("baseUnit"), unit, sku)
            self.assertEqual(wholesale_by_sku[sku].get("unitsPerPackage"), ratio, sku)

        # Single-unit wholesale SKUs must not collide with Steps 7.2-7.8 paid orders
        for sku in ("SKU-TOOL-38", "SKU-PEN-05-BLK"):
            self.assertEqual(wholesale_by_sku[sku]["minOrderQty"], 1, sku)
            self.assertEqual(wholesale_by_sku[sku]["purchaseStep"], 1, sku)

        # Steps 7.2-7.8 paid order SKUs must keep default freight policy (no listing override)
        for protected_sku in ("SKU-BIN-60L", "SKU-SHELF-4T", "SKU-CUP-500", "SKU-TAPE-SELF-DROP"):
            self.assertNotIn("freightPolicy", wholesale_by_sku[protected_sku], protected_sku)

        # All 5 non-FIXED freight modes covered across wholesale & clearance specs
        modes = {
            item["freightPolicy"]["mode"]
            for item in (*seed_demo.WHOLESALE_SPECS, *seed_demo.CLEARANCE_SPECS)
            if item.get("freightPolicy")
        }
        self.assertEqual(
            modes,
            {"FREE", "PER_UNIT", "BY_WEIGHT", "FREIGHT_COLLECT", "NEGOTIATED_FREIGHT"},
        )


if __name__ == "__main__":
    unittest.main()
