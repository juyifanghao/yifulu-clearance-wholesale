#!/usr/bin/env python3
"""全局守恒不变量检查器（Global Conservation Oracle）。

仅通过公开/管理端 HTTP 只读接口采集系统状态快照，独立裁决五大不变量族：
1. INV-1：无未捕获异常（任何动作绝不返回 HTTP 500）
2. INV-2：资金守恒（总价=货款+运费；退款<=实付；未实付/未核验水单绝不发货；同售后不重复成功退款）
3. INV-3：库存守恒（available>=0；TAKE_ALL 整批绝不一物二卖；取消/关单后预占库存守恒归还）
4. INV-4：履约与售后守恒（shipped<=qty；received<=shipped；禁止在途仅退款与全量收货达成钱货双得）
5. INV-5：权限与幂等不变量（越权返回 401/403/404 且资源 version 未推进；同 key 重放一致且无双倍扣减/退款）
"""

from __future__ import annotations

import datetime as dt
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional

from .http_client import ActionStep, HttpClient, HttpResult
from .scenario_setup import WorldContext

# 需要返回 401/403/404 且资源版本不可推进的权限类对抗动作
AUTHZ_ADVERSARIAL_KINDS = frozenset(
    {
        "adv_cross_buyer_read",
        "adv_cross_buyer_write",
        "adv_cross_merchant_read",
        "adv_cross_merchant_write",
        "adv_self_approve_refund",
        "adv_revoked_replay",
        "adv_disabled_replay",
    }
)

# 业务状态机必须拒绝（禁止 2xx）且资源版本不可推进的状态类对抗动作
STATE_REJECT_ADVERSARIAL_KINDS = frozenset(
    {
        "adv_ship_unpaid_order",
        "adv_receive_during_intransit_aftersales",
        "adv_receive_after_intransit_refund",
        "adv_duplicate_aftersales_after_full_refund",
        "adv_wrong_pickup_code",
    }
)


@dataclass
class Violation:
    """单条不变量违例记录。"""

    invariant_id: str
    category: str
    message: str
    step_index: int
    action_kind: str = ""
    details: dict[str, Any] = field(default_factory=dict)
    exempted: bool = False
    known_bug_id: Optional[str] = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "invariant_id": self.invariant_id,
            "category": self.category,
            "message": self.message,
            "step_index": self.step_index,
            "action_kind": self.action_kind,
            "details": self.details,
            "exempted": self.exempted,
            "known_bug_id": self.known_bug_id,
        }


@dataclass
class WorldSnapshot:
    """通过 HTTP 读接口独立采集的系统全局只读快照。"""

    orders: list[dict[str, Any]] = field(default_factory=list)
    payments: list[dict[str, Any]] = field(default_factory=list)
    vouchers: list[dict[str, Any]] = field(default_factory=list)
    refunds: list[dict[str, Any]] = field(default_factory=list)
    shipments: list[dict[str, Any]] = field(default_factory=list)
    aftersales: list[dict[str, Any]] = field(default_factory=list)
    invoices: list[dict[str, Any]] = field(default_factory=list)
    inventories: dict[str, dict[str, Any]] = field(default_factory=dict)
    outbox: list[dict[str, Any]] = field(default_factory=list)


def _parse_iso_ts(raw: Any) -> Optional[dt.datetime]:
    """解析服务端 ISO-8601 UTC 时间戳，便于无内部依赖地判定因果顺序。"""
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = dt.datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=dt.timezone.utc)
    return parsed


def load_known_bugs(path: Optional[Path]) -> list[dict[str, Any]]:
    """读取 known-bugs.json（精确豁免清单，绝不静默放宽通用不变量）。"""
    if path is None or not path.exists():
        return []
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        bugs = raw.get("knownBugs", [])
    elif isinstance(raw, list):
        bugs = raw
    else:
        bugs = []
    return [b for b in bugs if isinstance(b, dict)]


def apply_known_bug_filter(
    violations: list[Violation], known_bugs: list[dict[str, Any]]
) -> list[Violation]:
    """仅当违例同时命中已登记缺陷的精确 invariantId + 至少一项精确限定条件时标记豁免。

    空规则 `{}` 或仅指定 `invariantId` 的宽泛规则将被直接忽略，防止通配豁免全部违例。
    """
    if not known_bugs or not violations:
        return violations
    for v in violations:
        for bug in known_bugs:
            inv = bug.get("invariantId")
            act = bug.get("actionKind")
            err_code = bug.get("errorCode")
            msg_contains = bug.get("messageContains")
            if not inv or not any((act, err_code, msg_contains)):
                continue
            if inv != v.invariant_id:
                continue
            if act and act != v.action_kind:
                continue
            if err_code and v.details.get("errorCode") != err_code:
                continue
            if msg_contains and msg_contains not in v.message:
                continue
            v.exempted = True
            v.known_bug_id = str(bug.get("id", "KNOWN-BUG"))
            break
    return violations


def fetch_world_snapshot(client: HttpClient, world: WorldContext) -> WorldSnapshot:
    """使用管理员与商家读接口拉取当前测试世界涉及的全部聚合快照。"""
    root_token = world.token("root")
    # 过滤只属于本测试世界商家或买家的记录，确保在外部 --base-url 复用环境时互不干扰
    world_merchants = {m["id"] for m in world.merchants.values()}
    world_buyers = {world.user_id("buyer_a"), world.user_id("buyer_b")}

    def belongs(item: dict[str, Any]) -> bool:
        mid = item.get("merchantId")
        oid = item.get("ownerId")
        if not oid and isinstance(item.get("payload"), dict):
            oid = item["payload"].get("ownerId")
        if mid and mid in world_merchants:
            return True
        if oid and oid in world_buyers:
            return True
        return False

    orders = [x for x in client.query_all("orders", root_token, scope="platform") if belongs(x)]
    payments = [x for x in client.query_all("payments", root_token, scope="platform") if belongs(x)]
    vouchers = [x for x in client.query_all("vouchers", root_token, scope="platform") if belongs(x)]
    refunds = [x for x in client.query_all("refunds", root_token, scope="platform") if belongs(x)]
    shipments = [x for x in client.query_all("shipments", root_token, scope="platform") if belongs(x)]
    aftersales = [x for x in client.query_all("aftersales", root_token, scope="platform") if belongs(x)]
    invoices = [x for x in client.query_all("invoices", root_token, scope="platform") if belongs(x)]
    tracked_outbox_events = {
        "GoodsReceived",
        "GOODS_RECEIVED",
        "GoodsHandedOver",
        "GOODS_HANDED_OVER",
        "AfterSalesOpened",
        "AFTER_SALES_OPENED",
        "AfterSalesClosed",
        "AFTER_SALES_CLOSED",
        "RefundConfirmed",
        "REFUND_CONFIRMED",
    }
    outbox = [
        x
        for x in client.query_all("outbox", root_token, scope="platform")
        if belongs(x) and x.get("eventType") in tracked_outbox_events
    ]

    inventories: dict[str, dict[str, Any]] = {}
    for seller_alias, merchant in world.merchants.items():
        items = client.query_all(
            "inventory",
            world.token(seller_alias),
            scope="merchant",
            merchant_id=merchant["id"],
        )
        for inv in items:
            inventories[inv["id"]] = inv

    return WorldSnapshot(
        orders=orders,
        payments=payments,
        vouchers=vouchers,
        refunds=refunds,
        shipments=shipments,
        aftersales=aftersales,
        invoices=invoices,
        inventories=inventories,
        outbox=outbox,
    )


