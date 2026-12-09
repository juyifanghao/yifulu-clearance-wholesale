#!/usr/bin/env python3
"""阶段 0 有状态随机命令序列测试器自检单元测试（unittest）。

覆盖：
1. 守恒检查器（ConservationOracle）故障注入验证：
   - 退款累计超实付 1 分钱（INV-2-REFUND-EXCEEDS-PAID）
   - 订单总价 != 货款 + 运费（INV-2-ORDER-TOTAL）
   - 同售后单重复成功退款（INV-2-DUPLICATE-REFUND）
   - 未实付/水单未核验订单进入发货态（INV-2-UNPAID-SHIPPABLE-OR-SHIPPED）
   - 模拟超卖 / available < 0（INV-3-STOCK-NON-NEGATIVE）
   - TAKE_ALL 清仓整批一物二卖（INV-3-TAKE-ALL-DOUBLE-SELL）
   - 取消/关单后预占库存未归还（INV-3-RESERVATION-CONSERVATION）
   - 签收越界与在途退款+全量收货“钱货双得”（INV-4-NO-MONEY-GOODS-DOUBLE-WIN）
   - 越权动作返回 200 或推进 version（INV-5-AUTHZ-REJECT / INV-5-AUTHZ-VERSION-UNCHANGED）
   - 服务返回 HTTP 500（INV-1-NO-500）
   - 同 Idempotency-Key 原样重放导致双倍扣库存/双倍退款、篡改载荷被 200 放行
2. 反例缩减器（shrink_counterexample）故障注入验证：
   - 45 步含大量无关噪声步骤的序列注入“超退 1 分钱 / 超卖”故障 -> 自动缩减至 <= 3 步
   - 缩减后序列可序列化为最小复现 JSON 并重新加载回放复现
3. 精确已知缺陷过滤器（apply_known_bug_filter）验证：仅豁免精确命中模式，绝不误放行其他违例。
4. 符号占位符解析器（resolve_symbols）验证。
"""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from verification.fuzzer.generator import StatefulFuzzSession, replay_recorded_steps, resolve_symbols
from verification.fuzzer.http_client import ActionStep, HttpClient, HttpRead500Error, HttpResult
from verification.fuzzer.oracle import (
    ConservationOracle,
    Violation,
    WorldSnapshot,
    apply_known_bug_filter,
)
from verification.fuzzer.scenario_setup import ActorAccount, WorldContext
from verification.fuzzer.shrinker import load_repro_file, save_repro_file, shrink_counterexample


def _healthy_snapshot() -> WorldSnapshot:
    """构造一份完全守恒的健康全局快照作为故障注入基准。"""
    return WorldSnapshot(
        orders=[
            {
                "id": "ord_1",
                "version": 3,
                "ownerId": "u_buyer_a",
                "merchantId": "m_self",
                "goodsCents": 10000,
                "freightCents": 500,
                "totalCents": 10500,
                "state": "ACTIVE",
                "paymentState": "PAID",
                "lines": [
                    {"lineId": "line_1", "listingId": "lot_ta_1", "stockId": "stock_ta_1", "quantity": 1}
                ],
                "shipped": {"line_1": 1},
                "received": {"line_1": 0},
                "refundBudget": {
                    "heldQty": {},
                    "paidQty": {},
                    "heldCents": {},
                    "paidCents": {},
                    "freightHeld": 0,
                    "freightPaid": 0,
                    "unshippedRefundedQty": {},
                    "inTransitRefundedQty": {},
                    "frozenUnshippedQty": {},
                    "frozenByShipment": {},
                },
            }
        ],
        payments=[
            {
                "id": "pay_1",
                "orderId": "ord_1",
                "channel": "WECHAT",
                "amountCents": 10500,
                "refundedCents": 0,
                "state": "SUCCEEDED",
            }
        ],
        vouchers=[],
        refunds=[],
        shipments=[
            {
                "id": "ship_1",
                "orderId": "ord_1",
                "quantities": {"line_1": 1},
                "received": {},
                "inTransitRefunded": {},
                "state": "SHIPPED",
            }
        ],
        aftersales=[],
        invoices=[],
        inventories={
            "stock_ta_1": {
                "id": "stock_ta_1",
                "onHand": 0,
                "reserved": 0,
                "sold": 1,
                "refundRestockQuota": 0,
            }
        },
    )


