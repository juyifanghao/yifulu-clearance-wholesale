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
            5,  # 1 definition + 4 call sites (Steps 7.2, 7.3, 7.4, 7.5)
            "Expected Steps 7.2-7.5 in tools/seed_demo.py to locate paid orders via find_seeded_paid_order()",
        )


if __name__ == "__main__":
    unittest.main()