def _int_map(raw: Any) -> dict[str, int]:
    if not isinstance(raw, dict):
        return {}
    return {str(k): int(v) for k, v in raw.items() if v is not None}


def _nested_int_map(raw: Any) -> dict[str, dict[str, int]]:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, dict[str, int]] = {}
    for k, inner in raw.items():
        if isinstance(inner, dict):
            out[str(k)] = _int_map(inner)
    return out


class ConservationOracle:
    """多角色有状态守恒裁判。"""

    def __init__(self, known_bugs: Optional[list[dict[str, Any]]] = None) -> None:
        self.known_bugs = list(known_bugs or [])

    def check_step(
        self,
        step: ActionStep,
        result: HttpResult,
        before_target_version: Optional[int] = None,
        after_target_version: Optional[int] = None,
        replay_before: Optional[dict[str, Any]] = None,
        replay_after: Optional[dict[str, Any]] = None,
    ) -> list[Violation]:
        """校验单步执行后的即时不变量（不变量 1 与不变量 5）。"""
        violations: list[Violation] = []

        # 1. 无未捕获异常（绝不返回 500；599 代表连接崩溃/传输失败同样视为严重故障）
        if result.status >= 500:
            violations.append(
                Violation(
                    invariant_id="INV-1-NO-500",
                    category="no_500",
                    message=f"动作 {step.kind} ({step.method} {step.path}) 返回 HTTP {result.status}",
                    step_index=step.index,
                    action_kind=step.kind,
                    details={
                        "status": result.status,
                        "errorCode": result.error_code,
                        "actor": step.actor,
                        "raw": result.raw_text[:400],
                    },
                )
            )

        # 2. 越权/撤权/自审类对抗动作：必须 401/403/404 且目标资源 version 不得推进
        if step.kind in AUTHZ_ADVERSARIAL_KINDS:
            allowed_statuses = {401, 403, 404}
            if result.status not in allowed_statuses:
                violations.append(
                    Violation(
                        invariant_id="INV-5-AUTHZ-REJECT",
                        category="authz_idempotency",
                        message=(
                            f"越权/撤权/自审对抗动作 {step.kind} 期望返回 401/403/404，"
                            f"实际返回 HTTP {result.status} ({result.error_code})"
                        ),
                        step_index=step.index,
                        action_kind=step.kind,
                        details={
                            "status": result.status,
                            "errorCode": result.error_code,
                            "actor": step.actor,
                            "path": step.path,
                            "targetKind": step.target_kind,
                            "targetId": step.target_id,
                        },
                    )
                )
            if (
                before_target_version is not None
                and after_target_version is not None
                and after_target_version != before_target_version
            ):
                violations.append(
                    Violation(
                        invariant_id="INV-5-AUTHZ-VERSION-UNCHANGED",
                        category="authz_idempotency",
                        message=(
                            f"越权对抗动作 {step.kind} 执行后目标资源 {step.target_kind}/{step.target_id} "
                            f"version 从 {before_target_version} 被推进到 {after_target_version}"
                        ),
                        step_index=step.index,
                        action_kind=step.kind,
                        details={
                            "beforeVersion": before_target_version,
                            "afterVersion": after_target_version,
                            "targetKind": step.target_kind,
                            "targetId": step.target_id,
                        },
                    )
                )

        # 3. 业务状态对抗动作（未付强行发货、在途售后强行全量收货、已全额退款重复开售后、错提货码）：不得 2xx
        if step.kind in STATE_REJECT_ADVERSARIAL_KINDS:
            if result.ok:
                violations.append(
                    Violation(
                        invariant_id="INV-5-STATE-ADVERSARIAL-REJECT",
                        category="authz_idempotency",
                        message=(
                            f"状态对抗动作 {step.kind} 竟返回 HTTP {result.status} 成功，"
                            f"目标={step.target_kind}/{step.target_id}"
                        ),
                        step_index=step.index,
                        action_kind=step.kind,
                        details={
                            "status": result.status,
                            "actor": step.actor,
                            "targetKind": step.target_kind,
                            "targetId": step.target_id,
                        },
                    )
                )
            elif (
                before_target_version is not None
                and after_target_version is not None
                and after_target_version != before_target_version
            ):
                violations.append(
                    Violation(
                        invariant_id="INV-5-STATE-ADVERSARIAL-VERSION",
                        category="authz_idempotency",
                        message=(
                            f"状态对抗动作 {step.kind} 被拒但目标资源 {step.target_kind}/{step.target_id} "
                            f"version 从 {before_target_version} 变为 {after_target_version}"
                        ),
                        step_index=step.index,
                        action_kind=step.kind,
                        details={
                            "beforeVersion": before_target_version,
                            "afterVersion": after_target_version,
                        },
                    )
                )

        # 3b. 即便是正向 shipment_receive，若执行前目标订单存在未结案售后冻结，也绝不允许 2xx 签收
        if step.kind == "shipment_receive" and step.meta.get("order_has_open_aftersales") and result.ok:
            violations.append(
                Violation(
                    invariant_id="INV-4-NO-MONEY-GOODS-DOUBLE-WIN",
                    category="fulfillment",
                    message=(
                        f"订单存在未结案售后冻结期间，正向确认收货 {step.target_id} 竟返回 HTTP {result.status} 成功"
                    ),
                    step_index=step.index,
                    action_kind=step.kind,
                    details={"status": result.status, "shipmentId": step.target_id},
                )
            )

        # 4. 同 Idempotency-Key 原样重放：结果一致、replayed=true 且无双倍库存扣减/双倍退款
        if step.kind == "adv_idempotency_exact_replay":
            expected_status = step.meta.get("original_status")
            expected_id = step.meta.get("original_resource_id")
            if expected_status is not None and result.status != expected_status:
                violations.append(
                    Violation(
                        invariant_id="INV-5-IDEMPOTENCY-STATUS",
                        category="authz_idempotency",
                        message=(
                            f"同 key 原样重放状态不一致：首次 HTTP {expected_status}，重放 HTTP {result.status}"
                        ),
                        step_index=step.index,
                        action_kind=step.kind,
                        details={
                            "originalStatus": expected_status,
                            "replayStatus": result.status,
                            "errorCode": result.error_code,
                            "idempotencyKey": step.idempotency_key,
                        },
                    )
                )
            if result.ok and ("replayed" in result.envelope or result.replayed is not None) and result.replayed is not True:
                violations.append(
                    Violation(
                        invariant_id="INV-5-IDEMPOTENCY-REPLAYED-FLAG",
                        category="authz_idempotency",
                        message=(
                            f"同 key 原样重放返回 HTTP {result.status}，但响应未标记 replayed=true（实际={result.replayed}）"
                        ),
                        step_index=step.index,
                        action_kind=step.kind,
                        details={
                            "replayed": result.replayed,
                            "idempotencyKey": step.idempotency_key,
                            "path": step.path,
                        },
                    )
                )
            actual_id = result.data.get("id") if isinstance(result.data, dict) else None
            if expected_id and result.ok and actual_id and actual_id != expected_id:
                violations.append(
                    Violation(
                        invariant_id="INV-5-IDEMPOTENCY-RESOURCE",
                        category="authz_idempotency",
                        message=(
                            f"同 key 原样重放产生了不同资源 ID：首次={expected_id}，重放={actual_id}"
                        ),
                        step_index=step.index,
                        action_kind=step.kind,
                        details={"originalId": expected_id, "replayId": actual_id},
                    )
                )
            if replay_before is not None and replay_after is not None:
                if replay_before.get("inventory_signature") != replay_after.get("inventory_signature"):
                    violations.append(
                        Violation(
                            invariant_id="INV-5-IDEMPOTENCY-DOUBLE-STOCK",
                            category="authz_idempotency",
                            message="同 key 原样重放导致库存状态发生二次变动（疑似双倍扣减）",
                            step_index=step.index,
                            action_kind=step.kind,
                            details={
                                "before": replay_before.get("inventory_signature"),
                                "after": replay_after.get("inventory_signature"),
                            },
                        )
                    )
                if replay_before.get("refund_signature") != replay_after.get("refund_signature"):
                    violations.append(
                        Violation(
                            invariant_id="INV-5-IDEMPOTENCY-DOUBLE-REFUND",
                            category="authz_idempotency",
                            message="同 key 原样重放导致退款集合或金额发生二次变动（疑似双倍退款）",
                            step_index=step.index,
                            action_kind=step.kind,
                            details={
                                "before": replay_before.get("refund_signature"),
                                "after": replay_after.get("refund_signature"),
                            },
                        )
                    )

        # 5. 同 Idempotency-Key 篡改载荷重放：绝不能返回 2xx，且被拒后目标资源 version 不得推进
        if step.kind == "adv_idempotency_tampered_replay":
            if result.ok:
                violations.append(
                    Violation(
                        invariant_id="INV-5-IDEMPOTENCY-TAMPER-ACCEPTED",
                        category="authz_idempotency",
                        message=(
                            f"同 Idempotency-Key 篡改载荷重放未被拒绝，竟返回 HTTP {result.status}"
                        ),
                        step_index=step.index,
                        action_kind=step.kind,
                        details={
                            "status": result.status,
                            "idempotencyKey": step.idempotency_key,
                            "path": step.path,
                        },
                    )
                )
            elif (
                before_target_version is not None
                and after_target_version is not None
                and after_target_version != before_target_version
            ):
                violations.append(
                    Violation(
                        invariant_id="INV-5-IDEMPOTENCY-TAMPER-VERSION",
                        category="authz_idempotency",
                        message=(
                            f"同 Idempotency-Key 篡改载荷重放被拒但目标资源 {step.target_kind}/{step.target_id} "
                            f"version 从 {before_target_version} 变为 {after_target_version}"
                        ),
                        step_index=step.index,
                        action_kind=step.kind,
                        details={
                            "beforeVersion": before_target_version,
                            "afterVersion": after_target_version,
                        },
                    )
                )

        return apply_known_bug_filter(violations, self.known_bugs)

    def check_global_snapshot(
        self,
        snapshot: WorldSnapshot,
        take_all_listing_ids: set[str],
        tracked_stock_ids: set[str],
        step_index: int,
        action_kind: str = "",
        observed_aftersales: Optional[dict[str, dict[str, Any]]] = None,
    ) -> list[Violation]:
        """校验全量 HTTP 读快照中的资金、库存、履约与售后全局守恒律。"""
        violations: list[Violation] = []
        violations.extend(self._check_money_conservation(snapshot, step_index, action_kind))
        violations.extend(
            self._check_inventory_conservation(
                snapshot, take_all_listing_ids, tracked_stock_ids, step_index, action_kind
            )
        )
        violations.extend(
            self._check_fulfillment_and_aftersales(
                snapshot, step_index, action_kind, observed_aftersales=observed_aftersales
            )
        )
        return apply_known_bug_filter(violations, self.known_bugs)

    def _check_money_conservation(
        self, snapshot: WorldSnapshot, step_index: int, action_kind: str
    ) -> list[Violation]:
        violations: list[Violation] = []
        payments_by_order: dict[str, list[dict[str, Any]]] = {}
        payments_by_id: dict[str, dict[str, Any]] = {}
        for p in snapshot.payments:
            payments_by_id[p["id"]] = p
            payments_by_order.setdefault(p["orderId"], []).append(p)
            amt = int(p.get("amountCents", 0))
            refunded = int(p.get("refundedCents", 0))
            if refunded < 0 or refunded > amt:
                violations.append(
                    Violation(
                        invariant_id="INV-2-PAYMENT-REFUND-EXCEEDS-AMOUNT",
                        category="money",
                        message=f"支付单 {p['id']} 累计退款 {refunded} 超出支付金额 {amt}",
                        step_index=step_index,
                        action_kind=action_kind,
                        details={"paymentId": p["id"], "refundedCents": refunded, "amountCents": amt},
                    )
                )

        vouchers_by_payment: dict[str, list[dict[str, Any]]] = {}
        for v in snapshot.vouchers:
            vouchers_by_payment.setdefault(v["paymentId"], []).append(v)

        shipments_by_order: dict[str, list[dict[str, Any]]] = {}
        for s in snapshot.shipments:
            shipments_by_order.setdefault(s["orderId"], []).append(s)

        succeeded_refunds_by_order: dict[str, int] = {}
        succeeded_refunds_by_as: dict[str, list[str]] = {}
        succeeded_refunds_by_payment: dict[str, int] = {}
        for r in snapshot.refunds:
            amt = int(r.get("amountCents", 0))
            if amt < 0:
                violations.append(
                    Violation(
                        invariant_id="INV-2-NEGATIVE-REFUND",
                        category="money",
                        message=f"退款单 {r['id']} 金额为负：{amt}",
                        step_index=step_index,
                        action_kind=action_kind,
                        details={"refundId": r["id"], "amountCents": amt},
                    )
                )
            if r.get("state") == "SUCCEEDED":
                oid = r["orderId"]
                succeeded_refunds_by_order[oid] = succeeded_refunds_by_order.get(oid, 0) + amt
                pid = r.get("paymentId")
                if pid:
                    succeeded_refunds_by_payment[pid] = succeeded_refunds_by_payment.get(pid, 0) + amt
                as_id = r.get("afterSalesId")
                if as_id:
                    succeeded_refunds_by_as.setdefault(as_id, []).append(r["id"])

        # 同售后单不得产生多笔 SUCCEEDED 退款
        for as_id, refund_ids in succeeded_refunds_by_as.items():
            if len(refund_ids) > 1:
                violations.append(
                    Violation(
                        invariant_id="INV-2-DUPLICATE-REFUND",
                        category="money",
                        message=f"售后单 {as_id} 出现多笔成功退款：{refund_ids}",
                        step_index=step_index,
                        action_kind=action_kind,
                        details={"afterSalesId": as_id, "refundIds": refund_ids},
                    )
                )

        # 单笔支付单上的成功退款累计不得超支付单金额，且须与 payment.refundedCents 严格一致（三账互校）
        for pid, pay in payments_by_id.items():
            total_ref = succeeded_refunds_by_payment.get(pid, 0)
            pay_amt = int(pay.get("amountCents", 0))
            pay_refunded = int(pay.get("refundedCents", 0))
            if total_ref > pay_amt:
                violations.append(
                    Violation(
                        invariant_id="INV-2-REFUND-EXCEEDS-PAYMENT",
                        category="money",
                        message=f"支付单 {pid} 的成功退款总额 {total_ref} 超过支付金额 {pay_amt}",
                        step_index=step_index,
                        action_kind=action_kind,
                        details={"paymentId": pid, "refundTotal": total_ref, "paymentAmount": pay_amt},
                    )
                )
            if pay_refunded != total_ref:
                violations.append(
                    Violation(
                        invariant_id="INV-2-REFUND-LEDGER-MISMATCH",
                        category="money",
                        message=(
                            f"支付单 {pid} 已退台账不一致："
                            f"payment.refundedCents={pay_refunded} != succeededRefunds={total_ref}"
                        ),
                        step_index=step_index,
                        action_kind=action_kind,
                        details={
                            "paymentId": pid,
                            "paymentRefundedCents": pay_refunded,
                            "succeededRefundCents": total_ref,
                        },
                    )
                )

        for order in snapshot.orders:
            oid = order["id"]
            goods = int(order.get("goodsCents", 0))
            freight = int(order.get("freightCents", 0))
            total = int(order.get("totalCents", 0))
            if goods < 0 or freight < 0 or total <= 0 or total != goods + freight:
                violations.append(
                    Violation(
                        invariant_id="INV-2-ORDER-TOTAL",
                        category="money",
                        message=(
                            f"订单 {oid} 金额不守恒：totalCents={total}, goodsCents={goods}, freightCents={freight}"
                        ),
                        step_index=step_index,
                        action_kind=action_kind,
                        details={"orderId": oid, "totalCents": total, "goodsCents": goods, "freightCents": freight},
                    )
                )

            order_payments = payments_by_order.get(oid, [])
            succeeded_payments = [p for p in order_payments if p.get("state") == "SUCCEEDED"]
            paid_cents_from_payments = sum(int(p.get("amountCents", 0)) for p in succeeded_payments)
            if len(succeeded_payments) > 1 or paid_cents_from_payments > total:
                violations.append(
                    Violation(
                        invariant_id="INV-2-DUPLICATE-OR-EXCESS-PAYMENT",
                        category="money",
                        message=(
                            f"订单 {oid} 存在重复实付或实付超额："
                            f"succeededPayments={len(succeeded_payments)}, paidCents={paid_cents_from_payments}, orderTotal={total}"
                        ),
                        step_index=step_index,
                        action_kind=action_kind,
                        details={
                            "orderId": oid,
                            "succeededPaymentIds": [p["id"] for p in succeeded_payments],
                            "paidCents": paid_cents_from_payments,
                            "orderTotalCents": total,
                        },
                    )
                )
            payment_state = str(order.get("paymentState", ""))
            order_state = str(order.get("state", ""))
            paid_cap = min(paid_cents_from_payments, total) if paid_cents_from_payments > 0 else 0
            if payment_state == "PAID" and paid_cap == 0:
                # 兼容未查到支付单列表但订单已 PAID 的外部情况时，先检出无实付凭证的异常
                violations.append(
                    Violation(
                        invariant_id="INV-2-PAID-WITHOUT-PAYMENT-FACT",
                        category="money",
                        message=f"订单 {oid} 标记为 PAID 但没有任何 SUCCEEDED 支付单",
                        step_index=step_index,
                        action_kind=action_kind,
                        details={"orderId": oid, "orderState": order_state, "payments": len(order_payments)},
                    )
                )
                paid_cap = total
            elif payment_state == "PAID" and 0 < paid_cents_from_payments < total:
                violations.append(
                    Violation(
                        invariant_id="INV-2-UNDERPAID-ORDER",
                        category="money",
                        message=(
                            f"订单 {oid} 标记为 PAID 但实付总额 {paid_cents_from_payments} 分"
                            f"低于订单总额 {total} 分"
                        ),
                        step_index=step_index,
                        action_kind=action_kind,
                        details={
                            "orderId": oid,
                            "paidCents": paid_cents_from_payments,
                            "orderTotalCents": total,
                        },
                    )
                )

            # 已成功退款累计额 <= 实付金额
            refund_sum = succeeded_refunds_by_order.get(oid, 0)
            if refund_sum > paid_cap:
                violations.append(
                    Violation(
                        invariant_id="INV-2-REFUND-EXCEEDS-PAID",
                        category="money",
                        message=f"订单 {oid} 成功退款累计 {refund_sum} 分超过实付金额 {paid_cap} 分",
                        step_index=step_index,
                        action_kind=action_kind,
                        details={
                            "orderId": oid,
                            "succeededRefundCents": refund_sum,
                            "paidCents": paid_cap,
                            "orderTotalCents": total,
                        },
                    )
                )

            # 订单内部 refundBudget 实退总额 <= 实付上限，且与订单成功退款单总额严格一致（三账互校）
            rb = order.get("refundBudget") or {}
            rb_paid_cents = sum(int(v) for v in (rb.get("paidCents") or {}).values()) + int(rb.get("freightPaid", 0))
            if rb_paid_cents > paid_cap:
                violations.append(
                    Violation(
                        invariant_id="INV-2-BUDGET-EXCEEDS-PAID",
                        category="money",
                        message=f"订单 {oid} refundBudget 已退金额 {rb_paid_cents} 分超过实付 {paid_cap} 分",
                        step_index=step_index,
                        action_kind=action_kind,
                        details={"orderId": oid, "budgetPaidCents": rb_paid_cents, "paidCents": paid_cap},
                    )
                )
            if rb_paid_cents != refund_sum:
                violations.append(
                    Violation(
                        invariant_id="INV-2-REFUND-LEDGER-MISMATCH",
                        category="money",
                        message=(
                            f"订单 {oid} 退款三账不一致："
                            f"refundBudget.paidCents+freightPaid={rb_paid_cents} != succeededRefunds={refund_sum}"
                        ),
                        step_index=step_index,
                        action_kind=action_kind,
                        details={
                            "orderId": oid,
                            "budgetPaidCents": rb_paid_cents,
                            "succeededRefundCents": refund_sum,
                        },
                    )
                )

            # 未支付或水单未核验订单绝不进入可发货/已发货状态
            # 对公 BANK 渠道在未走人工 bankClaim 路径下，任何进入 SUCCEEDED 态的支付单都必须具备 VERIFIED 水单
            unverified_succeeded_banks = [
                p
                for p in succeeded_payments
                if p.get("channel") == "BANK"
                and not any(v.get("state") == "VERIFIED" for v in vouchers_by_payment.get(p["id"], []))
            ]
            for bad_bank in unverified_succeeded_banks:
                pv_states = [v.get("state") for v in vouchers_by_payment.get(bad_bank["id"], [])]
                violations.append(
                    Violation(
                        invariant_id="INV-2-UNPAID-SHIPPABLE-OR-SHIPPED",
                        category="money",
                        message=(
                            f"对公银行支付单 {bad_bank['id']}（订单 {oid}）在无 VERIFIED 核验水单"
                            f"（vouchers={pv_states}）的情况下即进入 SUCCEEDED 实付态"
                        ),
                        step_index=step_index,
                        action_kind=action_kind,
                        details={
                            "orderId": oid,
                            "paymentId": bad_bank["id"],
                            "orderState": order_state,
                            "paymentState": payment_state,
                            "voucherStates": pv_states,
                        },
                    )
                )

            verified_payments = [
                p
                for p in succeeded_payments
                if p.get("channel") != "BANK"
                or any(v.get("state") == "VERIFIED" for v in vouchers_by_payment.get(p["id"], []))
            ]
            has_verified_payment = len(verified_payments) > 0
            shipped_map = _int_map(order.get("shipped"))
            total_shipped = sum(shipped_map.values())
            order_shipments = shipments_by_order.get(oid, [])
            if payment_state == "UNPAID" or not has_verified_payment:
                if order_state in ("ACTIVE", "COMPLETED") or total_shipped > 0 or len(order_shipments) > 0:
                    violations.append(
                        Violation(
                            invariant_id="INV-2-UNPAID-SHIPPABLE-OR-SHIPPED",
                            category="money",
                            message=(
                                f"未实付或水单未核验订单 {oid}（paymentState={payment_state}, state={order_state}）"
                                f"进入可发货/已发货状态（shipped={total_shipped}, shipments={len(order_shipments)}）"
                            ),
                            step_index=step_index,
                            action_kind=action_kind,
                            details={
                                "orderId": oid,
                                "orderState": order_state,
                                "paymentState": payment_state,
                                "totalShipped": total_shipped,
                                "shipmentCount": len(order_shipments),
                                "verifiedPaymentCount": len(verified_payments),
                            },
                        )
                    )

        return violations

    def _check_inventory_conservation(
        self,
        snapshot: WorldSnapshot,
        take_all_listing_ids: set[str],
        tracked_stock_ids: set[str],
        step_index: int,
        action_kind: str,
    ) -> list[Violation]:
        violations: list[Violation] = []

        # 1. 所有库存项 available >= 0 且基础计数非负
        for stock_id, inv in snapshot.inventories.items():
            on_hand = int(inv.get("onHand", 0))
            reserved = int(inv.get("reserved", 0))
            sold = int(inv.get("sold", 0))
            restock_quota = int(inv.get("refundRestockQuota", 0))
            available = on_hand - reserved
            if on_hand < 0 or reserved < 0 or sold < 0 or available < 0 or restock_quota < 0 or restock_quota > sold:
                violations.append(
                    Violation(
                        invariant_id="INV-3-STOCK-NON-NEGATIVE",
                        category="inventory",
                        message=(
                            f"库存项 {stock_id} 出现负值或超卖：onHand={on_hand}, reserved={reserved}, "
                            f"available={available}, sold={sold}, refundRestockQuota={restock_quota}"
                        ),
                        step_index=step_index,
                        action_kind=action_kind,
                        details={
                            "stockId": stock_id,
                            "onHand": on_hand,
                            "reserved": reserved,
                            "available": available,
                            "sold": sold,
                            "refundRestockQuota": restock_quota,
                        },
                    )
                )

        # 2. TAKE_ALL 清仓整批绝不一物二卖（最多一笔非 CANCELLED/CLOSED 有效订单占用或成交）
        take_all_active_orders: dict[str, list[str]] = {lid: [] for lid in take_all_listing_ids}
        expected_reserved_by_stock: dict[str, int] = {sid: 0 for sid in tracked_stock_ids}

        for order in snapshot.orders:
            oid = order["id"]
            state = str(order.get("state", ""))
            for line in order.get("lines") or []:
                lid = str(line.get("listingId", ""))
                sid = str(line.get("stockId") or lid)
                qty = int(line.get("quantity", 0))
                if lid in take_all_listing_ids and state not in ("CANCELLED", "CLOSED"):
                    take_all_active_orders.setdefault(lid, []).append(oid)
                if sid in expected_reserved_by_stock and state in ("PENDING_PAYMENT", "CLOSING"):
                    expected_reserved_by_stock[sid] += qty

        for lid, active_oids in take_all_active_orders.items():
            if len(active_oids) > 1:
                violations.append(
                    Violation(
                        invariant_id="INV-3-TAKE-ALL-DOUBLE-SELL",
                        category="inventory",
                        message=f"TAKE_ALL 清仓整批 {lid} 同时被多笔有效订单占用/成交：{active_oids}",
                        step_index=step_index,
                        action_kind=action_kind,
                        details={"listingId": lid, "activeOrderIds": active_oids},
                    )
                )

        # 3. 预占库存守恒：reserved 必须严格等于待付/关单中订单占用量之和（取消/关闭必归还）
        for sid, expected_res in expected_reserved_by_stock.items():
            inv = snapshot.inventories.get(sid)
            if inv is None:
                continue
            actual_res = int(inv.get("reserved", 0))
            if actual_res != expected_res:
                violations.append(
                    Violation(
                        invariant_id="INV-3-RESERVATION-CONSERVATION",
                        category="inventory",
                        message=(
                            f"库存项 {sid} 预占不守恒：实际 reserved={actual_res}，"
                            f"待付/关单中订单合计占用={expected_res}"
                        ),
                        step_index=step_index,
                        action_kind=action_kind,
                        details={
                            "stockId": sid,
                            "actualReserved": actual_res,
                            "expectedReserved": expected_res,
                        },
                    )
                )

        return violations

    def _check_fulfillment_and_aftersales(
        self,
        snapshot: WorldSnapshot,
        step_index: int,
        action_kind: str,
        observed_aftersales: Optional[dict[str, dict[str, Any]]] = None,
    ) -> list[Violation]:
        violations: list[Violation] = []
        obs_map = observed_aftersales or {}
        shipments_by_order: dict[str, list[dict[str, Any]]] = {}
        shipments_by_id: dict[str, dict[str, Any]] = {}
        for s in snapshot.shipments:
            shipments_by_order.setdefault(s["orderId"], []).append(s)
            shipments_by_id[s["id"]] = s

        # 按订单汇总出箱 GoodsReceived / GoodsHandedOver 事件时间，独立判定“是否存在未结案售后期间发生确认收货”
        receipt_events_by_order: dict[str, list[tuple[dt.datetime, str]]] = {}
        for evt in snapshot.outbox:
            if evt.get("eventType") not in ("GoodsReceived", "GOODS_RECEIVED", "GoodsHandedOver", "GOODS_HANDED_OVER"):
                continue
            sid = evt.get("aggregateId")
            ship = shipments_by_id.get(sid) if isinstance(sid, str) else None
            ts = _parse_iso_ts(evt.get("occurredAt"))
            if ship is not None and ts is not None:
                receipt_events_by_order.setdefault(ship["orderId"], []).append((ts, sid))

        aftersales_by_order: dict[str, list[dict[str, Any]]] = {}
        open_refund_only_as_by_order: dict[str, list[dict[str, Any]]] = {}
        for case in snapshot.aftersales:
            aftersales_by_order.setdefault(case["orderId"], []).append(case)
            if case.get("state") not in ("CLOSED", "REFUNDED") and case.get("type") == "REFUND_ONLY":
                open_refund_only_as_by_order.setdefault(case["orderId"], []).append(case)

        succeeded_refunds_by_as: dict[str, int] = {}
        for ref in snapshot.refunds:
            if ref.get("state") == "SUCCEEDED" and ref.get("afterSalesId"):
                aid = str(ref["afterSalesId"])
                succeeded_refunds_by_as[aid] = succeeded_refunds_by_as.get(aid, 0) + int(ref.get("amountCents", 0))

        for order in snapshot.orders:
            oid = order["id"]
            shipped_map = _int_map(order.get("shipped"))
            received_map = _int_map(order.get("received"))
            rb = order.get("refundBudget") or {}
            paid_qty_map = _int_map(rb.get("paidQty"))
            unshipped_ref_map = _int_map(rb.get("unshippedRefundedQty"))
            intransit_ref_map = _int_map(rb.get("inTransitRefundedQty"))
            frozen_unshipped_map = _int_map(rb.get("frozenUnshippedQty"))
            frozen_by_ship = _nested_int_map(rb.get("frozenByShipment"))

            # 1. 因果守恒（严格基于真实 17 字段 HTTP 线协议 + 出箱事件 + 黑盒客户端已观测 aftersales.open 载荷）：
            #    (a) 凡出箱记录显示某笔售后在开启后、终结前发生了 GOODS_RECEIVED / GOODS_HANDED_OVER 签收，
            #        即证明在途/未结案售后冻结期间放行了确认收货；
            #    (b) 凡已进入 REFUNDED 终态的 REFUND_ONLY 售后，若其开启时间早于该订单最早一条签收事件
            #        （即开启时该订单尚未发生任何签收，数学上 100% 必属签收前 PRE_RECEIPT 池），或黑盒客户端
            #        观测到其 aftersales.open 请求为 PRE_RECEIPT / 显式绑定 shipmentId，则计入订单行级
            #        proven_pre_receipt_refunded_qty 与包裹级 proven_ship_intransit_refunded，
            #        防止后端漏写 inTransitRefunded / inTransitRefundedQty 后在多包裹或部分发货场景放行事后签收达成钱货双得。
            order_receipt_events = receipt_events_by_order.get(oid, [])
            earliest_receipt_ts: Optional[dt.datetime] = min((ts for ts, _ in order_receipt_events), default=None)
            proven_pre_receipt_refunded_qty: dict[str, int] = {}
            proven_ship_intransit_refunded: dict[str, dict[str, int]] = {}
            for case in aftersales_by_order.get(oid, []):
                cid = str(case["id"])
                obs = obs_map.get(cid) or {}
                obs_pool = obs.get("refundPool")
                obs_ship_id = obs.get("shipmentId") if isinstance(obs.get("shipmentId"), str) and obs.get("shipmentId") else None
                is_obs_pre_receipt = obs_pool == "PRE_RECEIPT" or obs_ship_id is not None

                opened_at = _parse_iso_ts(case.get("createdAt"))
                if opened_at is None:
                    for entry in case.get("timeline") or []:
                        if entry.get("action") == "OPENED":
                            opened_at = _parse_iso_ts(entry.get("occurredAt"))
                            break
                if case.get("state") == "REFUNDED" and case.get("type") == "REFUND_ONLY":
                    alloc_qty = _int_map((case.get("allocation") or {}).get("quantities"))
                    case_qty = alloc_qty if alloc_qty else _int_map(obs.get("quantities"))
                    is_before_first_receipt = (
                        opened_at is not None and earliest_receipt_ts is not None and opened_at < earliest_receipt_ts
                    )
                    if is_before_first_receipt or is_obs_pre_receipt:
                        for lid, q in case_qty.items():
                            if q > 0:
                                proven_pre_receipt_refunded_qty[lid] = proven_pre_receipt_refunded_qty.get(lid, 0) + q
                    if obs_ship_id is not None:
                        ship_bucket = proven_ship_intransit_refunded.setdefault(obs_ship_id, {})
                        for lid, q in case_qty.items():
                            if q > 0:
                                ship_bucket[lid] = ship_bucket.get(lid, 0) + q
                if opened_at is None:
                    continue
                terminal_at: Optional[dt.datetime] = None
                if case.get("state") in ("CLOSED", "REFUNDED"):
                    for entry in reversed(case.get("timeline") or []):
                        if entry.get("targetState") in ("CLOSED", "REFUNDED"):
                            terminal_at = _parse_iso_ts(entry.get("occurredAt"))
                            if terminal_at is not None:
                                break
                for recv_ts, recv_ship_id in order_receipt_events:
                    if opened_at < recv_ts and (terminal_at is None or recv_ts < terminal_at):
                        refunded_cents = succeeded_refunds_by_as.get(cid, 0)
                        violations.append(
                            Violation(
                                invariant_id="INV-4-NO-MONEY-GOODS-DOUBLE-WIN",
                                category="fulfillment",
                                message=(
                                    f"订单 {oid} 在售后 {cid}（type={case.get('type')}, state={case.get('state')}）"
                                    f"未结案冻结期间，包裹 {recv_ship_id} 竟完成确认收货（已退={refunded_cents}分，钱货双得）"
                                ),
                                step_index=step_index,
                                action_kind=action_kind,
                                details={
                                    "orderId": oid,
                                    "afterSalesId": cid,
                                    "afterSalesType": case.get("type"),
                                    "afterSalesState": case.get("state"),
                                    "shipmentId": recv_ship_id,
                                    "openedAt": opened_at.isoformat(),
                                    "receivedAt": recv_ts.isoformat(),
                                    "terminalAt": terminal_at.isoformat() if terminal_at else None,
                                    "succeededRefundCents": refunded_cents,
                                },
                            )
                        )
                        break

            # 2. 基于黑盒客户端已观测的未结案签收前 REFUND_ONLY，累计订单行级与包裹级在途冻结件数
            open_pre_receipt_refund_only_qty: dict[str, int] = {}
            proven_ship_intransit_open: dict[str, dict[str, int]] = {}
            for case in open_refund_only_as_by_order.get(oid, []):
                cid = str(case["id"])
                obs = obs_map.get(cid) or {}
                obs_pool = obs.get("refundPool")
                obs_ship_id = obs.get("shipmentId") if isinstance(obs.get("shipmentId"), str) and obs.get("shipmentId") else None
                is_obs_pre_receipt = obs_pool == "PRE_RECEIPT" or obs_ship_id is not None
                alloc_qty = _int_map((case.get("allocation") or {}).get("quantities"))
                case_qty = alloc_qty if alloc_qty else _int_map(obs.get("quantities"))
                if is_obs_pre_receipt:
                    for lid, q in case_qty.items():
                        if q > 0:
                            open_pre_receipt_refund_only_qty[lid] = open_pre_receipt_refund_only_qty.get(lid, 0) + q
                if obs_ship_id is not None:
                    ship_open_bucket = proven_ship_intransit_open.setdefault(obs_ship_id, {})
                    for lid, q in case_qty.items():
                        if q > 0:
                            ship_open_bucket[lid] = ship_open_bucket.get(lid, 0) + q

            # 汇总包裹维度发货量与签收量（READY 自提单未核销全退进入 CANCELLED 时保留 quantities 快照但订单 shipped 已归零，不计入 ship_sum）
            ship_sum_by_line: dict[str, int] = {}
            for ship in shipments_by_order.get(oid, []):
                s_qty = _int_map(ship.get("quantities"))
                s_rec = _int_map(ship.get("received"))
                s_intransit_ref = _int_map(ship.get("inTransitRefunded"))
                s_frozen = frozen_by_ship.get(ship["id"], {})
                s_proven_sir = proven_ship_intransit_refunded.get(ship["id"], {})
                s_proven_sf = proven_ship_intransit_open.get(ship["id"], {})
                if ship.get("state") == "CANCELLED":
                    for lid, sr in s_rec.items():
                        if sr != 0:
                            violations.append(
                                Violation(
                                    invariant_id="INV-4-SHIPMENT-BOUNDS",
                                    category="fulfillment",
                                    message=f"已取消包裹 {ship['id']} 行 {lid} 存在非零签收量：received={sr}",
                                    step_index=step_index,
                                    action_kind=action_kind,
                                    details={"shipmentId": ship["id"], "lineId": lid, "received": sr, "state": "CANCELLED"},
                                )
                            )
                    continue
                for lid, sq in s_qty.items():
                    sr = s_rec.get(lid, 0)
                    sir = s_intransit_ref.get(lid, 0)
                    sf = s_frozen.get(lid, 0)
                    proven_sir = s_proven_sir.get(lid, 0)
                    proven_sf = s_proven_sf.get(lid, 0)
                    eff_sir = max(sir, proven_sir)
                    eff_sf = max(sf, proven_sf)
                    ship_sum_by_line[lid] = ship_sum_by_line.get(lid, 0) + sq
                    if sq <= 0 or sr < 0 or sr > sq:
                        violations.append(
                            Violation(
                                invariant_id="INV-4-SHIPMENT-BOUNDS",
                                category="fulfillment",
                                message=f"包裹 {ship['id']} 行 {lid} 签收/发货越界：received={sr}, quantities={sq}",
                                step_index=step_index,
                                action_kind=action_kind,
                                details={"shipmentId": ship["id"], "lineId": lid, "received": sr, "shipped": sq},
                            )
                        )
                    if sr + eff_sir + eff_sf > sq:
                        violations.append(
                            Violation(
                                invariant_id="INV-4-NO-MONEY-GOODS-DOUBLE-WIN",
                                category="fulfillment",
                                message=(
                                    f"包裹 {ship['id']} 行 {lid} 出现钱货双得："
                                    f"received({sr}) + effectiveInTransitRefunded({eff_sir}) "
                                    f"+ effectiveFrozen({eff_sf}) > shipped({sq})"
                                ),
                                step_index=step_index,
                                action_kind=action_kind,
                                details={
                                    "orderId": oid,
                                    "shipmentId": ship["id"],
                                    "lineId": lid,
                                    "received": sr,
                                    "inTransitRefunded": sir,
                                    "provenInTransitRefunded": proven_sir,
                                    "frozenInTransit": sf,
                                    "provenOpenInTransit": proven_sf,
                                    "shipped": sq,
                                },
                            )
                        )

            for line in order.get("lines") or []:
                line_id = str(line["lineId"])
                qty = int(line.get("quantity", 0))
                shipped_qty = shipped_map.get(line_id, 0)
                received_qty = received_map.get(line_id, 0)

                if shipped_qty < 0 or shipped_qty > qty:
                    violations.append(
                        Violation(
                            invariant_id="INV-4-SHIPPED-LE-QTY",
                            category="fulfillment",
                            message=f"订单 {oid} 行 {line_id} 已发货数 {shipped_qty} 越界（购买数={qty}）",
                            step_index=step_index,
                            action_kind=action_kind,
                            details={"orderId": oid, "lineId": line_id, "shippedQty": shipped_qty, "quantity": qty},
                        )
                    )
                if received_qty < 0 or received_qty > shipped_qty:
                    violations.append(
                        Violation(
                            invariant_id="INV-4-RECEIVED-LE-SHIPPED",
                            category="fulfillment",
                            message=f"订单 {oid} 行 {line_id} 已收货数 {received_qty} 超过已发货数 {shipped_qty}",
                            step_index=step_index,
                            action_kind=action_kind,
                            details={
                                "orderId": oid,
                                "lineId": line_id,
                                "receivedQty": received_qty,
                                "shippedQty": shipped_qty,
                            },
                        )
                    )

                # 包裹发货总量与订单 shipped 一致
                if ship_sum_by_line.get(line_id, 0) != shipped_qty:
                    violations.append(
                        Violation(
                            invariant_id="INV-4-SHIPMENT-ORDER-MISMATCH",
                            category="fulfillment",
                            message=(
                                f"订单 {oid} 行 {line_id} 订单 shipped={shipped_qty} "
                                f"与包裹汇总 {ship_sum_by_line.get(line_id, 0)} 不一致"
                            ),
                            step_index=step_index,
                            action_kind=action_kind,
                            details={
                                "orderId": oid,
                                "lineId": line_id,
                                "orderShipped": shipped_qty,
                                "shipmentSum": ship_sum_by_line.get(line_id, 0),
                            },
                        )
                    )

                # 签收前（未发/在途）退款或冻结件数 + 已确认收货件数 不得超过购买件数（防止钱货双得）
                frozen_intransit_total = sum(m.get(line_id, 0) for m in frozen_by_ship.values())
                effective_pre_receipt_refunded = max(
                    unshipped_ref_map.get(line_id, 0) + intransit_ref_map.get(line_id, 0),
                    proven_pre_receipt_refunded_qty.get(line_id, 0),
                )
                effective_pre_receipt_frozen = max(
                    frozen_unshipped_map.get(line_id, 0) + frozen_intransit_total,
                    open_pre_receipt_refund_only_qty.get(line_id, 0),
                )
                pre_receipt_claimed = effective_pre_receipt_refunded + effective_pre_receipt_frozen
                if received_qty + pre_receipt_claimed > qty:
                    violations.append(
                        Violation(
                            invariant_id="INV-4-NO-MONEY-GOODS-DOUBLE-WIN",
                            category="fulfillment",
                            message=(
                                f"订单 {oid} 行 {line_id} 违反签收前退款/在途冻结与收货互斥（钱货双得）："
                                f"received({received_qty}) + preReceiptClaimed({pre_receipt_claimed}) > qty({qty})"
                            ),
                            step_index=step_index,
                            action_kind=action_kind,
                            details={
                                "orderId": oid,
                                "lineId": line_id,
                                "receivedQty": received_qty,
                                "preReceiptClaimed": pre_receipt_claimed,
                                "provenPreReceiptRefundedQty": proven_pre_receipt_refunded_qty.get(line_id, 0),
                                "openPreReceiptRefundOnlyQty": open_pre_receipt_refund_only_qty.get(line_id, 0),
                                "quantity": qty,
                            },
                        )
                    )

                # 额外兜底：已退件数不得超过购买件数
                paid_qty = paid_qty_map.get(line_id, 0)
                if paid_qty > qty:
                    violations.append(
                        Violation(
                            invariant_id="INV-4-PAID-QTY-EXCEEDS-QTY",
                            category="fulfillment",
                            message=f"订单 {oid} 行 {line_id} 已退件数 {paid_qty} 超过购买件数 {qty}",
                            step_index=step_index,
                            action_kind=action_kind,
                            details={"orderId": oid, "lineId": line_id, "paidQty": paid_qty, "quantity": qty},
                        )
                    )

        return violations