class ConservationOracleFaultInjectionTests(unittest.TestCase):
    """验证守恒检查器对各类注入故障都能准确捕获且对健康快照零误报。"""

    def setUp(self) -> None:
        self.oracle = ConservationOracle()

    def test_healthy_snapshot_has_zero_violations(self) -> None:
        snap = _healthy_snapshot()
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=10)
        self.assertEqual(violations, [])

    def test_detects_over_refund_by_one_cent(self) -> None:
        """故障注入：成功退款总额比实付多 1 分钱。"""
        snap = _healthy_snapshot()
        snap.refunds.append(
            {
                "id": "ref_over_1",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_1",
                "amountCents": 10501,
                "state": "SUCCEEDED",
            }
        )
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=12)
        ids = {v.invariant_id for v in violations}
        self.assertIn("INV-2-REFUND-EXCEEDS-PAID", ids)
        self.assertIn("INV-2-REFUND-EXCEEDS-PAYMENT", ids)

    def test_detects_order_total_mismatch(self) -> None:
        snap = _healthy_snapshot()
        snap.orders[0]["totalCents"] = 10501
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=3)
        self.assertIn("INV-2-ORDER-TOTAL", {v.invariant_id for v in violations})

    def test_detects_duplicate_succeeded_refund_for_same_aftersales(self) -> None:
        snap = _healthy_snapshot()
        snap.refunds.extend(
            [
                {"id": "ref_a", "orderId": "ord_1", "paymentId": "pay_1", "afterSalesId": "as_dup", "amountCents": 5000, "state": "SUCCEEDED"},
                {"id": "ref_b", "orderId": "ord_1", "paymentId": "pay_1", "afterSalesId": "as_dup", "amountCents": 5000, "state": "SUCCEEDED"},
            ]
        )
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=5)
        self.assertIn("INV-2-DUPLICATE-REFUND", {v.invariant_id for v in violations})

    def test_detects_unpaid_order_shipped(self) -> None:
        """故障注入：银行水单仅 SUBMITTED 未核验，但订单进入了 ACTIVE 并存在发货记录。"""
        snap = _healthy_snapshot()
        snap.orders[0]["paymentState"] = "UNPAID"
        snap.payments[0]["channel"] = "BANK"
        snap.payments[0]["state"] = "PENDING"
        snap.vouchers.append({"id": "v_1", "paymentId": "pay_1", "state": "SUBMITTED"})
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=6)
        self.assertIn("INV-2-UNPAID-SHIPPABLE-OR-SHIPPED", {v.invariant_id for v in violations})

    def test_detects_oversell_negative_available_stock(self) -> None:
        """故障注入：reserved > onHand 导致 available < 0（模拟超卖）。"""
        snap = _healthy_snapshot()
        snap.inventories["stock_ta_1"]["onHand"] = 1
        snap.inventories["stock_ta_1"]["reserved"] = 2
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=7)
        self.assertIn("INV-3-STOCK-NON-NEGATIVE", {v.invariant_id for v in violations})

    def test_detects_take_all_double_sell(self) -> None:
        """故障注入：TAKE_ALL 整批同时存在两笔未取消有效订单（一物二卖）。"""
        snap = _healthy_snapshot()
        snap.orders.append(
            {
                "id": "ord_2",
                "version": 1,
                "ownerId": "u_buyer_b",
                "merchantId": "m_self",
                "goodsCents": 10000,
                "freightCents": 500,
                "totalCents": 10500,
                "state": "PENDING_PAYMENT",
                "paymentState": "UNPAID",
                "lines": [
                    {"lineId": "line_2", "listingId": "lot_ta_1", "stockId": "stock_ta_1", "quantity": 1}
                ],
                "shipped": {},
                "received": {},
                "refundBudget": {},
            }
        )
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=8)
        self.assertIn("INV-3-TAKE-ALL-DOUBLE-SELL", {v.invariant_id for v in violations})

    def test_detects_leaked_reservation_after_cancel(self) -> None:
        """故障注入：订单已 CANCELLED，但库存 reserved 未归还仍为 1。"""
        snap = _healthy_snapshot()
        snap.orders[0]["state"] = "CANCELLED"
        snap.orders[0]["paymentState"] = "UNPAID"
        snap.orders[0]["shipped"] = {}
        snap.shipments = []
        snap.payments = []
        snap.inventories["stock_ta_1"]["onHand"] = 1
        snap.inventories["stock_ta_1"]["reserved"] = 1
        snap.inventories["stock_ta_1"]["sold"] = 0
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=9)
        self.assertIn("INV-3-RESERVATION-CONSERVATION", {v.invariant_id for v in violations})

    def test_detects_money_and_goods_double_win(self) -> None:
        """故障注入：在途仅退款冻结/已退 1 件的同时，包裹又确认收货 1 件（钱货双得）。"""
        snap = _healthy_snapshot()
        snap.orders[0]["received"] = {"line_1": 1}
        snap.orders[0]["refundBudget"]["inTransitRefundedQty"] = {"line_1": 1}
        snap.shipments[0]["received"] = {"line_1": 1}
        snap.shipments[0]["inTransitRefunded"] = {"line_1": 1}
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=11)
        self.assertIn("INV-4-NO-MONEY-GOODS-DOUBLE-WIN", {v.invariant_id for v in violations})

    def test_detects_http_500_and_unauthorized_200_and_version_bump(self) -> None:
        """故障注入：服务返回 500、越权请求返回 200 且推进目标资源版本。"""
        step_500 = ActionStep(index=4, kind="order_place", category="positive", actor="buyer_a", method="POST", path="/api/commands/order.place")
        res_500 = HttpResult(status=500, data={}, envelope={}, raw_text="NullPointerException", error_code="INTERNAL")
        v500 = self.oracle.check_step(step_500, res_500)
        self.assertIn("INV-1-NO-500", {v.invariant_id for v in v500})

        step_adv = ActionStep(
            index=5,
            kind="adv_cross_buyer_write",
            category="adversarial",
            actor="buyer_b",
            method="POST",
            path="/api/commands/order.cancel",
            target_kind="orders",
            target_id="ord_1",
        )
        res_200 = HttpResult(status=200, data={"id": "ord_1"}, envelope={}, raw_text="{}")
        v_adv = self.oracle.check_step(step_adv, res_200, before_target_version=2, after_target_version=3)
        ids = {v.invariant_id for v in v_adv}
        self.assertIn("INV-5-AUTHZ-REJECT", ids)
        self.assertIn("INV-5-AUTHZ-VERSION-UNCHANGED", ids)

    def test_detects_idempotency_double_deduction_and_tamper_accepted(self) -> None:
        step_replay = ActionStep(
            index=6,
            kind="adv_idempotency_exact_replay",
            category="adversarial",
            actor="buyer_a",
            method="POST",
            path="/api/commands/order.place",
            idempotency_key="k-1",
            meta={"original_status": 200, "original_resource_id": "ord_1"},
        )
        res_ok = HttpResult(status=200, data={"id": "ord_1"}, envelope={}, raw_text="{}")
        v_dup = self.oracle.check_step(
            step_replay,
            res_ok,
            replay_before={"inventory_signature": {"s1": (10, 1, 0)}, "refund_signature": []},
            replay_after={"inventory_signature": {"s1": (10, 2, 0)}, "refund_signature": [("r1", "SUCCEEDED", 100)]},
        )
        ids = {v.invariant_id for v in v_dup}
        self.assertIn("INV-5-IDEMPOTENCY-DOUBLE-STOCK", ids)
        self.assertIn("INV-5-IDEMPOTENCY-DOUBLE-REFUND", ids)

        step_tamper = ActionStep(
            index=7,
            kind="adv_idempotency_tampered_replay",
            category="adversarial",
            actor="buyer_a",
            method="POST",
            path="/api/commands/order.place",
            idempotency_key="k-1",
        )
        v_tamper = self.oracle.check_step(step_tamper, res_ok)
        self.assertIn("INV-5-IDEMPOTENCY-TAMPER-ACCEPTED", {v.invariant_id for v in v_tamper})

    def test_detects_bank_payment_succeeded_with_unverified_voucher(self) -> None:
        """MUST-FIX-2：BANK 支付单在仅有 SUBMITTED/REJECTED 水单、无 VERIFIED 水单时即进入 SUCCEEDED，必须捕获。"""
        snap = _healthy_snapshot()
        snap.payments[0]["channel"] = "BANK"
        snap.payments[0]["state"] = "SUCCEEDED"
        snap.vouchers = [
            {
                "id": "v_1",
                "paymentId": "pay_1",
                "state": "SUBMITTED",
            }
        ]
        violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=12)
        self.assertIn("INV-2-UNPAID-SHIPPABLE-OR-SHIPPED", {v.invariant_id for v in violations})

        # 负对照：核验水单为 VERIFIED 后应零违例
        snap.vouchers[0]["state"] = "VERIFIED"
        ok_violations = self.oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=13)
        self.assertEqual(ok_violations, [])

    def test_detects_receipt_during_open_aftersales_via_outbox_and_after_refund(self) -> None:
        """MUST-FIX-1：在途 REFUND_ONLY 开启后强行签收（含后续全额退款且 inTransitRefundedQty 为空）必捕获。"""
        # 场景 A：开启在途仅退款后立即签收（售后未结案）
        snap1 = _healthy_snapshot()
        snap1.orders[0]["state"] = "COMPLETED"
        snap1.orders[0]["received"] = {"line_1": 1}
        snap1.orders[0]["refundBudget"]["heldQty"] = {"line_1": 1}
        snap1.orders[0]["refundBudget"]["heldCents"] = {"line_1": 10000}
        snap1.shipments[0]["received"] = {"line_1": 1}
        snap1.shipments[0]["state"] = "RECEIVED"
        snap1.aftersales = [
            {
                "id": "as_intransit_1",
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "state": "APPLIED",
                "createdAt": "2026-12-05T10:00:00Z",
                "allocation": {"quantities": {"line_1": 1}, "cents": {"line_1": 10000}},
                "timeline": [
                    {"action": "OPENED", "targetState": "APPLIED", "occurredAt": "2026-12-05T10:00:00Z"}
                ],
            }
        ]
        snap1.outbox = [
            {
                "id": "evt_1",
                "eventType": "GoodsReceived",
                "aggregateId": "ship_1",
                "occurredAt": "2026-12-05T10:00:05Z",
            }
        ]
        v1 = self.oracle.check_global_snapshot(snap1, {"lot_ta_1"}, {"stock_ta_1"}, step_index=14)
        self.assertIn("INV-4-NO-MONEY-GOODS-DOUBLE-WIN", {v.invariant_id for v in v1})

        # 场景 B：随后财务确认全额退款（PendingLine.conflicting 致 inTransitRefundedQty 为空），仍必捕获钱货双得
        snap2 = _healthy_snapshot()
        snap2.orders[0]["state"] = "COMPLETED"
        snap2.orders[0]["received"] = {"line_1": 1}
        snap2.orders[0]["refundBudget"]["paidQty"] = {"line_1": 1}
        snap2.orders[0]["refundBudget"]["paidCents"] = {"line_1": 10000}
        snap2.shipments[0]["received"] = {"line_1": 1}
        snap2.shipments[0]["state"] = "RECEIVED"
        snap2.aftersales = [
            {
                "id": "as_intransit_1",
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "state": "REFUNDED",
                "createdAt": "2026-12-05T10:00:00Z",
                "allocation": {"quantities": {"line_1": 1}, "cents": {"line_1": 10000}},
                "timeline": [
                    {"action": "OPENED", "targetState": "APPLIED", "occurredAt": "2026-12-05T10:00:00Z"},
                    {"action": "REFUND_CONFIRMED", "targetState": "REFUNDED", "occurredAt": "2026-12-05T10:00:10Z"},
                ],
            }
        ]
        snap2.refunds = [
            {
                "id": "ref_1",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_intransit_1",
                "amountCents": 10000,
                "state": "SUCCEEDED",
            }
        ]
        snap2.outbox = [
            {
                "id": "evt_1",
                "eventType": "GoodsReceived",
                "aggregateId": "ship_1",
                "occurredAt": "2026-12-05T10:00:05Z",
            }
        ]
        v2 = self.oracle.check_global_snapshot(snap2, {"lot_ta_1"}, {"stock_ta_1"}, step_index=15)
        self.assertIn("INV-4-NO-MONEY-GOODS-DOUBLE-WIN", {v.invariant_id for v in v2})

        # 负对照：健康签收后（POST_RECEIPT）才发起 REFUND_ONLY 并退款，应零违例
        snap_ok = _healthy_snapshot()
        snap_ok.orders[0]["state"] = "COMPLETED"
        snap_ok.orders[0]["received"] = {"line_1": 1}
        snap_ok.orders[0]["refundBudget"]["paidQty"] = {"line_1": 1}
        snap_ok.orders[0]["refundBudget"]["paidCents"] = {"line_1": 10000}
        snap_ok.shipments[0]["received"] = {"line_1": 1}
        snap_ok.shipments[0]["state"] = "RECEIVED"
        snap_ok.aftersales = [
            {
                "id": "as_post_1",
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "state": "REFUNDED",
                "createdAt": "2026-12-05T10:00:08Z",
                "allocation": {"quantities": {"line_1": 1}, "cents": {"line_1": 10000}},
                "timeline": [
                    {"action": "OPENED", "targetState": "APPLIED", "occurredAt": "2026-12-05T10:00:08Z"},
                    {"action": "REFUND_CONFIRMED", "targetState": "REFUNDED", "occurredAt": "2026-12-05T10:00:12Z"},
                ],
            }
        ]
        snap_ok.payments[0]["refundedCents"] = 10000
        snap_ok.refunds = [
            {
                "id": "ref_ok",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_post_1",
                "amountCents": 10000,
                "state": "SUCCEEDED",
            }
        ]
        snap_ok.outbox = [
            {
                "id": "evt_ok",
                "eventType": "GoodsReceived",
                "aggregateId": "ship_1",
                "occurredAt": "2026-12-05T10:00:05Z",
            }
        ]
        self.assertEqual(
            self.oracle.check_global_snapshot(snap_ok, {"lot_ta_1"}, {"stock_ta_1"}, step_index=16),
            [],
        )

    def test_detects_open_pre_receipt_refund_only_double_win_without_outbox(self) -> None:
        """无 outbox 快照下，基于真实 17 字段线协议 + 黑盒观测 PRE_RECEIPT 请求仍捕获钱货双得。"""
        snap = _healthy_snapshot()
        snap.orders[0]["received"] = {"line_1": 1}
        snap.shipments[0]["received"] = {"line_1": 1}
        snap.aftersales = [
            {
                "id": "as_pre_1",
                "version": 0,
                "ownerId": "u_ba",
                "merchantId": "m_self",
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "allocation": {"quantities": {"line_1": 1}, "cents": {"line_1": 10000}, "freightCents": 0},
                "reason": "在途仅退款",
                "evidenceIds": [],
                "state": "APPLIED",
                "decisionReason": "",
                "returnCarrier": "",
                "returnTracking": "",
                "createdAt": "2026-12-05T10:00:00Z",
                "reviewDeadline": "2026-12-07T10:00:00Z",
                "timeline": [],
                "legacyRestockSource": False,
            }
        ]
        obs = {
            "as_pre_1": {
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "refundPool": "PRE_RECEIPT",
                "shipmentId": None,
                "quantities": {"line_1": 1},
            }
        }
        vs = self.oracle.check_global_snapshot(
            snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=17, observed_aftersales=obs
        )
        self.assertIn("INV-4-NO-MONEY-GOODS-DOUBLE-WIN", {v.invariant_id for v in vs})

    def test_detects_idempotency_replayed_flag_false_and_tamper_version_bump(self) -> None:
        """SHOULD-FIX-3：重放缺少 replayed=true 或篡改被拒却推进 version 均应捕获。"""
        step_replay = ActionStep(
            index=6,
            kind="adv_idempotency_exact_replay",
            category="adversarial",
            actor="buyer_a",
            method="POST",
            path="/api/commands/order.place",
            idempotency_key="k-flag",
            meta={"original_status": 200, "original_resource_id": "ord_1"},
        )
        res_not_replayed = HttpResult(
            status=200,
            data={"id": "ord_1"},
            envelope={"replayed": False, "data": {"id": "ord_1"}},
            raw_text="{}",
            replayed=False,
        )
        vs_flag = self.oracle.check_step(step_replay, res_not_replayed)
        self.assertIn("INV-5-IDEMPOTENCY-REPLAYED-FLAG", {v.invariant_id for v in vs_flag})

        step_tamper = ActionStep(
            index=7,
            kind="adv_idempotency_tampered_replay",
            category="adversarial",
            actor="buyer_a",
            method="POST",
            path="/api/commands/order.cancel",
            idempotency_key="k-flag",
            target_kind="orders",
            target_id="ord_1",
        )
        res_409 = HttpResult(status=409, data={}, envelope={}, raw_text="{}", error_code="IDEMPOTENCY_CONFLICT")
        vs_ver = self.oracle.check_step(step_tamper, res_409, before_target_version=1, after_target_version=2)
        self.assertIn("INV-5-IDEMPOTENCY-TAMPER-VERSION", {v.invariant_id for v in vs_ver})

    def test_known_bug_filter_is_exact_only_and_rejects_empty_rules(self) -> None:
        bugs = [
            {},
            {"id": "BAD-BROAD", "invariantId": "INV-2-ORDER-TOTAL"},
            {
                "id": "BUG-DEMO-01",
                "invariantId": "INV-2-ORDER-TOTAL",
                "actionKind": "order_place",
                "messageContains": "ord_special",
            },
        ]
        v_match = Violation("INV-2-ORDER-TOTAL", "money", "订单 ord_special 金额不守恒", 1, action_kind="order_place")
        v_other = Violation("INV-2-ORDER-TOTAL", "money", "订单 ord_normal 金额不守恒", 2, action_kind="order_place")
        v_other_inv = Violation("INV-3-STOCK-NON-NEGATIVE", "inventory", "ord_special 超卖", 3, action_kind="order_place")
        apply_known_bug_filter([v_match, v_other, v_other_inv], bugs)
        self.assertTrue(v_match.exempted)
        self.assertEqual(v_match.known_bug_id, "BUG-DEMO-01")
        self.assertFalse(v_other.exempted)
        self.assertFalse(v_other_inv.exempted)


class ShrinkerFaultInjectionTests(unittest.TestCase):
    """验证反例自动缩减器（ddmin + 单步剪枝）能显著压缩长序列并输出可回放最小复现包。"""

    def test_shrinks_45_step_over_refund_sequence_to_minimal_3_steps(self) -> None:
        """在 45 步随机噪声序列中，仅步骤 5、19、37 共同导致“退款超实付 1 分钱”，验证缩减至精确 3 步。"""
        oracle = ConservationOracle()
        steps: list[ActionStep] = []
        for i in range(45):
            if i == 5:
                kind = "fault_place_order"
            elif i == 19:
                kind = "fault_pay_order"
            elif i == 37:
                kind = "fault_over_refund_1cent"
            else:
                kind = f"noise_action_{i % 6}"
            steps.append(
                ActionStep(
                    index=i,
                    kind=kind,
                    category="positive",
                    actor="buyer_a",
                    method="POST",
                    path=f"/api/commands/{kind}",
                    payload={"seq": i},
                )
            )

        def replay_stub(candidate: list[ActionStep]) -> Violation | None:
            """状态桩：只有按序包含 place -> pay -> over_refund 才注入超退 1 分钱故障。"""
            placed = False
            paid = False
            over_refunded = False
            for st in candidate:
                if st.kind == "fault_place_order":
                    placed = True
                elif st.kind == "fault_pay_order" and placed:
                    paid = True
                elif st.kind == "fault_over_refund_1cent" and paid:
                    over_refunded = True
                if over_refunded:
                    snap = _healthy_snapshot()
                    snap.refunds.append(
                        {
                            "id": "ref_stub",
                            "orderId": "ord_1",
                            "paymentId": "pay_1",
                            "afterSalesId": "as_stub",
                            "amountCents": 10501,
                            "state": "SUCCEEDED",
                        }
                    )
                    vs = oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=st.index, action_kind=st.kind)
                    if vs:
                        return vs[0]
            return None

        initial = replay_stub(steps)
        self.assertIsNotNone(initial)
        assert initial is not None
        result = shrink_counterexample(steps, initial, replay_stub, max_attempts=80)

        self.assertEqual(result.original_length, 45)
        self.assertEqual(result.shrunk_length, 3)
        self.assertEqual(
            [s.kind for s in result.minimal_steps],
            ["fault_place_order", "fault_pay_order", "fault_over_refund_1cent"],
        )
        # 验证最小复现包落盘与重新加载后可复现同一违例
        with tempfile.TemporaryDirectory() as tmp:
            repro_file = save_repro_file(Path(tmp) / "repro.json", result.to_repro_payload(seed=2026))
            loaded_seed, loaded_steps, _ = load_repro_file(repro_file)
            self.assertEqual(loaded_seed, 2026)
            self.assertEqual(len(loaded_steps), 3)
            reproduced = replay_stub(loaded_steps)
            self.assertIsNotNone(reproduced)
            assert reproduced is not None
            self.assertEqual(reproduced.invariant_id, initial.invariant_id)

    def test_resolve_symbols_nested_and_missing(self) -> None:
        symbols = {"order:0": "ord_abc", "order:0:line:0": "ln_1"}
        val, ok = resolve_symbols(
            {"orderId": "{{order:0}}", "quantities": {"{{order:0:line:0}}": 2}, "path": "/api/{{order:0}}/x"},
            symbols,
        )
        self.assertTrue(ok)
        self.assertEqual(val, {"orderId": "ord_abc", "quantities": {"ln_1": 2}, "path": "/api/ord_abc/x"})

        _, ok_missing = resolve_symbols({"orderId": "{{order:99}}"}, symbols)
        self.assertFalse(ok_missing)

    def test_replay_recorded_steps_refreshes_idem_id_and_preserves_symbols_during_shrink(self) -> None:
        """MUST-FIX-3 & MUST-FIX-4：基于真实 replay_recorded_steps 的回放与缩减测试。

        验证：
        1. 干净回放环境产出新 UUID 时，adv_idempotency_exact_replay 自动使用本会话 ID，不误报 INV-5-IDEMPOTENCY-RESOURCE；
        2. 剔除前置无关实体创建（quote:0/order:0）后，后续步骤仍将新实体精确绑定回原 produced_symbol（quote:1/order:1），
           绝不发生符号移位，5 步含噪序列稳定缩减为精确 3 步。
        """

        def make_fake_world() -> WorldContext:
            return WorldContext(
                seed=99,
                namespace="ns-test",
                actors={
                    "root": ActorAccount("root", "root", "pw", "u_root", "tok_root"),
                    "buyer_a": ActorAccount("buyer_a", "ba", "pw", "u_ba", "tok_ba"),
                    "buyer_b": ActorAccount("buyer_b", "bb", "pw", "u_bb", "tok_bb"),
                    "seller_self": ActorAccount("seller_self", "ss", "pw", "u_ss", "tok_ss"),
                    "supplier_user": ActorAccount("supplier_user", "sup", "pw", "u_sup", "tok_sup"),
                },
                merchants={"seller_self": {"id": "m_self"}},
                pickup_points={},
                suppliers={},
                listings={},
                evidence={},
                invoice_profiles={},
                take_all_listing_ids=set(),
                tracked_stock_ids=set(),
                future_iso="2027-01-01T00:00:00Z",
            )

        class FakeReplayClient:
            """模拟一个全新 JVM 实例：每次运行生成全新前缀随机 UUID，并对 buyer_b 的越权撤单返回 200 故障。"""

            def __init__(self, run_tag: str, inject_authz_bug: bool = True) -> None:
                self.run_tag = run_tag
                self.inject_authz_bug = inject_authz_bug
                self.seq = 0
                self.receipts: dict[str, dict] = {}
                self.quotes: dict[str, dict] = {}
                self.orders: dict[str, dict] = {}

            def request(
                self,
                method: str,
                path: str,
                payload=None,
                token=None,
                idempotency_key=None,
                extra_headers=None,
            ) -> HttpResult:
                if idempotency_key and idempotency_key in self.receipts:
                    saved = self.receipts[idempotency_key]
                    return HttpResult(
                        status=200,
                        data=saved,
                        envelope={"replayed": True, "data": saved},
                        raw_text="{}",
                        replayed=True,
                    )
                self.seq += 1
                if path == "/api/commands/checkout.preview":
                    qid = f"quote_{self.run_tag}_{self.seq}"
                    doc = {"id": qid, "version": 0}
                    self.quotes[qid] = doc
                    if idempotency_key:
                        self.receipts[idempotency_key] = doc
                    return HttpResult(status=200, data=doc, envelope={"replayed": False, "data": doc}, raw_text="{}", replayed=False)
                if path == "/api/commands/order.place":
                    qid = (payload or {}).get("checkoutQuoteId")
                    if qid not in self.quotes:
                        return HttpResult(status=404, data={}, envelope={}, raw_text="{}", error_code="NOT_FOUND")
                    oid = f"ord_{self.run_tag}_{self.seq}"
                    owner = "u_ba" if token == "tok_ba" else "u_bb"
                    doc = {
                        "id": oid,
                        "version": 0,
                        "ownerId": owner,
                        "merchantId": "m_self",
                        "goodsCents": 1000,
                        "freightCents": 0,
                        "totalCents": 1000,
                        "state": "PENDING_PAYMENT",
                        "paymentState": "UNPAID",
                        "lines": [{"lineId": f"ln_{self.run_tag}_{self.seq}", "listingId": "l1", "stockId": "s1", "quantity": 1}],
                        "shipped": {},
                        "received": {},
                        "refundBudget": {},
                    }
                    self.orders[oid] = doc
                    if idempotency_key:
                        self.receipts[idempotency_key] = doc
                    return HttpResult(status=200, data=doc, envelope={"replayed": False, "data": doc}, raw_text="{}", replayed=False)
                if path == "/api/commands/order.cancel":
                    oid = (payload or {}).get("orderId")
                    order = self.orders.get(oid)
                    if not order:
                        return HttpResult(status=404, data={}, envelope={}, raw_text="{}", error_code="NOT_FOUND")
                    if self.inject_authz_bug:
                        return HttpResult(status=200, data=order, envelope={"replayed": False, "data": order}, raw_text="{}", replayed=False)
                    return HttpResult(status=403, data={}, envelope={}, raw_text="{}", error_code="FORBIDDEN")
                return HttpResult(status=200, data={}, envelope={}, raw_text="{}")

            def query_all(self, view: str, token: str, scope: str = "platform", merchant_id=None):
                if view == "orders":
                    return list(self.orders.values())
                return []

            def get_resource(self, kind: str, resource_id: str, token: str) -> HttpResult:
                if kind == "orders" and resource_id in self.orders:
                    return HttpResult(status=200, data=self.orders[resource_id], envelope={}, raw_text="{}")
                return HttpResult(status=404, data={}, envelope={}, raw_text="{}")

        oracle = ConservationOracle()
        # 构造含 2 步无关前置实体 + 1 步含旧 JVM 随机 UUID 的幂等重放 + 3 步真正触发违例的 6 步序列
        recorded_steps = [
            ActionStep(
                index=0,
                kind="checkout_preview",
                category="positive",
                actor="buyer_a",
                method="POST",
                path="/api/commands/checkout.preview",
                payload={"item": "a"},
                idempotency_key="k-q0",
                meta={
                    "symbolic_path": "/api/commands/checkout.preview",
                    "symbolic_payload": {"item": "a"},
                    "produced_symbol": "quote:0",
                },
            ),
            ActionStep(
                index=1,
                kind="adv_idempotency_exact_replay",
                category="adversarial",
                actor="buyer_a",
                method="POST",
                path="/api/commands/checkout.preview",
                payload={"item": "a"},
                idempotency_key="k-q0",
                meta={
                    "symbolic_path": "/api/commands/checkout.preview",
                    "symbolic_payload": {"item": "a"},
                    # 模拟原 JVM 的旧随机 UUID（新实例绝不会产生相同 ID）
                    "original_status": 200,
                    "original_resource_id": "quote_OLD_JVM_999999",
                },
            ),
            ActionStep(
                index=2,
                kind="order_place",
                category="positive",
                actor="buyer_a",
                method="POST",
                path="/api/commands/order.place",
                payload={"checkoutQuoteId": "quote_OLD_0"},
                idempotency_key="k-o0",
                meta={
                    "symbolic_path": "/api/commands/order.place",
                    "symbolic_payload": {"checkoutQuoteId": "{{quote:0}}"},
                    "produced_symbol": "order:0",
                    "produced_line_symbols": ["order:0:line:0"],
                },
            ),
            ActionStep(
                index=3,
                kind="checkout_preview",
                category="positive",
                actor="buyer_b",
                method="POST",
                path="/api/commands/checkout.preview",
                payload={"item": "b"},
                idempotency_key="k-q1",
                meta={
                    "symbolic_path": "/api/commands/checkout.preview",
                    "symbolic_payload": {"item": "b"},
                    "produced_symbol": "quote:1",
                },
            ),
            ActionStep(
                index=4,
                kind="order_place",
                category="positive",
                actor="buyer_b",
                method="POST",
                path="/api/commands/order.place",
                payload={"checkoutQuoteId": "quote_OLD_1"},
                idempotency_key="k-o1",
                meta={
                    "symbolic_path": "/api/commands/order.place",
                    "symbolic_payload": {"checkoutQuoteId": "{{quote:1}}"},
                    "produced_symbol": "order:1",
                    "produced_line_symbols": ["order:1:line:0"],
                },
            ),
            ActionStep(
                index=5,
                kind="adv_cross_buyer_write",
                category="adversarial",
                actor="buyer_a",
                method="POST",
                path="/api/commands/order.cancel",
                payload={"orderId": "ord_OLD_1"},
                idempotency_key="k-adv-cancel",
                target_kind="orders",
                target_id="ord_OLD_1",
                meta={
                    "symbolic_path": "/api/commands/order.cancel",
                    "symbolic_payload": {"orderId": "{{order:1}}"},
                    "symbolic_target_id": "{{order:1}}",
                },
            ),
        ]

        # 1. 在已修复后端上回放完整 6 步（含 step 1 旧 UUID 幂等重放），绝不能假阳性报错
        v_clean = replay_recorded_steps(
            FakeReplayClient("CLEAN", inject_authz_bug=False),  # type: ignore[arg-type]
            make_fake_world(),
            oracle,
            seed=99,
            steps=recorded_steps,
            check_every=1,
        )
        self.assertIsNone(v_clean)

        # 2. 在含缺陷后端上回放并缩减：必须跳过旧 UUID 假阳性并消除符号移位，精确缩减为 3 步 [3, 4, 5]
        attempt = [0]

        def replay_buggy(cand: list[ActionStep]) -> Violation | None:
            attempt[0] += 1
            return replay_recorded_steps(
                FakeReplayClient(f"RUN{attempt[0]}", inject_authz_bug=True),  # type: ignore[arg-type]
                make_fake_world(),
                oracle,
                seed=99,
                steps=cand,
                check_every=1,
            )

        initial_v = replay_buggy(recorded_steps)
        self.assertIsNotNone(initial_v)
        assert initial_v is not None
        self.assertEqual(initial_v.invariant_id, "INV-5-AUTHZ-REJECT")

        shrunk = shrink_counterexample(recorded_steps, initial_v, replay_buggy, max_attempts=30)
        self.assertEqual(shrunk.original_length, 6)
        self.assertEqual(shrunk.shrunk_length, 3)
        self.assertEqual(
            [s.idempotency_key for s in shrunk.minimal_steps],
            ["k-q1", "k-o1", "k-adv-cancel"],
        )

    def test_cancelled_pickup_shipment_zero_false_positive_and_received_violation(self) -> None:
        """MUST-FIX-1：READY 自提单未核销全退进入 CANCELLED 保留 quantities 快照时零误报，但若含非零签收必报越界。"""
        snap = _healthy_snapshot()
        snap.orders[0]["state"] = "CLOSED"
        snap.orders[0]["shipped"] = {}
        snap.orders[0]["received"] = {}
        snap.orders[0]["refundBudget"]["paidQty"] = {"line_1": 1}
        snap.orders[0]["refundBudget"]["paidCents"] = {"line_1": 10000}
        snap.orders[0]["refundBudget"]["unshippedRefundedQty"] = {"line_1": 1}
        snap.shipments[0]["method"] = "PICKUP"
        snap.shipments[0]["state"] = "CANCELLED"
        snap.shipments[0]["quantities"] = {"line_1": 1}
        snap.shipments[0]["received"] = {}
        snap.payments[0]["refundedCents"] = 10000
        snap.aftersales = [
            {
                "id": "as_pickup_cancel",
                "version": 2,
                "ownerId": "u_ba",
                "merchantId": "m_self",
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "allocation": {"quantities": {"line_1": 1}, "cents": {"line_1": 10000}, "freightCents": 0},
                "reason": "未核销自提全退",
                "evidenceIds": [],
                "state": "REFUNDED",
                "decisionReason": "",
                "returnCarrier": "",
                "returnTracking": "",
                "createdAt": "2026-12-05T10:00:00Z",
                "reviewDeadline": "2026-12-07T10:00:00Z",
                "timeline": [
                    {"action": "OPENED", "targetState": "APPLIED", "occurredAt": "2026-12-05T10:00:00Z"},
                    {"action": "REFUND_CONFIRMED", "targetState": "REFUNDED", "occurredAt": "2026-12-05T10:00:05Z"},
                ],
                "legacyRestockSource": False,
            }
        ]
        snap.refunds = [
            {
                "id": "ref_pickup_cancel",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_pickup_cancel",
                "amountCents": 10000,
                "state": "SUCCEEDED",
            }
        ]
        obs_pickup = {
            "as_pickup_cancel": {
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "refundPool": "PRE_RECEIPT",
                "shipmentId": None,
                "quantities": {"line_1": 1},
            }
        }
        oracle = ConservationOracle()
        self.assertEqual(
            oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=20, observed_aftersales=obs_pickup),
            [],
        )

        # 若 CANCELLED 包裹出现非零签收量，必须报 INV-4-SHIPMENT-BOUNDS
        snap.shipments[0]["received"] = {"line_1": 1}
        v_bad = oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=21, observed_aftersales=obs_pickup)
        self.assertIn("INV-4-SHIPMENT-BOUNDS", {v.invariant_id for v in v_bad})

    def test_detects_post_refund_receipt_double_win_when_intransit_counter_missing(self) -> None:
        """MUST-FIX-2：在途 REFUND_ONLY 结案漏写 inTransitRefunded，事后确认收货达成 100% 钱货双得必捕获。"""
        oracle = ConservationOracle()
        # 1. 纯黑盒出箱因果（不依赖 refundTarget）：售后开启早于整单首条 GoodsReceived，退款结案后才全量签收
        snap = _healthy_snapshot()
        snap.orders[0]["state"] = "COMPLETED"
        snap.orders[0]["received"] = {"line_1": 1}
        snap.orders[0]["refundBudget"]["paidQty"] = {"line_1": 1}
        snap.orders[0]["refundBudget"]["paidCents"] = {"line_1": 10000}
        snap.shipments[0]["received"] = {"line_1": 1}
        snap.shipments[0]["state"] = "RECEIVED"
        snap.aftersales = [
            {
                "id": "as_post_recv_bug",
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "state": "REFUNDED",
                "createdAt": "2026-12-05T10:00:00Z",
                "allocation": {"quantities": {"line_1": 1}, "cents": {"line_1": 10000}},
                "timeline": [
                    {"action": "OPENED", "targetState": "APPLIED", "occurredAt": "2026-12-05T10:00:00Z"},
                    {"action": "REFUND_CONFIRMED", "targetState": "REFUNDED", "occurredAt": "2026-12-05T10:00:05Z"},
                ],
            }
        ]
        snap.refunds = [
            {
                "id": "ref_bug",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_post_recv_bug",
                "amountCents": 10000,
                "state": "SUCCEEDED",
            }
        ]
        snap.outbox = [
            {
                "id": "evt_late_recv",
                "eventType": "GoodsReceived",
                "aggregateId": "ship_1",
                "occurredAt": "2026-12-05T10:00:10Z",
            }
        ]
        v_bug = oracle.check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=22)
        self.assertIn("INV-4-NO-MONEY-GOODS-DOUBLE-WIN", {v.invariant_id for v in v_bug})

        # 2. 负对照：2 件商品先签收前退 1 件并结案，事后仅签收剩余 1 件（1 + 1 <= 2），零误报
        snap_partial_ok = _healthy_snapshot()
        snap_partial_ok.orders[0]["lines"][0]["quantity"] = 2
        snap_partial_ok.orders[0]["shipped"] = {"line_1": 1}
        snap_partial_ok.orders[0]["received"] = {"line_1": 1}
        snap_partial_ok.orders[0]["state"] = "COMPLETED"
        snap_partial_ok.orders[0]["refundBudget"]["paidQty"] = {"line_1": 1}
        snap_partial_ok.orders[0]["refundBudget"]["paidCents"] = {"line_1": 5000}
        snap_partial_ok.orders[0]["refundBudget"]["unshippedRefundedQty"] = {"line_1": 1}
        snap_partial_ok.shipments[0]["quantities"] = {"line_1": 1}
        snap_partial_ok.shipments[0]["received"] = {"line_1": 1}
        snap_partial_ok.shipments[0]["state"] = "RECEIVED"
        snap_partial_ok.aftersales = [
            {
                "id": "as_partial_pre",
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "state": "REFUNDED",
                "createdAt": "2026-12-05T10:00:00Z",
                "allocation": {"quantities": {"line_1": 1}, "cents": {"line_1": 5000}},
                "timeline": [
                    {"action": "OPENED", "targetState": "APPLIED", "occurredAt": "2026-12-05T10:00:00Z"},
                    {"action": "REFUND_CONFIRMED", "targetState": "REFUNDED", "occurredAt": "2026-12-05T10:00:05Z"},
                ],
            }
        ]
        snap_partial_ok.payments[0]["refundedCents"] = 5000
        snap_partial_ok.refunds = [
            {
                "id": "ref_partial",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_partial_pre",
                "amountCents": 5000,
                "state": "SUCCEEDED",
            }
        ]
        snap_partial_ok.outbox = [
            {
                "id": "evt_recv_rem",
                "eventType": "GoodsReceived",
                "aggregateId": "ship_1",
                "occurredAt": "2026-12-05T10:00:10Z",
            }
        ]
        obs_partial = {
            "as_partial_pre": {
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "refundPool": "PRE_RECEIPT",
                "shipmentId": None,
                "quantities": {"line_1": 1},
            }
        }
        self.assertEqual(
            oracle.check_global_snapshot(
                snap_partial_ok, {"lot_ta_1"}, {"stock_ta_1"}, step_index=23, observed_aftersales=obs_partial
            ),
            [],
        )

        # 3. 真实 17 字段线协议多包裹场景（严禁伪造 refundTarget）：
        #    包裹 1 先签收，包裹 2 在途退款漏写 inTransitRefunded 后事后签收，借黑盒观测 shipmentId 必捕获
        snap_multi = _healthy_snapshot()
        snap_multi.orders[0]["lines"][0]["quantity"] = 2
        snap_multi.orders[0]["shipped"] = {"line_1": 2}
        snap_multi.orders[0]["received"] = {"line_1": 2}
        snap_multi.orders[0]["state"] = "COMPLETED"
        snap_multi.orders[0]["refundBudget"]["paidQty"] = {"line_1": 1}
        snap_multi.orders[0]["refundBudget"]["paidCents"] = {"line_1": 5000}
        snap_multi.payments[0]["refundedCents"] = 5000
        snap_multi.refunds = [
            {
                "id": "ref_ship2",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_ship2_intransit",
                "amountCents": 5000,
                "state": "SUCCEEDED",
            }
        ]
        snap_multi.shipments = [
            {
                "id": "ship_1",
                "orderId": "ord_1",
                "quantities": {"line_1": 1},
                "received": {"line_1": 1},
                "inTransitRefunded": {},
                "state": "RECEIVED",
            },
            {
                "id": "ship_2",
                "orderId": "ord_1",
                "quantities": {"line_1": 1},
                "received": {"line_1": 1},
                "inTransitRefunded": {},
                "state": "RECEIVED",
            },
        ]
        # 严格对齐 CommandResponses.AfterSalesCase 的真实 17 字段线格式
        snap_multi.aftersales = [
            {
                "id": "as_ship2_intransit",
                "version": 2,
                "ownerId": "u_ba",
                "merchantId": "m_self",
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "allocation": {"quantities": {"line_1": 1}, "cents": {"line_1": 5000}, "freightCents": 0},
                "reason": "在途包裹 2 仅退款",
                "evidenceIds": [],
                "state": "REFUNDED",
                "decisionReason": "",
                "returnCarrier": "",
                "returnTracking": "",
                "createdAt": "2026-12-05T10:00:06Z",
                "reviewDeadline": "2026-12-07T10:00:06Z",
                "timeline": [
                    {"action": "OPENED", "targetState": "APPLIED", "occurredAt": "2026-12-05T10:00:06Z"},
                    {"action": "REFUND_CONFIRMED", "targetState": "REFUNDED", "occurredAt": "2026-12-05T10:00:08Z"},
                ],
                "legacyRestockSource": False,
            }
        ]
        snap_multi.outbox = [
            {"id": "e1", "eventType": "GoodsReceived", "aggregateId": "ship_1", "occurredAt": "2026-12-05T10:00:02Z"},
            {"id": "e2", "eventType": "GoodsReceived", "aggregateId": "ship_2", "occurredAt": "2026-12-05T10:00:12Z"},
        ]
        obs_multi = {
            "as_ship2_intransit": {
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "refundPool": "PRE_RECEIPT",
                "shipmentId": "ship_2",
                "quantities": {"line_1": 1},
            }
        }
        v_multi = oracle.check_global_snapshot(
            snap_multi, {"lot_ta_1"}, {"stock_ta_1"}, step_index=24, observed_aftersales=obs_multi
        )
        dw_multi = [v for v in v_multi if v.invariant_id == "INV-4-NO-MONEY-GOODS-DOUBLE-WIN"]
        self.assertGreaterEqual(len(dw_multi), 2)  # 包裹级与订单行级均命中
        self.assertTrue(any(v.details.get("shipmentId") == "ship_2" for v in dw_multi))

        # 4. 健康多包裹负对照：包裹 1 签收后走 POST_RECEIPT REFUND_ONLY，随后签收包裹 2，零误报
        obs_multi_post_ok = {
            "as_ship2_intransit": {
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "refundPool": "POST_RECEIPT",
                "shipmentId": None,
                "quantities": {"line_1": 1},
            }
        }
        self.assertEqual(
            oracle.check_global_snapshot(
                snap_multi, {"lot_ta_1"}, {"stock_ta_1"}, step_index=24, observed_aftersales=obs_multi_post_ok
            ),
            [],
        )

        # 5. 部分发货单包裹场景：订单 4 件仅发 S1(2 件)，对 S1 在途退 2 件漏写 inTransitRefunded 后签收 S1(2 件)
        #    订单行级 received(2)+preReceipt(2)<=qty(4) 放行，必须由包裹级 sr(2)+proven_sir(2)>sq(2) 精准捕获
        snap_part_ship = _healthy_snapshot()
        snap_part_ship.orders[0]["lines"][0]["quantity"] = 4
        snap_part_ship.orders[0]["shipped"] = {"line_1": 2}
        snap_part_ship.orders[0]["received"] = {"line_1": 2}
        snap_part_ship.orders[0]["refundBudget"]["paidQty"] = {"line_1": 2}
        snap_part_ship.orders[0]["refundBudget"]["paidCents"] = {"line_1": 5000}
        snap_part_ship.payments[0]["refundedCents"] = 5000
        snap_part_ship.refunds = [
            {
                "id": "ref_part_ship",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_part_ship",
                "amountCents": 5000,
                "state": "SUCCEEDED",
            }
        ]
        snap_part_ship.shipments = [
            {
                "id": "ship_1",
                "orderId": "ord_1",
                "quantities": {"line_1": 2},
                "received": {"line_1": 2},
                "inTransitRefunded": {},
                "state": "RECEIVED",
            }
        ]
        snap_part_ship.aftersales = [
            {
                "id": "as_part_ship",
                "version": 2,
                "ownerId": "u_ba",
                "merchantId": "m_self",
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "allocation": {"quantities": {"line_1": 2}, "cents": {"line_1": 5000}, "freightCents": 0},
                "reason": "部分发货在途仅退款",
                "evidenceIds": [],
                "state": "REFUNDED",
                "decisionReason": "",
                "returnCarrier": "",
                "returnTracking": "",
                "createdAt": "2026-12-05T10:00:00Z",
                "reviewDeadline": "2026-12-07T10:00:00Z",
                "timeline": [
                    {"action": "OPENED", "targetState": "APPLIED", "occurredAt": "2026-12-05T10:00:00Z"},
                    {"action": "REFUND_CONFIRMED", "targetState": "REFUNDED", "occurredAt": "2026-12-05T10:00:05Z"},
                ],
                "legacyRestockSource": False,
            }
        ]
        snap_part_ship.outbox = [
            {"id": "e_ps", "eventType": "GoodsReceived", "aggregateId": "ship_1", "occurredAt": "2026-12-05T10:00:10Z"},
        ]
        obs_part_ship = {
            "as_part_ship": {
                "orderId": "ord_1",
                "type": "REFUND_ONLY",
                "refundPool": "PRE_RECEIPT",
                "shipmentId": "ship_1",
                "quantities": {"line_1": 2},
            }
        }
        v_part_ship = oracle.check_global_snapshot(
            snap_part_ship, {"lot_ta_1"}, {"stock_ta_1"}, step_index=24, observed_aftersales=obs_part_ship
        )
        dw_part = [v for v in v_part_ship if v.invariant_id == "INV-4-NO-MONEY-GOODS-DOUBLE-WIN"]
        self.assertEqual(len(dw_part), 1)
        self.assertEqual(dw_part[0].details.get("shipmentId"), "ship_1")
        self.assertEqual(dw_part[0].details.get("provenInTransitRefunded"), 2)

    def test_detects_duplicate_succeeded_payments_and_caps_refund_ceiling(self) -> None:
        """SHOULD-FIX-2：同订单多笔 SUCCEEDED 支付单必捕获，且不得抬高 paid_cap 掩盖超额退款。"""
        snap = _healthy_snapshot()
        snap.payments.append(
            {
                "id": "pay_dup_2",
                "orderId": "ord_1",
                "channel": "WECHAT",
                "amountCents": 10500,
                "refundedCents": 0,
                "state": "SUCCEEDED",
            }
        )
        snap.refunds = [
            {
                "id": "ref_over",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_1",
                "amountCents": 10501,
                "state": "SUCCEEDED",
            }
        ]
        v = ConservationOracle().check_global_snapshot(snap, {"lot_ta_1"}, {"stock_ta_1"}, step_index=25)
        ids = {x.invariant_id for x in v}
        self.assertIn("INV-2-DUPLICATE-OR-EXCESS-PAYMENT", ids)
        self.assertIn("INV-2-REFUND-EXCEEDS-PAID", ids)

    def test_query_all_handles_http_500_and_page_truncation_guard(self) -> None:
        """SHOULD-FIX-3：query_all 遇 HTTP 500 抛 HttpRead500Error、游标超上限显式报错不静默截断。"""
        client_500 = HttpClient("http://127.0.0.1:1")
        client_500.request = lambda *a, **kw: HttpResult(  # type: ignore[method-assign]
            status=500, data={}, envelope={}, raw_text="boom", error_code="INTERNAL_ERROR"
        )
        with self.assertRaises(HttpRead500Error) as ctx:
            client_500.query_all("orders", "tok")
        self.assertEqual(ctx.exception.status, 500)

        client_loop = HttpClient("http://127.0.0.1:1")
        client_loop.request = lambda *a, **kw: HttpResult(  # type: ignore[method-assign]
            status=200, data={"items": [{"id": "x"}], "nextCursor": "more"}, envelope={}, raw_text="{}"
        )
        with self.assertRaises(RuntimeError) as ctx2:
            client_loop.query_all("outbox", "tok", max_pages=2)
        self.assertIn("禁止静默截断", str(ctx2.exception))

    def test_replay_skips_adv_wrong_pickup_code_when_not_ready(self) -> None:
        """MUST-FIX-3：回放阶段仅当目标自提单处于 READY 时执行 adv_wrong_pickup_code，已核销 RECEIVED 自动跳过。"""
        world = WorldContext(
            seed=7,
            namespace="pickup_skip",
            actors={
                "root": ActorAccount("root", "root", "pw", "u_root", "t_root"),
                "seller_self": ActorAccount("seller_self", "s1", "pw", "u_s1", "t_s1"),
                "buyer_a": ActorAccount("buyer_a", "ba", "pw", "u_ba", "t_ba"),
                "buyer_b": ActorAccount("buyer_b", "bb", "pw", "u_bb", "t_bb"),
                "supplier_user": ActorAccount("supplier_user", "sup", "pw", "u_sup", "t_sup"),
            },
            merchants={"seller_self": {"id": "m_self"}},
            pickup_points={},
            suppliers={},
            listings={},
            evidence={},
            invoice_profiles={},
            take_all_listing_ids=set(),
            tracked_stock_ids=set(),
            future_iso="2027-01-01T00:00:00Z",
        )

        class FakePickupClient:
            def __init__(self, ship_state: str) -> None:
                self.ship_state = ship_state
                self.called_pickup = 0

            def request(self, method: str, path: str, payload=None, token=None, idempotency_key=None, extra_headers=None):
                if path == "/api/commands/shipment.create":
                    doc = {
                        "id": "ship_p1",
                        "orderId": "ord_p1",
                        "merchantId": "m_self",
                        "ownerId": "u_ba",
                        "method": "PICKUP",
                        "state": self.ship_state,
                        "quantities": {"line_1": 1},
                        "received": {},
                        "version": 0,
                    }
                    return HttpResult(status=200, data=doc, envelope={}, raw_text="{}")
                if path == "/api/commands/shipment.pickup":
                    self.called_pickup += 1
                    # 模拟提货码校验被绕过返回 200
                    return HttpResult(status=200, data={"id": "ship_p1", "state": "RECEIVED", "version": 1}, envelope={}, raw_text="{}")
                return HttpResult(status=200, data={}, envelope={}, raw_text="{}")

            def query_all(self, view: str, token: str, scope: str = "platform", merchant_id=None):
                return []

            def get_resource(self, kind: str, resource_id: str, token: str) -> HttpResult:
                if kind == "shipments" and resource_id == "ship_p1":
                    return HttpResult(status=200, data={"id": "ship_p1", "state": self.ship_state, "version": 0}, envelope={}, raw_text="{}")
                return HttpResult(status=404, data={}, envelope={}, raw_text="{}")

        steps = [
            ActionStep(
                index=0,
                kind="shipment_create",
                category="positive",
                actor="seller_self",
                method="POST",
                path="/api/commands/shipment.create",
                payload={"orderId": "ord_p1"},
                idempotency_key="k-ship",
                meta={"symbolic_path": "/api/commands/shipment.create", "symbolic_payload": {"orderId": "ord_p1"}, "produced_symbol": "shipment:0"},
            ),
            ActionStep(
                index=1,
                kind="adv_wrong_pickup_code",
                category="adversarial",
                actor="seller_self",
                method="POST",
                path="/api/commands/shipment.pickup",
                payload={"shipmentId": "ship_p1", "code": "00000000"},
                idempotency_key="k-bad-code",
                target_kind="shipments",
                target_id="ship_p1",
                meta={
                    "symbolic_path": "/api/commands/shipment.pickup",
                    "symbolic_payload": {"shipmentId": "{{shipment:0}}", "code": "00000000"},
                    "symbolic_target_id": "{{shipment:0}}",
                },
            ),
        ]

        # RECEIVED 状态应跳过 adv_wrong_pickup_code
        c_recv = FakePickupClient("RECEIVED")
        v_recv = replay_recorded_steps(c_recv, world, ConservationOracle(), seed=7, steps=steps, check_every=1)  # type: ignore[arg-type]
        self.assertIsNone(v_recv)
        self.assertEqual(c_recv.called_pickup, 0)

        # READY 状态应执行 adv_wrong_pickup_code 并捕获提货码绕过
        c_ready = FakePickupClient("READY")
        v_ready = replay_recorded_steps(c_ready, world, ConservationOracle(), seed=7, steps=steps, check_every=1)  # type: ignore[arg-type]
        self.assertIsNotNone(v_ready)
        assert v_ready is not None
        self.assertEqual(v_ready.invariant_id, "INV-5-STATE-ADVERSARIAL-REJECT")
        self.assertEqual(c_ready.called_pickup, 1)

    def test_must_fix_2_adv_receive_after_intransit_refund_filters_held_qty(self) -> None:
        """MUST-FIX-2：存在 heldQty > 0、未结案售后或 CLOSED 态时过滤 adv_receive_after_intransit_refund，避免防线被遮挡。"""
        world = WorldContext(
            seed=11,
            namespace="intransit_guard",
            actors={
                "root": ActorAccount("root", "root", "pw", "u_root", "t_root"),
                "seller_self": ActorAccount("seller_self", "s1", "pw", "u_s1", "t_s1"),
                "buyer_a": ActorAccount("buyer_a", "ba", "pw", "u_ba", "t_ba"),
                "buyer_b": ActorAccount("buyer_b", "bb", "pw", "u_bb", "t_bb"),
                "supplier_user": ActorAccount("supplier_user", "sup", "pw", "u_sup", "t_sup"),
            },
            merchants={"seller_self": {"id": "m_self"}},
            pickup_points={},
            suppliers={},
            listings={},
            evidence={},
            invoice_profiles={},
            take_all_listing_ids=set(),
            tracked_stock_ids=set(),
            future_iso="2027-01-01T00:00:00Z",
        )

        class FakeGuardClient:
            def __init__(self, order_state: str, held_qty: int) -> None:
                self.order_state = order_state
                self.held_qty = held_qty
                self.receive_calls = 0

            def request(self, method: str, path: str, payload=None, token=None, idempotency_key=None, extra_headers=None):
                if path == "/api/commands/shipment.create":
                    return HttpResult(
                        status=200,
                        data={
                            "id": "ship_1",
                            "orderId": "ord_1",
                            "merchantId": "m_self",
                            "ownerId": "u_ba",
                            "method": "SHIP",
                            "state": "SHIPPED",
                            "quantities": {"line_1": 2},
                            "received": {},
                            "version": 0,
                        },
                        envelope={},
                        raw_text="{}",
                    )
                if path == "/api/commands/aftersales.open":
                    return HttpResult(
                        status=200,
                        data={
                            "id": "as_1",
                            "orderId": "ord_1",
                            "type": "REFUND_ONLY",
                            "state": "REFUNDED",
                            "allocation": {"quantities": {"line_1": 1}, "cents": {"line_1": 5000}},
                            "version": 2,
                        },
                        envelope={},
                        raw_text="{}",
                    )
                if path == "/api/commands/shipment.receive":
                    self.receive_calls += 1
                    return HttpResult(status=200, data={"id": "ship_1", "state": "RECEIVED", "version": 1}, envelope={}, raw_text="{}")
                return HttpResult(status=200, data={}, envelope={}, raw_text="{}")

            def query_all(self, view: str, token: str, scope: str = "platform", merchant_id=None):
                return []

            def get_resource(self, kind: str, resource_id: str, token: str) -> HttpResult:
                if kind == "orders" and resource_id == "ord_1":
                    return HttpResult(
                        status=200,
                        data={
                            "id": "ord_1",
                            "state": self.order_state,
                            "refundBudget": {"heldQty": {"line_1": self.held_qty} if self.held_qty else {}},
                            "version": 1,
                        },
                        envelope={},
                        raw_text="{}",
                    )
                if kind == "shipments" and resource_id == "ship_1":
                    return HttpResult(status=200, data={"id": "ship_1", "state": "SHIPPED", "version": 0}, envelope={}, raw_text="{}")
                return HttpResult(status=404, data={}, envelope={}, raw_text="{}")

        # 1. 验证生成器 _find_refunded_intransit_shipments 过滤 heldQty > 0 与 CLOSED 订单
        stub = FakeGuardClient("ACTIVE", held_qty=0)
        sess = StatefulFuzzSession(stub, world, ConservationOracle(), seed=11)  # type: ignore[arg-type]
        sess.state.orders = [
            {"id": "ord_held", "state": "ACTIVE", "refundBudget": {"heldQty": {"line_1": 1}}},
            {"id": "ord_closed", "state": "CLOSED", "refundBudget": {"heldQty": {}}},
            {"id": "ord_ok", "state": "ACTIVE", "refundBudget": {"heldQty": {}}},
        ]
        sess.state.shipments = [
            {"id": "ship_held", "orderId": "ord_held", "method": "SHIP", "quantities": {"line_1": 2}, "received": {}},
            {"id": "ship_closed", "orderId": "ord_closed", "method": "SHIP", "quantities": {"line_1": 2}, "received": {}},
            {"id": "ship_ok", "orderId": "ord_ok", "method": "SHIP", "quantities": {"line_1": 2}, "received": {}},
        ]
        sess.state.aftersales = [
            {"id": "as_h", "orderId": "ord_held", "type": "REFUND_ONLY", "state": "REFUNDED"},
            {"id": "as_c", "orderId": "ord_closed", "type": "REFUND_ONLY", "state": "REFUNDED"},
            {"id": "as_o", "orderId": "ord_ok", "type": "REFUND_ONLY", "state": "REFUNDED"},
        ]
        sess.state.intransit_aftersales_shipments = {"as_h": "ship_held", "as_c": "ship_closed", "as_o": "ship_ok"}
        pairs = sess._find_refunded_intransit_shipments()
        self.assertEqual([(o["id"], s["id"]) for o, s in pairs], [("ord_ok", "ship_ok")])

        # 2. 验证回放守卫在 heldQty > 0 或 CLOSED 时跳过，在 ACTIVE + heldQty == 0 时执行并捕获 200
        steps = [
            ActionStep(
                index=0,
                kind="shipment_create",
                category="positive",
                actor="seller_self",
                method="POST",
                path="/api/commands/shipment.create",
                payload={"orderId": "ord_1"},
                idempotency_key="k-s",
                meta={"symbolic_path": "/api/commands/shipment.create", "symbolic_payload": {"orderId": "ord_1"}, "produced_symbol": "shipment:0"},
            ),
            ActionStep(
                index=1,
                kind="aftersales_open",
                category="positive",
                actor="buyer_a",
                method="POST",
                path="/api/commands/aftersales.open",
                payload={"orderId": "ord_1", "type": "REFUND_ONLY", "refundPool": "PRE_RECEIPT", "shipmentId": "ship_1", "quantities": {"line_1": 1}},
                idempotency_key="k-as",
                meta={
                    "symbolic_path": "/api/commands/aftersales.open",
                    "symbolic_payload": {"orderId": "ord_1", "type": "REFUND_ONLY", "refundPool": "PRE_RECEIPT", "shipmentId": "{{shipment:0}}", "quantities": {"line_1": 1}},
                    "produced_symbol": "aftersales:0",
                },
            ),
            ActionStep(
                index=2,
                kind="adv_receive_after_intransit_refund",
                category="adversarial",
                actor="buyer_a",
                method="POST",
                path="/api/commands/shipment.receive",
                payload={"shipmentId": "ship_1", "cumulative": {"line_1": 2}},
                idempotency_key="k-adv",
                target_kind="shipments",
                target_id="ship_1",
                meta={
                    "symbolic_path": "/api/commands/shipment.receive",
                    "symbolic_payload": {"shipmentId": "{{shipment:0}}", "cumulative": {"line_1": 2}},
                    "symbolic_target_id": "{{shipment:0}}",
                },
            ),
        ]
        c_held = FakeGuardClient("ACTIVE", held_qty=1)
        self.assertIsNone(replay_recorded_steps(c_held, world, ConservationOracle(), seed=11, steps=steps, check_every=5))  # type: ignore[arg-type]
        self.assertEqual(c_held.receive_calls, 0)

        c_closed = FakeGuardClient("CLOSED", held_qty=0)
        self.assertIsNone(replay_recorded_steps(c_closed, world, ConservationOracle(), seed=11, steps=steps, check_every=5))  # type: ignore[arg-type]
        self.assertEqual(c_closed.receive_calls, 0)

        c_ok = FakeGuardClient("ACTIVE", held_qty=0)
        v_ok = replay_recorded_steps(c_ok, world, ConservationOracle(), seed=11, steps=steps, check_every=5)  # type: ignore[arg-type]
        self.assertIsNotNone(v_ok)
        assert v_ok is not None
        self.assertEqual(v_ok.invariant_id, "INV-5-STATE-ADVERSARIAL-REJECT")
        self.assertEqual(c_ok.receive_calls, 1)

    def test_should_fix_1_read_500_in_signature_and_version_becomes_inv1_violation(self) -> None:
        """SHOULD-FIX-1：_inventory_refund_signature 与 _read_target_version 遇 HTTP 500 转为 INV-1-NO-500 而非未捕获异常。"""
        world = WorldContext(
            seed=12,
            namespace="read500",
            actors={
                "root": ActorAccount("root", "root", "pw", "u_root", "t_root"),
                "seller_self": ActorAccount("seller_self", "s1", "pw", "u_s1", "t_s1"),
                "buyer_a": ActorAccount("buyer_a", "ba", "pw", "u_ba", "t_ba"),
                "supplier_user": ActorAccount("supplier_user", "sup", "pw", "u_sup", "t_sup"),
            },
            merchants={"seller_self": {"id": "m_self"}},
            pickup_points={},
            suppliers={},
            listings={},
            evidence={},
            invoice_profiles={},
            take_all_listing_ids=set(),
            tracked_stock_ids=set(),
            future_iso="2027-01-01T00:00:00Z",
        )

        class Fake500Client:
            def __init__(self, fail_mode: str) -> None:
                self.fail_mode = fail_mode

            def query_all(self, view: str, token: str, scope: str = "platform", merchant_id=None):
                if self.fail_mode == "refunds" and view == "refunds":
                    raise HttpRead500Error("/api/query?view=refunds", 500, "INTERNAL_ERROR", "boom")
                return []

            def get_resource(self, kind: str, resource_id: str, token: str) -> HttpResult:
                if self.fail_mode == "resource":
                    return HttpResult(status=500, data={}, envelope={}, raw_text="boom", error_code="INTERNAL_ERROR")
                return HttpResult(status=200, data={"id": resource_id, "version": 1}, envelope={}, raw_text="{}")

            def request(self, method: str, path: str, payload=None, token=None, idempotency_key=None, extra_headers=None):
                return HttpResult(status=200, data={"id": "ord_1"}, envelope={"replayed": True}, raw_text="{}", replayed=True)

        # 1. GET /api/query?view=refunds 在 adv_idempotency_exact_replay 期间返回 500 -> INV-1-NO-500
        sess1 = StatefulFuzzSession(Fake500Client("refunds"), world, ConservationOracle(), seed=12)  # type: ignore[arg-type]
        step_replay = ActionStep(
            index=0,
            kind="adv_idempotency_exact_replay",
            category="adversarial",
            actor="buyer_a",
            method="POST",
            path="/api/commands/order.place",
            payload={},
            idempotency_key="k-1",
            meta={"original_status": 200, "original_resource_id": "ord_1"},
        )
        v1 = sess1.execute_and_check(step_replay, force_global_check=False)
        self.assertIsNotNone(v1)
        assert v1 is not None
        self.assertEqual(v1.invariant_id, "INV-1-NO-500")
        self.assertEqual(v1.details.get("path"), "/api/query?view=refunds")

        # 2. _read_target_version 遇 500 -> INV-1-NO-500（不再静默吞掉返回 None）
        sess2 = StatefulFuzzSession(Fake500Client("resource"), world, ConservationOracle(), seed=12)  # type: ignore[arg-type]
        step_ver = ActionStep(
            index=1,
            kind="adv_cross_buyer_read",
            category="adversarial",
            actor="buyer_a",
            method="GET",
            path="/api/resources/orders/ord_1",
            target_kind="orders",
            target_id="ord_1",
        )
        v2 = sess2.execute_and_check(step_ver, force_global_check=False)
        self.assertIsNotNone(v2)
        assert v2 is not None
        self.assertEqual(v2.invariant_id, "INV-1-NO-500")
        self.assertEqual(v2.details.get("path"), "/api/resources/orders/ord_1")

    def test_should_fix_2_detects_underpaid_order_and_three_ledger_refund_mismatch(self) -> None:
        """SHOULD-FIX-2：低额实付解锁高额订单报 INV-2-UNDERPAID-ORDER；支付/退款/预算三账不一致报 INV-2-REFUND-LEDGER-MISMATCH。"""
        oracle = ConservationOracle()
        # 1. 1 分钱实付解锁 10500 分订单
        snap_under = _healthy_snapshot()
        snap_under.payments[0]["amountCents"] = 1
        v_under = oracle.check_global_snapshot(snap_under, {"lot_ta_1"}, {"stock_ta_1"}, step_index=30)
        self.assertIn("INV-2-UNDERPAID-ORDER", {v.invariant_id for v in v_under})

        # 2. payment.refundedCents 与 succeededRefunds 不一致（重复扣账但未超总价）
        snap_pay_drift = _healthy_snapshot()
        snap_pay_drift.payments[0]["refundedCents"] = 2000
        snap_pay_drift.orders[0]["refundBudget"]["paidCents"] = {"line_1": 1000}
        snap_pay_drift.refunds = [
            {
                "id": "ref_1",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_1",
                "amountCents": 1000,
                "state": "SUCCEEDED",
            }
        ]
        v_pay_drift = oracle.check_global_snapshot(snap_pay_drift, {"lot_ta_1"}, {"stock_ta_1"}, step_index=31)
        self.assertIn("INV-2-REFUND-LEDGER-MISMATCH", {v.invariant_id for v in v_pay_drift})

        # 3. refundBudget.paidCents 与 succeededRefunds 不一致
        snap_rb_drift = _healthy_snapshot()
        snap_rb_drift.payments[0]["refundedCents"] = 1000
        snap_rb_drift.orders[0]["refundBudget"]["paidCents"] = {"line_1": 2000}
        snap_rb_drift.refunds = [
            {
                "id": "ref_1",
                "orderId": "ord_1",
                "paymentId": "pay_1",
                "afterSalesId": "as_1",
                "amountCents": 1000,
                "state": "SUCCEEDED",
            }
        ]
        v_rb_drift = oracle.check_global_snapshot(snap_rb_drift, {"lot_ta_1"}, {"stock_ta_1"}, step_index=32)
        self.assertIn("INV-2-REFUND-LEDGER-MISMATCH", {v.invariant_id for v in v_rb_drift})

    def test_check_every_gt_1_refreshes_cross_aggregate_shadow_on_refund_confirm(self) -> None:
        """check_every > 1 时 refund_confirm 必须即时刷新 aftersales/orders/shipments 影子状态，杜绝假阳性；并保留只读 500 捕获。"""
        world = WorldContext(
            seed=2016,
            namespace="ce5_sync",
            actors={
                "root": ActorAccount("root", "root", "pw", "u_root", "t_root"),
                "finance2": ActorAccount("finance2", "f2", "pw", "u_f2", "t_f2"),
                "seller_self": ActorAccount("seller_self", "s1", "pw", "u_s1", "t_s1"),
                "buyer_b": ActorAccount("buyer_b", "bb", "pw", "u_bb", "t_bb"),
            },
            merchants={"seller_self": {"id": "m_self"}},
            pickup_points={},
            suppliers={},
            listings={},
            evidence={},
            invoice_profiles={},
            take_all_listing_ids=set(),
            tracked_stock_ids=set(),
            future_iso="2027-01-01T00:00:00Z",
        )

        class FakeCrossAggClient:
            def __init__(self, fail_order_read_500: bool = False) -> None:
                self.fail_order_read_500 = fail_order_read_500
                self.order_doc = {
                    "id": "ord_1",
                    "ownerId": "u_bb",
                    "merchantId": "m_self",
                    "state": "ACTIVE",
                    "paymentState": "PAID",
                    "lines": [{"lineId": "line_1", "quantity": 2}],
                    "shipped": {},
                    "received": {},
                    "refundBudget": {"heldQty": {"line_1": 1}, "paidQty": {}, "unshippedRefundedQty": {}},
                    "version": 1,
                }
                self.as_doc = {
                    "id": "as_1",
                    "orderId": "ord_1",
                    "type": "REFUND_ONLY",
                    "state": "APPROVED",
                    "version": 1,
                }
                self.ship_doc: dict[str, object] = {}

            def request(self, method: str, path: str, payload=None, token=None, idempotency_key=None, extra_headers=None):
                if path == "/api/commands/refund.confirm":
                    # 模拟真实后端：确认退款后同时释放订单 heldQty 并结案售后
                    self.as_doc = {**self.as_doc, "state": "REFUNDED", "version": 2}
                    self.order_doc = {
                        **self.order_doc,
                        "refundBudget": {
                            "heldQty": {},
                            "paidQty": {"line_1": 1},
                            "unshippedRefundedQty": {"line_1": 1},
                        },
                        "version": 2,
                    }
                    return HttpResult(
                        status=200,
                        data={
                            "id": "ref_1",
                            "orderId": "ord_1",
                            "paymentId": "pay_1",
                            "afterSalesId": "as_1",
                            "amountCents": 25000,
                            "state": "SUCCEEDED",
                            "version": 1,
                        },
                        envelope={},
                        raw_text="{}",
                    )
                if path == "/api/commands/shipment.create":
                    self.ship_doc = {
                        "id": "ship_1",
                        "orderId": "ord_1",
                        "ownerId": "u_bb",
                        "merchantId": "m_self",
                        "method": "SHIP",
                        "state": "SHIPPED",
                        "quantities": {"line_1": 1},
                        "received": {},
                        "inTransitRefunded": {},
                        "version": 0,
                    }
                    self.order_doc = {**self.order_doc, "shipped": {"line_1": 1}, "version": 3}
                    return HttpResult(status=200, data=self.ship_doc, envelope={}, raw_text="{}")
                return HttpResult(status=200, data={}, envelope={}, raw_text="{}")

            def query_all(self, view: str, token: str, scope: str = "platform", merchant_id=None):
                return []

            def get_resource(self, kind: str, resource_id: str, token: str) -> HttpResult:
                if kind == "orders" and resource_id == "ord_1":
                    if self.fail_order_read_500:
                        return HttpResult(
                            status=500, data={}, envelope={}, raw_text="db boom", error_code="INTERNAL_ERROR"
                        )
                    return HttpResult(status=200, data=self.order_doc, envelope={}, raw_text="{}")
                if kind == "aftersales" and resource_id == "as_1":
                    return HttpResult(status=200, data=self.as_doc, envelope={}, raw_text="{}")
                if kind == "shipments" and resource_id == "ship_1" and self.ship_doc:
                    return HttpResult(status=200, data=self.ship_doc, envelope={}, raw_text="{}")
                return HttpResult(status=404, data={}, envelope={}, raw_text="{}")

        # 1. 复现 seed=2016 场景：check_every=5 且本步不做全量快照，refund_confirm 后立即创建新包裹
        stub = FakeCrossAggClient()
        sess = StatefulFuzzSession(stub, world, ConservationOracle(), seed=2016, check_every=5)  # type: ignore[arg-type]
        sess.state.orders = [dict(stub.order_doc)]
        sess.state.aftersales = [dict(stub.as_doc)]

        step_ref = ActionStep(
            index=46,
            kind="refund_confirm",
            category="positive",
            actor="finance2",
            method="POST",
            path="/api/commands/refund.confirm",
            payload={"refundId": "ref_1", "externalReference": "EXT-1", "amountCents": 25000},
            target_kind="refunds",
            target_id="ref_1",
        )
        self.assertIsNone(sess.execute_and_check(step_ref, force_global_check=False))

        step_ship = ActionStep(
            index=47,
            kind="shipment_create",
            category="positive",
            actor="seller_self",
            method="POST",
            path="/api/commands/shipment.create",
            payload={"orderId": "ord_1", "quantities": {"line_1": 1}},
            target_kind="orders",
            target_id="ord_1",
        )
        self.assertIsNone(sess.execute_and_check(step_ship, force_global_check=False))

        # 影子状态已精确刷新：售后已结案且 heldQty 已清零，不会误把合法发货包裹当成在途退款冻结目标
        self.assertEqual(sess.state.aftersales[0]["state"], "REFUNDED")
        self.assertEqual(sess.state.orders[0]["refundBudget"]["heldQty"], {})
        self.assertEqual(sess.state.orders[0]["shipped"], {"line_1": 1})
        self.assertEqual(sess._find_intransit_refund_only_shipments(), [])

        # 2. 若跨聚合只读刷新触发 HTTP 500，绝不吞掉，必须上报 INV-1-NO-500
        stub_500 = FakeCrossAggClient(fail_order_read_500=True)
        sess_500 = StatefulFuzzSession(stub_500, world, ConservationOracle(), seed=2016, check_every=5)  # type: ignore[arg-type]
        sess_500.state.orders = [dict(stub_500.order_doc)]
        sess_500.state.aftersales = [dict(stub_500.as_doc)]
        v500 = sess_500.execute_and_check(step_ref, force_global_check=False)
        self.assertIsNotNone(v500)
        assert v500 is not None
        self.assertEqual(v500.invariant_id, "INV-1-NO-500")
        self.assertEqual(v500.details.get("path"), "/api/resources/orders/ord_1")

    def test_background_wechat_order_closed_race_distinguished_from_real_version_bump(self) -> None:
        """后台 system:wechat WechatOrderClosed 并发关单不误报；真实被拒写透改版本号仍必报 INV-5-STATE-ADVERSARIAL-VERSION。"""
        world = WorldContext(
            seed=2009,
            namespace="bg_close_race",
            actors={
                "root": ActorAccount("root", "root", "pw", "u_root", "t_root"),
                "seller_self": ActorAccount("seller_self", "s1", "pw", "u_s1", "t_s1"),
            },
            merchants={"seller_self": {"id": "m_self"}},
            pickup_points={},
            suppliers={},
            listings={},
            evidence={},
            invoice_profiles={},
            take_all_listing_ids=set(),
            tracked_stock_ids=set(),
            future_iso="2027-01-01T00:00:00Z",
        )

        class FakeRaceClient:
            def __init__(self, *, audit_system_close: bool, mutate_shipped: bool = False) -> None:
                self.audit_system_close = audit_system_close
                self.mutate_shipped = mutate_shipped
                self.reads = 0

            def request(self, method: str, path: str, payload=None, token=None, idempotency_key=None, extra_headers=None):
                return HttpResult(
                    status=422, data={}, envelope={}, raw_text="{}", error_code="ORDER_NOT_FULFILLABLE"
                )

            def get_resource(self, kind: str, resource_id: str, token: str) -> HttpResult:
                self.reads += 1
                if self.reads == 1:
                    return HttpResult(
                        status=200,
                        data={
                            "id": "ord_1",
                            "version": 1,
                            "state": "CLOSING",
                            "paymentState": "UNPAID",
                            "shipped": {},
                            "received": {},
                            "refundBudget": {},
                        },
                        envelope={},
                        raw_text="{}",
                    )
                return HttpResult(
                    status=200,
                    data={
                        "id": "ord_1",
                        "version": 2,
                        "state": "CANCELLED",
                        "paymentState": "UNPAID",
                        "shipped": {"line_1": 1} if self.mutate_shipped else {},
                        "received": {},
                        "refundBudget": {},
                    },
                    envelope={},
                    raw_text="{}",
                )

            def query_all(self, view: str, token: str, scope: str = "platform", merchant_id=None):
                if view == "audit" and self.audit_system_close:
                    return [
                        {
                            "id": "audit_1",
                            "targetId": "ord_1",
                            "command": "WechatOrderClosed",
                            "ownerId": "system:wechat",
                        }
                    ]
                return []

        adv_step = ActionStep(
            index=60,
            kind="adv_ship_unpaid_order",
            category="adversarial",
            actor="seller_self",
            method="POST",
            path="/api/commands/shipment.create",
            payload={"orderId": "ord_1", "quantities": {"line_1": 1}},
            target_kind="orders",
            target_id="ord_1",
        )

        # 1. 有 system:wechat WechatOrderClosed 审计事实且履约字段未变 -> 不误报，并同步 CANCELLED 态
        sess_bg = StatefulFuzzSession(
            FakeRaceClient(audit_system_close=True), world, ConservationOracle(), seed=2009, check_every=5  # type: ignore[arg-type]
        )
        sess_bg.state.orders = [{"id": "ord_1", "version": 1, "state": "CLOSING", "paymentState": "UNPAID"}]
        self.assertIsNone(sess_bg.execute_and_check(adv_step, force_global_check=False))
        self.assertEqual(sess_bg.state.orders[0]["state"], "CANCELLED")

        # 2. 无 WechatOrderClosed 审计事实时 -> 仍必须报 INV-5-STATE-ADVERSARIAL-VERSION
        sess_real_bug = StatefulFuzzSession(
            FakeRaceClient(audit_system_close=False), world, ConservationOracle(), seed=2009, check_every=5  # type: ignore[arg-type]
        )
        v_bug = sess_real_bug.execute_and_check(adv_step, force_global_check=False)
        self.assertIsNotNone(v_bug)
        assert v_bug is not None
        self.assertEqual(v_bug.invariant_id, "INV-5-STATE-ADVERSARIAL-VERSION")

        # 3. 即使有审计记录但 shipped 被篡改 -> 仍必须报 INV-5-STATE-ADVERSARIAL-VERSION
        sess_tamper = StatefulFuzzSession(
            FakeRaceClient(audit_system_close=True, mutate_shipped=True), world, ConservationOracle(), seed=2009, check_every=5  # type: ignore[arg-type]
        )
        v_tamper = sess_tamper.execute_and_check(adv_step, force_global_check=False)
        self.assertIsNotNone(v_tamper)
        assert v_tamper is not None
        self.assertEqual(v_tamper.invariant_id, "INV-5-STATE-ADVERSARIAL-VERSION")


if __name__ == "__main__":
    unittest.main(verbosity=2)
