#!/usr/bin/env python3
"""多角色有状态随机动作生成器（Stateful Action Generator）与符号化回放执行器。

设计要点：
1. 纯黑盒：影子状态（ShadowState）完全从 HTTP 响应学习，不读任何后端内部文件或类；
2. 确定性可复现：仅使用基于种子的局部 random.Random(seed)，按索引有序抽取，不依赖随机 UUID 或集合无序迭代；
3. 符号化引用（{{order:0}} 等）：动作步骤同时保存符号模板与实际渲染载荷，支持在干净实例上缩减（Shrinking）与 --reproduce 一键回放；
4. 对抗动作占比 >= 25%（默认配置约 32%），覆盖幂等重放/篡改/撤权禁用重放、跨买家/跨商家越权、自审退款、未付强发、在途售后强收、已全退重复开售后、错提货码等。
"""

from __future__ import annotations

import copy
import datetime as dt
import random
import re
from dataclasses import dataclass, field
from typing import Any, Optional

from .http_client import ActionStep, HttpClient, HttpRead500Error, HttpResult
from .oracle import ConservationOracle, Violation, WorldSnapshot, fetch_world_snapshot
from .scenario_setup import INVOICE_PDF_POOL_SIZE, RED_INVOICE_PDF_POOL_SIZE, WorldContext

SYMBOL_RE = re.compile(r"^\{\{([a-zA-Z0-9_.:-]+)\}\}$")
INLINE_SYMBOL_RE = re.compile(r"\{\{([a-zA-Z0-9_.:-]+)\}\}")


@dataclass
class IdempotencyRecord:
    """已执行成功（或确定结果）的写命令历史，用于原样重放与篡改冲突测试。"""

    actor: str
    command: str
    path: str
    symbolic_path: str
    payload: dict[str, Any]
    symbolic_payload: dict[str, Any]
    idempotency_key: str
    status: int
    resource_id: Optional[str]
    target_kind: Optional[str] = None
    target_id: Optional[str] = None
    symbolic_target_id: Optional[str] = None


@dataclass
class ShadowState:
    """完全由 HTTP 响应驱动的黑盒影子状态与符号表。"""

    symbols: dict[str, str] = field(default_factory=dict)
    id_to_symbol: dict[str, str] = field(default_factory=dict)
    seq_counters: dict[str, int] = field(default_factory=dict)
    # 有序实体列表，保证相同种子下遍历顺序 100% 确定
    quotes: list[dict[str, Any]] = field(default_factory=list)
    orders: list[dict[str, Any]] = field(default_factory=list)
    payments: list[dict[str, Any]] = field(default_factory=list)
    vouchers: list[dict[str, Any]] = field(default_factory=list)
    shipments: list[dict[str, Any]] = field(default_factory=list)
    dispatches: list[dict[str, Any]] = field(default_factory=list)
    aftersales: list[dict[str, Any]] = field(default_factory=list)
    refunds: list[dict[str, Any]] = field(default_factory=list)
    invoices: list[dict[str, Any]] = field(default_factory=list)
    pickup_codes: dict[str, str] = field(default_factory=dict)
    intransit_aftersales_shipments: dict[str, str] = field(default_factory=dict)
    # 黑盒客户端观测到的 aftersales.open 成功请求载荷（refundPool / shipmentId / quantities），
    # 因为真实 HTTP 线协议 CommandResponses.AfterSalesCase 不回传内部 refundTarget 字段
    observed_aftersales: dict[str, dict[str, Any]] = field(default_factory=dict)
    listing_versions: dict[str, int] = field(default_factory=dict)
    listing_states: dict[str, str] = field(default_factory=dict)
    stock_versions: dict[str, int] = field(default_factory=dict)
    cart_versions: dict[str, int] = field(default_factory=lambda: {"buyer_a": -1, "buyer_b": -1})
    cart_has_items: dict[str, bool] = field(default_factory=lambda: {"buyer_a": False, "buyer_b": False})
    idempotency_history: list[IdempotencyRecord] = field(default_factory=list)
    wrong_pickup_attempts: int = 0
    disabled_replay_count: int = 0
    revoked_replay_count: int = 0
    temp_staff_role_key: Optional[str] = None
    temp_staff_disabled_key: Optional[str] = None
    temp_staff_disabled_payload: Optional[dict[str, Any]] = None
    temp_staff_disabled_sym_payload: Optional[dict[str, Any]] = None
    temp_staff_role_payload: Optional[dict[str, Any]] = None
    temp_staff_role_sym_payload: Optional[dict[str, Any]] = None
    invoice_pdf_cursor: int = 0
    red_invoice_pdf_cursor: int = 0

    def bind(self, sym: str, real_id: str) -> None:
        self.symbols[sym] = real_id
        self.id_to_symbol[real_id] = sym

    def alloc_symbol(self, prefix: str, real_id: str) -> str:
        """为首次出现的服务端资源分配单调递增且永不复用的不可变符号名。"""
        if real_id in self.id_to_symbol:
            return self.id_to_symbol[real_id]
        n = self.seq_counters.get(prefix, 0)
        self.seq_counters[prefix] = n + 1
        sym = f"{prefix}:{n}"
        self.bind(sym, real_id)
        return sym

    def bind_or_alloc(self, prefix: str, real_id: str, preferred_sym: Optional[str] = None) -> str:
        """回放时若步骤记录了原产符号名，则直接绑定原符号名，避免剔除前置步骤引发符号移位。"""
        if preferred_sym:
            self.bind(preferred_sym, real_id)
            if preferred_sym.startswith(prefix + ":"):
                suffix = preferred_sym[len(prefix) + 1 :]
                if suffix.isdigit():
                    self.seq_counters[prefix] = max(self.seq_counters.get(prefix, 0), int(suffix) + 1)
            return preferred_sym
        return self.alloc_symbol(prefix, real_id)

    def sym_of(self, real_id: str) -> str:
        if real_id in self.id_to_symbol:
            return "{{" + self.id_to_symbol[real_id] + "}}"
        return real_id


def init_shadow_state(world: WorldContext, client: HttpClient) -> ShadowState:
    """从初始 WorldContext 构建确定性符号表与影子状态。"""
    st = ShadowState()
    for alias, acc in world.actors.items():
        st.bind(f"user:{alias}", acc.user_id)
    for alias, m in world.merchants.items():
        st.bind(f"merchant:{alias}", m["id"])
    for alias, pp in world.pickup_points.items():
        st.bind(f"pp:{alias}", pp["id"])
    for alias, sup in world.suppliers.items():
        st.bind(f"supplier:{alias}", sup["id"])
    for alias, ev_id in world.evidence.items():
        st.bind(f"ev:{alias}", ev_id)
    for alias, prof_id in world.invoice_profiles.items():
        st.bind(f"invprof:{alias}", prof_id)
    for alias, lf in world.listings.items():
        st.bind(f"listing:{alias}", lf.listing_id)
        st.bind(f"target:{alias}", lf.target_id)
        st.bind(f"stock:{alias}", lf.stock_id)
        st.listing_versions[alias] = lf.version
        st.listing_states[alias] = "PUBLISHED"

    # 拉取初始库存版本号，便于 inventory.adjust 携带正确的 expectedVersion
    for seller_alias, m in world.merchants.items():
        inv_items = client.query_all("inventory", world.token(seller_alias), scope="merchant", merchant_id=m["id"])
        for inv in inv_items:
            st.stock_versions[inv["id"]] = int(inv.get("version", 0))
    return st


def resolve_symbols(obj: Any, symbols: dict[str, str]) -> tuple[Any, bool]:
    """递归解析符号占位符 {{...}}；若存在未绑定符号则返回 (None, False)。"""
    if isinstance(obj, str):
        m = SYMBOL_RE.match(obj)
        if m:
            key = m.group(1)
            if key not in symbols:
                return None, False
            return symbols[key], True
        if "{{" in obj:
            missing = False

            def repl(match: re.Match[str]) -> str:
                nonlocal missing
                k = match.group(1)
                if k not in symbols:
                    missing = True
                    return match.group(0)
                return symbols[k]

            replaced = INLINE_SYMBOL_RE.sub(repl, obj)
            return (None, False) if missing else (replaced, True)
        return obj, True
    if isinstance(obj, list):
        out_list = []
        for item in obj:
            val, ok = resolve_symbols(item, symbols)
            if not ok:
                return None, False
            out_list.append(val)
        return out_list, True
    if isinstance(obj, dict):
        out_dict = {}
        for k, v in obj.items():
            rk, ok_k = resolve_symbols(k, symbols)
            if not ok_k:
                return None, False
            rv, ok_v = resolve_symbols(v, symbols)
            if not ok_v:
                return None, False
            out_dict[str(rk)] = rv
        return out_dict, True
    return obj, True


def _inventory_refund_signature(client: HttpClient, world: WorldContext) -> dict[str, Any]:
    """采集库存与退款轻量签名，用于校验同 key 重放绝不造成双倍扣减或双倍退款。"""
    inv_sig: dict[str, tuple[int, int, int]] = {}
    for seller_alias, m in world.merchants.items():
        items = client.query_all("inventory", world.token(seller_alias), scope="merchant", merchant_id=m["id"])
        for inv in items:
            inv_sig[inv["id"]] = (int(inv.get("onHand", 0)), int(inv.get("reserved", 0)), int(inv.get("sold", 0)))
    refunds = client.query_all("refunds", world.token("root"), scope="platform")
    world_merchants = {m["id"] for m in world.merchants.values()}
    ref_sig = sorted(
        (r["id"], r.get("state"), int(r.get("amountCents", 0)))
        for r in refunds
        if r.get("merchantId") in world_merchants
    )
    return {"inventory_signature": inv_sig, "refund_signature": ref_sig}


def _read_target_snapshot(
    client: HttpClient, world: WorldContext, kind: Optional[str], rid: Optional[str]
) -> tuple[Optional[int], Optional[dict[str, Any]]]:
    if not kind or not rid:
        return None, None
    res = client.get_resource(kind, rid, world.token("root"))
    if res.status >= 500 or res.status == 0:
        raise HttpRead500Error(
            path=f"/api/resources/{kind}/{rid}",
            status=res.status,
            error_code=res.error_code,
            raw_text=res.raw_text[:300],
        )
    if res.ok and isinstance(res.data, dict) and "version" in res.data:
        return int(res.data["version"]), res.data
    return None, None


def _read_target_version(client: HttpClient, world: WorldContext, kind: Optional[str], rid: Optional[str]) -> Optional[int]:
    ver, _ = _read_target_snapshot(client, world, kind, rid)
    return ver


def _is_background_wechat_close_version_bump(
    client: HttpClient,
    world: WorldContext,
    step: ActionStep,
    before_ver: Optional[int],
    before_doc: Optional[dict[str, Any]],
    after_ver: Optional[int],
    after_doc: Optional[dict[str, Any]],
) -> bool:
    """精确甄别 LocalServer 后台 reliability-jobs 的 WechatOrderClosed 并发推进版本号，绝不放过任何真实写透缺陷。"""
    if (
        step.target_kind != "orders"
        or not step.target_id
        or before_ver is None
        or after_ver is None
        or after_ver != before_ver + 1
        or not isinstance(before_doc, dict)
        or not isinstance(after_doc, dict)
    ):
        return False
    if before_doc.get("state") != "CLOSING" or after_doc.get("state") != "CANCELLED":
        return False
    for invariant_field in ("paymentState", "shipped", "received", "refundBudget"):
        if before_doc.get(invariant_field) != after_doc.get(invariant_field):
            return False
    audits = client.query_all("audit", world.token("root"), scope="platform")
    has_system_close = any(
        a.get("targetId") == step.target_id
        and a.get("command") == "WechatOrderClosed"
        and a.get("ownerId") == "system:wechat"
        for a in audits
    )
    return has_system_close


def _upsert_by_id(items: list[dict[str, Any]], obj: dict[str, Any]) -> int:
    oid = obj.get("id")
    if not oid:
        return -1
    for i, existing in enumerate(items):
        if existing.get("id") == oid:
            items[i] = obj
            return i
    items.append(obj)
    return len(items) - 1


def _sync_shadow_from_snapshot(st: ShadowState, snap: WorldSnapshot) -> None:
    """用权威 HTTP 快照刷新影子状态中的订单/支付/水单/包裹/售后/退款/发票/库存版本。"""
    for o in snap.orders:
        _upsert_by_id(st.orders, o)
        order_sym = st.alloc_symbol("order", o["id"])
        for li, line in enumerate(o.get("lines") or []):
            lid = line.get("lineId")
            if lid and lid not in st.id_to_symbol:
                st.bind(f"{order_sym}:line:{li}", lid)
    for p in snap.payments:
        _upsert_by_id(st.payments, p)
        st.alloc_symbol("payment", p["id"])
    for v in snap.vouchers:
        _upsert_by_id(st.vouchers, v)
        st.alloc_symbol("voucher", v["id"])
    for s in snap.shipments:
        _upsert_by_id(st.shipments, s)
        st.alloc_symbol("shipment", s["id"])
    for a in snap.aftersales:
        _upsert_by_id(st.aftersales, a)
        st.alloc_symbol("aftersales", a["id"])
    for r in snap.refunds:
        _upsert_by_id(st.refunds, r)
        st.alloc_symbol("refund", r["id"])
    for inv in snap.invoices:
        _upsert_by_id(st.invoices, inv)
        st.alloc_symbol("invoice", inv["id"])
    for sid, inv_item in snap.inventories.items():
        st.stock_versions[sid] = int(inv_item.get("version", 0))


class StatefulFuzzSession:
    """单个种子的有状态随机测试会话。"""

    def __init__(
        self,
        client: HttpClient,
        world: WorldContext,
        oracle: ConservationOracle,
        seed: int,
        check_every: int = 1,
        adversarial_ratio: float = 0.32,
    ) -> None:
        self.client = client
        self.world = world
        self.oracle = oracle
        self.seed = seed
        self.check_every = max(1, check_every)
        self.adversarial_ratio = adversarial_ratio
        self.rng = random.Random(seed)
        self.state = init_shadow_state(world, client)
        self.steps: list[ActionStep] = []
        self.step_stats: dict[str, int] = {}
        self.status_stats: dict[int, int] = {}
        self.positive_count = 0
        self.adversarial_count = 0
        self.oracle_checks = 0
        self.exempted_violations: list[Violation] = []
        self.key_counter = 0
        self.last_result: Optional[HttpResult] = None

    def _next_key(self, tag: str) -> str:
        self.key_counter += 1
        return f"fz-s{self.seed}-{tag}-{self.key_counter:05d}"

    def _now_iso(self) -> str:
        return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    def run_steps(self, num_steps: int) -> Optional[Violation]:
        """执行 num_steps 步跨角色混合随机动作，发现首个未豁免违例立即返回。"""
        for i in range(num_steps):
            step = self._generate_next_step(i)
            violation = self.execute_and_check(step, force_global_check=((i + 1) % self.check_every == 0))
            if violation is not None:
                return violation

        # 结束前必做一次全量全局守恒检查
        try:
            snap = fetch_world_snapshot(self.client, self.world)
            self.oracle_checks += 1
            final_violations = self.oracle.check_global_snapshot(
                snap,
                self.world.take_all_listing_ids,
                self.world.tracked_stock_ids,
                step_index=max(0, len(self.steps) - 1),
                action_kind="final_global_check",
                observed_aftersales=self.state.observed_aftersales,
            )
            if any(not v.exempted for v in final_violations):
                # 与 execute_and_check 一致：复采一次一致快照以消除 LocalServer 后台 reliability-jobs 导致的瞬态撕裂读
                snap_confirm = fetch_world_snapshot(self.client, self.world)
                final_violations = self.oracle.check_global_snapshot(
                    snap_confirm,
                    self.world.take_all_listing_ids,
                    self.world.tracked_stock_ids,
                    step_index=max(0, len(self.steps) - 1),
                    action_kind="final_global_check",
                    observed_aftersales=self.state.observed_aftersales,
                )
        except HttpRead500Error as err:
            return self._read_500_violation(err, step_index=max(0, len(self.steps) - 1), action_kind="final_global_check")
        return self._partition_violations(final_violations)

    def _read_500_violation(self, err: HttpRead500Error, step_index: int, action_kind: str) -> Optional[Violation]:
        v = Violation(
            invariant_id="INV-1-NO-500",
            category="no_500",
            message=f"全局快照只读接口 {err.path} 返回 HTTP {err.status}",
            step_index=step_index,
            action_kind=action_kind,
            details={
                "status": err.status,
                "path": err.path,
                "errorCode": err.error_code,
                "rawText": err.raw_text,
            },
        )
        return self._partition_violations([v])

    def _partition_violations(self, violations: list[Violation]) -> Optional[Violation]:
        for v in violations:
            if v.exempted:
                self.exempted_violations.append(v)
            else:
                return v
        return None

    def execute_and_check(self, step: ActionStep, force_global_check: bool = True) -> Optional[Violation]:
        """执行单步动作、维护影子状态并触发单步 + 全局守恒检查。"""
        self.steps.append(step)
        self.step_stats[step.kind] = self.step_stats.get(step.kind, 0) + 1
        if step.category == "adversarial":
            self.adversarial_count += 1
        else:
            self.positive_count += 1

        # 特殊前置：撤权/禁用重放对抗动作需要临时撤权或禁用 temp_staff，执行完立即恢复并断言成功
        pre_setup = step.meta.get("pre_setup")
        if pre_setup == "revoke_temp_staff_role":
            pre_res = self.client.command(
                "platform.roles",
                {"userId": self.world.user_id("temp_staff"), "roles": []},
                self.world.token("root"),
                self._next_key("pre-revoke"),
            )
            if not pre_res.ok:
                raise RuntimeError(
                    f"pre_setup revoke_temp_staff_role 失败: HTTP {pre_res.status} ({pre_res.error_code})"
                )
        elif pre_setup == "disable_temp_staff":
            pre_res = self.client.command(
                "platform.userStatus",
                {"userId": self.world.user_id("temp_staff"), "enabled": False, "reason": "测试禁用重放"},
                self.world.token("root"),
                self._next_key("pre-disable"),
            )
            if not pre_res.ok:
                raise RuntimeError(
                    f"pre_setup disable_temp_staff 失败: HTTP {pre_res.status} ({pre_res.error_code})"
                )

        before_ver: Optional[int] = None
        before_doc: Optional[dict[str, Any]] = None
        after_ver: Optional[int] = None
        after_doc: Optional[dict[str, Any]] = None
        replay_before: Optional[dict[str, Any]] = None
        replay_after: Optional[dict[str, Any]] = None
        result: Optional[HttpResult] = None
        read_500_err: Optional[HttpRead500Error] = None
        try:
            before_ver, before_doc = _read_target_snapshot(self.client, self.world, step.target_kind, step.target_id)
            replay_before = (
                _inventory_refund_signature(self.client, self.world)
                if step.kind == "adv_idempotency_exact_replay"
                else None
            )

            token = self.world.token(step.actor)
            result = self.client.request(
                step.method,
                step.path,
                payload=step.payload,
                token=token,
                idempotency_key=step.idempotency_key,
                extra_headers=step.headers or None,
            )
            self.last_result = result
            self.status_stats[result.status] = self.status_stats.get(result.status, 0) + 1

            after_ver, after_doc = _read_target_snapshot(self.client, self.world, step.target_kind, step.target_id)
            if (
                step.category == "adversarial"
                and not result.ok
                and before_ver is not None
                and after_ver is not None
                and after_ver != before_ver
                and _is_background_wechat_close_version_bump(
                    self.client, self.world, step, before_ver, before_doc, after_ver, after_doc
                )
            ):
                before_ver = after_ver
                if isinstance(after_doc, dict) and after_doc.get("id"):
                    _upsert_by_id(self.state.orders, after_doc)
            replay_after = (
                _inventory_refund_signature(self.client, self.world)
                if step.kind == "adv_idempotency_exact_replay"
                else None
            )
        except HttpRead500Error as err:
            read_500_err = err
        finally:
            # 无论只读观测是否遇 500，均立即恢复 temp_staff 权限/状态，避免污染后续步骤
            if pre_setup == "revoke_temp_staff_role":
                post_res = self.client.command(
                    "platform.roles",
                    {"userId": self.world.user_id("temp_staff"), "roles": ["REVIEWER"]},
                    self.world.token("root"),
                    self._next_key("post-restore-role"),
                )
                if not post_res.ok:
                    raise RuntimeError(
                        f"post_restore revoke_temp_staff_role 失败: HTTP {post_res.status} ({post_res.error_code})"
                    )
            elif pre_setup == "disable_temp_staff":
                post_res = self.client.command(
                    "platform.userStatus",
                    {"userId": self.world.user_id("temp_staff"), "enabled": True, "reason": "恢复测试账号"},
                    self.world.token("root"),
                    self._next_key("post-enable"),
                )
                if not post_res.ok:
                    raise RuntimeError(
                        f"post_restore disable_temp_staff 失败: HTTP {post_res.status} ({post_res.error_code})"
                    )
                # 禁用会撤销旧会话，重新登录获取新会话
                relogin = self.client.request(
                    "POST",
                    "/api/auth/login",
                    {"login": self.world.actors["temp_staff"].login, "password": self.world.actors["temp_staff"].password},
                )
                if not relogin.ok or not isinstance(relogin.data, dict) or not relogin.data.get("token"):
                    raise RuntimeError(f"post_restore temp_staff 重新登录失败: HTTP {relogin.status}")
                self.world.actors["temp_staff"].token = relogin.data["token"]

        if read_500_err is not None:
            return self._read_500_violation(read_500_err, step_index=step.index, action_kind=step.kind)
        assert result is not None

        # 记录动作结果到影子状态；在 check_every > 1 且本步不执行全局快照时，按需增量刷新跨聚合关联资源，
        # 避免 refund.confirm / aftersales.* / shipment.* 引起的 order.refundBudget / aftersales / shipment
        # 影子状态陈旧，导致后续状态对抗动作在过时前提下产生假阳性。
        try:
            self._absorb_result(step, result, sync_related=not force_global_check)
        except HttpRead500Error as err:
            return self._read_500_violation(err, step_index=step.index, action_kind=step.kind)

        # 1. 单步即时守恒检查（无 500、越权/幂等不变量）
        step_violations = self.oracle.check_step(
            step=step,
            result=result,
            before_target_version=before_ver,
            after_target_version=after_ver,
            replay_before=replay_before,
            replay_after=replay_after,
        )
        unexempted = self._partition_violations(step_violations)
        if unexempted is not None:
            return unexempted

        # 2. 全局守恒快照检查（资金、库存、履约、售后）
        if force_global_check:
            try:
                snap = fetch_world_snapshot(self.client, self.world)
                self.oracle_checks += 1
                _sync_shadow_from_snapshot(self.state, snap)
                # 顺便同步代发派单列表，并在录制/回放时保持 dispatch 符号与 order 符号稳定绑定
                if any(o.get("paymentState") == "PAID" for o in snap.orders):
                    disps = self.client.query_all("dispatches", self.world.token("supplier_user"), scope="supplier")
                    recorded_dispatches = step.meta.get("produced_dispatches")
                    recorded_map = recorded_dispatches if isinstance(recorded_dispatches, dict) else {}
                    newly_bound: dict[str, str] = {}
                    for d in disps:
                        _upsert_by_id(self.state.dispatches, d)
                        if d["id"] in self.state.id_to_symbol:
                            continue
                        order_sym = self.state.id_to_symbol.get(d.get("orderId", ""))
                        preferred_disp_sym = recorded_map.get(order_sym) if order_sym else None
                        disp_sym = self.state.bind_or_alloc("dispatch", d["id"], preferred_sym=preferred_disp_sym)
                        if order_sym and "produced_dispatches" not in step.meta:
                            newly_bound[order_sym] = disp_sym
                    if newly_bound:
                        step.meta["produced_dispatches"] = newly_bound
                global_violations = self.oracle.check_global_snapshot(
                    snap,
                    self.world.take_all_listing_ids,
                    self.world.tracked_stock_ids,
                    step_index=step.index,
                    action_kind=step.kind,
                    observed_aftersales=self.state.observed_aftersales,
                )
                if any(not v.exempted for v in global_violations):
                    # 防止 LocalServer 后台 reliability-jobs（如 10s 周期的 wechat.sweep/expire）
                    # 恰好在多次 HTTP GET 采集跨聚合快照期间提交事务导致瞬态撕裂读（torn read）：
                    # 立即二次重采一致快照确认；真实缺陷的破损状态会持久存在，瞬态撕裂读则自然消失。
                    snap_confirm = fetch_world_snapshot(self.client, self.world)
                    _sync_shadow_from_snapshot(self.state, snap_confirm)
                    global_violations = self.oracle.check_global_snapshot(
                        snap_confirm,
                        self.world.take_all_listing_ids,
                        self.world.tracked_stock_ids,
                        step_index=step.index,
                        action_kind=step.kind,
                        observed_aftersales=self.state.observed_aftersales,
                    )
            except HttpRead500Error as err:
                return self._read_500_violation(err, step_index=step.index, action_kind=step.kind)
            unexempted = self._partition_violations(global_violations)
            if unexempted is not None:
                return unexempted

        return None

    def _refresh_resource(self, kind: str, resource_id: Optional[str]) -> None:
        """在非全量快照步精确刷新跨聚合受影响资源；若只读接口返回 5xx/连接错误，立即抛 HttpRead500Error。"""
        if not resource_id:
            return
        res = self.client.get_resource(kind, resource_id, self.world.token("root"))
        if res.status >= 500 or res.status == 0:
            raise HttpRead500Error(
                path=f"/api/resources/{kind}/{resource_id}",
                status=res.status,
                error_code=res.error_code,
                raw_text=res.raw_text[:300],
            )
        if not res.ok or not isinstance(res.data, dict) or not res.data.get("id"):
            return
        target_list = {
            "orders": self.state.orders,
            "payments": self.state.payments,
            "vouchers": self.state.vouchers,
            "shipments": self.state.shipments,
            "dispatches": self.state.dispatches,
            "aftersales": self.state.aftersales,
            "refunds": self.state.refunds,
            "invoices": self.state.invoices,
        }.get(kind)
        if target_list is not None:
            _upsert_by_id(target_list, res.data)

    def _absorb_result(self, step: ActionStep, res: HttpResult, sync_related: bool = False) -> None:
        """从 HTTP 响应学习新创建的资源 ID 与状态变化。"""
        data = res.data if isinstance(res.data, dict) else {}
        if res.ok and step.method == "POST" and step.path.startswith("/api/commands/") and step.idempotency_key:
            cmd_name = step.path.split("/api/commands/", 1)[1]
            # 排除临时账号准备类或自身重放类，记录高质量历史命令用于后续幂等重放/篡改测试
            if step.category == "positive" and cmd_name not in ("platform.roles", "platform.userStatus"):
                sym_payload = step.meta.get("symbolic_payload")
                sym_path = step.meta.get("symbolic_path", step.path)
                if isinstance(sym_payload, dict):
                    self.state.idempotency_history.append(
                        IdempotencyRecord(
                            actor=step.actor,
                            command=cmd_name,
                            path=step.path,
                            symbolic_path=sym_path,
                            payload=copy.deepcopy(step.payload or {}),
                            symbolic_payload=copy.deepcopy(sym_payload),
                            idempotency_key=step.idempotency_key,
                            status=res.status,
                            resource_id=data.get("id") if isinstance(data.get("id"), str) else None,
                            target_kind=step.target_kind,
                            target_id=step.target_id,
                            symbolic_target_id=step.meta.get("symbolic_target_id"),
                        )
                    )
                    if len(self.state.idempotency_history) > 40:
                        self.state.idempotency_history.pop(0)

        if not res.ok:
            return

        preferred_sym = step.meta.get("produced_symbol")
        if step.kind == "checkout_preview" and data.get("id"):
            _upsert_by_id(self.state.quotes, {**data, "_actor": step.actor})
            sym = self.state.bind_or_alloc("quote", data["id"], preferred_sym=preferred_sym)
            if "produced_symbol" not in step.meta:
                step.meta["produced_symbol"] = sym
        elif step.kind == "order_place" and data.get("id"):
            _upsert_by_id(self.state.orders, data)
            order_sym = self.state.bind_or_alloc("order", data["id"], preferred_sym=preferred_sym)
            if "produced_symbol" not in step.meta:
                step.meta["produced_symbol"] = order_sym
            preferred_lines = step.meta.get("produced_line_symbols")
            recorded_lines: list[str] = []
            for li, line in enumerate(data.get("lines") or []):
                line_sym = (
                    preferred_lines[li]
                    if isinstance(preferred_lines, list) and li < len(preferred_lines) and isinstance(preferred_lines[li], str)
                    else f"{order_sym}:line:{li}"
                )
                self.state.bind(line_sym, line["lineId"])
                recorded_lines.append(line_sym)
            if "produced_line_symbols" not in step.meta:
                step.meta["produced_line_symbols"] = recorded_lines
            # 消费掉对应的 checkoutQuote
            qid = (step.payload or {}).get("checkoutQuoteId")
            self.state.quotes = [q for q in self.state.quotes if q.get("id") != qid]
        elif step.kind in ("order_cancel", "payment_close_unpaid", "wechat_close") and data.get("id"):
            _upsert_by_id(self.state.orders, data)
        elif step.kind == "payment_create" and data.get("id"):
            _upsert_by_id(self.state.payments, data)
            sym = self.state.bind_or_alloc("payment", data["id"], preferred_sym=preferred_sym)
            if "produced_symbol" not in step.meta:
                step.meta["produced_symbol"] = sym
        elif step.kind == "payment_voucher" and data.get("id"):
            _upsert_by_id(self.state.vouchers, data)
            sym = self.state.bind_or_alloc("voucher", data["id"], preferred_sym=preferred_sym)
            if "produced_symbol" not in step.meta:
                step.meta["produced_symbol"] = sym
        elif step.kind in ("payment_test_confirm", "wechat_sim_pay") and data.get("id"):
            _upsert_by_id(self.state.payments, data)
            if data.get("state") == "SUCCEEDED" and data.get("orderId"):
                for o in self.state.orders:
                    if o.get("id") == data["orderId"]:
                        o["paymentState"] = "PAID"
                        if o.get("state") == "PENDING_PAYMENT":
                            o["state"] = "ACTIVE"
            if sync_related and data.get("orderId"):
                self._refresh_resource("orders", data.get("orderId"))
        elif step.kind == "payment_verify_bank" and data.get("id"):
            _upsert_by_id(self.state.vouchers, data)
            verified_order_id: Optional[str] = None
            if data.get("state") == "VERIFIED" and data.get("paymentId"):
                for p in self.state.payments:
                    if p.get("id") == data["paymentId"]:
                        p["state"] = "SUCCEEDED"
                        verified_order_id = p.get("orderId")
                        for o in self.state.orders:
                            if o.get("id") == verified_order_id:
                                o["paymentState"] = "PAID"
                                if o.get("state") == "PENDING_PAYMENT":
                                    o["state"] = "ACTIVE"
            if sync_related and data.get("paymentId"):
                self._refresh_resource("payments", data.get("paymentId"))
                if verified_order_id:
                    self._refresh_resource("orders", verified_order_id)
        elif step.kind in ("shipment_create", "dispatch_ship", "shipment_pickup", "shipment_receive") and data.get("id"):
            _upsert_by_id(self.state.shipments, data)
            if step.kind in ("shipment_create", "dispatch_ship"):
                sym = self.state.bind_or_alloc("shipment", data["id"], preferred_sym=preferred_sym)
                if "produced_symbol" not in step.meta:
                    step.meta["produced_symbol"] = sym
            else:
                self.state.alloc_symbol("shipment", data["id"])
            # 若为自提包裹且刚创建，立即用买家只读接口拉取合法 8 位提货码供后续核销
            if step.kind == "shipment_create" and data.get("method") == "PICKUP":
                buyer_alias = self._buyer_alias_of_user(data.get("ownerId", ""))
                if buyer_alias:
                    code_res = self.client.request(
                        "GET", f"/api/pickup-code/{data['id']}", token=self.world.token(buyer_alias)
                    )
                    if code_res.ok and isinstance(code_res.data, dict) and code_res.data.get("code"):
                        self.state.pickup_codes[data["id"]] = code_res.data["code"]
            if sync_related:
                self._refresh_resource("orders", data.get("orderId"))
                if step.kind == "dispatch_ship":
                    self._refresh_resource("dispatches", data.get("dispatchId") or step.target_id)
        elif step.kind in (
            "aftersales_open",
            "aftersales_review",
            "aftersales_withdraw",
            "aftersales_return",
            "aftersales_inspect",
            "aftersales_dispute",
        ) and data.get("id"):
            _upsert_by_id(self.state.aftersales, data)
            if step.kind == "aftersales_open":
                sym = self.state.bind_or_alloc("aftersales", data["id"], preferred_sym=preferred_sym)
                if "produced_symbol" not in step.meta:
                    step.meta["produced_symbol"] = sym
                req_payload = step.payload or {}
                raw_ship_id = req_payload.get("shipmentId")
                bound_ship_id = raw_ship_id if isinstance(raw_ship_id, str) and raw_ship_id else None
                if bound_ship_id:
                    self.state.intransit_aftersales_shipments[data["id"]] = bound_ship_id
                req_qty = req_payload.get("quantities")
                self.state.observed_aftersales[data["id"]] = {
                    "orderId": data.get("orderId") or req_payload.get("orderId"),
                    "type": data.get("type") or req_payload.get("type"),
                    "refundPool": req_payload.get("refundPool"),
                    "shipmentId": bound_ship_id,
                    "quantities": {str(k): int(v) for k, v in req_qty.items()} if isinstance(req_qty, dict) else {},
                }
            else:
                self.state.alloc_symbol("aftersales", data["id"])
            if sync_related:
                self._refresh_resource("orders", data.get("orderId"))
        elif step.kind in ("refund_request", "refund_confirm", "wechat_refund", "refund_cancel") and data.get("id"):
            _upsert_by_id(self.state.refunds, data)
            if step.kind == "refund_request":
                sym = self.state.bind_or_alloc("refund", data["id"], preferred_sym=preferred_sym)
                if "produced_symbol" not in step.meta:
                    step.meta["produced_symbol"] = sym
            else:
                self.state.alloc_symbol("refund", data["id"])
            if sync_related:
                self._refresh_resource("aftersales", data.get("afterSalesId"))
                oid = data.get("orderId")
                self._refresh_resource("orders", oid)
                if step.kind in ("refund_confirm", "wechat_refund") and oid:
                    for ship in list(self.state.shipments):
                        if ship.get("orderId") == oid and ship.get("id"):
                            self._refresh_resource("shipments", ship["id"])
        elif step.kind in ("invoice_request", "invoice_issue", "invoice_reject", "invoice_red_flush") and data.get("id"):
            _upsert_by_id(self.state.invoices, data)
            if step.kind == "invoice_request":
                sym = self.state.bind_or_alloc("invoice", data["id"], preferred_sym=preferred_sym)
                if "produced_symbol" not in step.meta:
                    step.meta["produced_symbol"] = sym
            else:
                self.state.alloc_symbol("invoice", data["id"])
        elif step.kind == "inventory_adjust" and data.get("id"):
            self.state.stock_versions[data["id"]] = int(data.get("version", 0))
        elif step.kind in ("cart_change", "cart_batch_change") and "version" in data:
            self.state.cart_versions[step.actor] = int(data["version"])
            self.state.cart_has_items[step.actor] = bool(data.get("items"))
        elif step.kind == "wholesale_reprice":
            alias = step.meta.get("listing_alias")
            if alias:
                if "version" in data:
                    self.state.listing_versions[alias] = int(data["version"])
                # 后端 WholesaleListingFlow.reprice 改价后会将商品切回 PENDING_REVIEW 重新审核
                self.state.listing_states[alias] = "PENDING_REVIEW"
        elif step.kind == "listing_suspend":
            alias = step.meta.get("listing_alias")
            if alias:
                self.state.listing_states[alias] = "SUSPENDED"
        elif step.kind == "listing_resubmit":
            alias = step.meta.get("listing_alias")
            if alias:
                self.state.listing_states[alias] = "PENDING_REVIEW"
        elif step.kind == "listing_review":
            alias = step.meta.get("listing_alias")
            if alias and isinstance(data.get("state"), str):
                self.state.listing_states[alias] = data["state"]
        elif step.kind == "prep_temp_staff_role":
            self.state.temp_staff_role_key = step.idempotency_key
            self.state.temp_staff_role_payload = copy.deepcopy(step.payload)
            self.state.temp_staff_role_sym_payload = copy.deepcopy(step.meta.get("symbolic_payload"))
        elif step.kind == "prep_temp_staff_disabled":
            self.state.temp_staff_disabled_key = step.idempotency_key
            self.state.temp_staff_disabled_payload = copy.deepcopy(step.payload)
            self.state.temp_staff_disabled_sym_payload = copy.deepcopy(step.meta.get("symbolic_payload"))

    def _buyer_alias_of_user(self, user_id: str) -> Optional[str]:
        for alias in ("buyer_a", "buyer_b"):
            if self.world.user_id(alias) == user_id:
                return alias
        return None

    def _seller_alias_of_merchant(self, merchant_id: str) -> str:
        for alias, m in self.world.merchants.items():
            if m["id"] == merchant_id:
                return alias
        return "seller_self"

    def _make_step(
        self,
        index: int,
        kind: str,
        category: str,
        actor: str,
        method: str,
        symbolic_path: str,
        symbolic_payload: Optional[dict[str, Any]] = None,
        idempotency_key: Optional[str] = None,
        target_kind: Optional[str] = None,
        symbolic_target_id: Optional[str] = None,
        meta: Optional[dict[str, Any]] = None,
    ) -> ActionStep:
        path, ok_p = resolve_symbols(symbolic_path, self.state.symbols)
        if not ok_p:
            path = symbolic_path
        payload = None
        if symbolic_payload is not None:
            resolved_payload, ok_b = resolve_symbols(symbolic_payload, self.state.symbols)
            payload = resolved_payload if ok_b else symbolic_payload
        target_id = None
        if symbolic_target_id is not None:
            resolved_tid, ok_t = resolve_symbols(symbolic_target_id, self.state.symbols)
            target_id = resolved_tid if ok_t else symbolic_target_id
        full_meta = dict(meta or {})
        full_meta["symbolic_path"] = symbolic_path
        if symbolic_payload is not None:
            full_meta["symbolic_payload"] = copy.deepcopy(symbolic_payload)
        if symbolic_target_id is not None:
            full_meta["symbolic_target_id"] = symbolic_target_id
        return ActionStep(
            index=index,
            kind=kind,
            category=category,
            actor=actor,
            method=method,
            path=path,
            payload=payload,
            idempotency_key=idempotency_key,
            target_kind=target_kind,
            target_id=target_id,
            meta=full_meta,
        )

    def _generate_next_step(self, index: int) -> ActionStep:
        """在正向/边界交易动作与对抗性动作之间按目标配比（对抗 >= 25%）动态生成下一步。"""
        # 前几步先确保有基础订单/命令历史，后续按对抗比例混合
        total_so_far = self.positive_count + self.adversarial_count
        current_adv_ratio = (self.adversarial_count / total_so_far) if total_so_far > 0 else 0.0
        want_adv = (
            index >= 3
            and (
                (current_adv_ratio < self.adversarial_ratio and self.rng.random() < 0.65)
                or self.rng.random() < self.adversarial_ratio
            )
        )
        if want_adv:
            adv_step = self._pick_adversarial_step(index)
            if adv_step is not None:
                return adv_step
        return self._pick_positive_step(index)

    # ------------------------------------------------------------------
    # 对抗性动作生成（目标覆盖 W7 要求的全部 8+ 种对抗模式）
    # ------------------------------------------------------------------
    def _pick_adversarial_step(self, index: int) -> Optional[ActionStep]:
        builders = []
        st = self.state

        # 优先触发稀缺高价值对抗场景（条件就绪时高权重）
        if st.temp_staff_role_key and st.revoked_replay_count < 2:
            builders.extend([self._adv_revoked_replay] * 3)
        if st.temp_staff_disabled_key and st.disabled_replay_count < 2:
            builders.extend([self._adv_disabled_replay] * 3)

        self_requested_refunds = [
            r
            for r in st.refunds
            if r.get("state") == "REQUESTED" and r.get("requestedBy") == self.world.user_id("finance1")
        ]
        if self_requested_refunds:
            builders.extend([self._adv_self_approve_refund] * 4)

        intransit_as_orders = self._find_intransit_refund_only_shipments()
        if intransit_as_orders:
            builders.extend([self._adv_receive_during_intransit_aftersales] * 12)

        refunded_intransit_ships = self._find_refunded_intransit_shipments()
        if refunded_intransit_ships:
            builders.extend([self._adv_receive_after_intransit_refund] * 14)

        fully_refunded_orders = self._find_fully_refunded_orders()
        if fully_refunded_orders:
            builders.extend([self._adv_duplicate_aftersales_after_full_refund] * 12)

        open_pickup_ships = self._find_ready_unblocked_pickup_shipments()
        if open_pickup_ships and st.wrong_pickup_attempts < 3:
            builders.extend([self._adv_wrong_pickup_code] * 12)

        unpaid_orders = [o for o in st.orders if o.get("paymentState") == "UNPAID" and o.get("state") in ("PENDING_PAYMENT", "CLOSING")]
        if unpaid_orders:
            builders.extend([self._adv_ship_unpaid_order] * 2)

        if st.idempotency_history:
            builders.extend([self._adv_idempotency_exact_replay] * 2)
            builders.extend([self._adv_idempotency_tampered_replay] * 2)

        if st.orders:
            builders.append(self._adv_cross_buyer_read)
            builders.append(self._adv_cross_buyer_write)
            builders.append(self._adv_cross_merchant_write)

        # 始终兜底跨商家库存改写/读越权
        builders.append(self._adv_cross_merchant_stock_adjust)
        builders.append(self._adv_cross_merchant_read)

        self.rng.shuffle(builders)
        for fn in builders:
            step = fn(index)
            if step is not None:
                return step
        return None

    def _adv_idempotency_exact_replay(self, index: int) -> Optional[ActionStep]:
        rec = self.rng.choice(self.state.idempotency_history)
        return self._make_step(
            index=index,
            kind="adv_idempotency_exact_replay",
            category="adversarial",
            actor=rec.actor,
            method="POST",
            symbolic_path=rec.symbolic_path,
            symbolic_payload=rec.symbolic_payload,
            idempotency_key=rec.idempotency_key,
            target_kind=rec.target_kind,
            symbolic_target_id=rec.symbolic_target_id,
            meta={
                "original_status": rec.status,
                "original_resource_id": rec.resource_id,
                "replayed_command": rec.command,
            },
        )

    def _adv_idempotency_tampered_replay(self, index: int) -> Optional[ActionStep]:
        # 优先挑选含非 ID/非符号字段的历史命令，避免篡改 ID 后在 guard.accept 提前 404 而未触达 409/IDEMPOTENCY_CONFLICT
        def has_non_id_field(rec: IdempotencyRecord) -> bool:
            for k, v in rec.symbolic_payload.items():
                if k in ("reason", "quantity", "delta", "payerNote", "channel", "trackingNo"):
                    return True
                if isinstance(v, str) and not v.startswith("{{"):
                    return True
                if isinstance(v, int) and not isinstance(v, bool):
                    return True
            return False

        preferred = [r for r in self.state.idempotency_history if has_non_id_field(r)]
        rec = self.rng.choice(preferred if preferred else self.state.idempotency_history)
        tampered = copy.deepcopy(rec.symbolic_payload)
        # 篡改载荷字段以触发幂等指纹冲突
        if "reason" in tampered and isinstance(tampered["reason"], str):
            tampered["reason"] = tampered["reason"] + "-TAMPERED"
        elif "quantity" in tampered and isinstance(tampered["quantity"], int):
            tampered["quantity"] = tampered["quantity"] + 1
        elif "delta" in tampered and isinstance(tampered["delta"], int):
            tampered["delta"] = tampered["delta"] + 1
        elif "payerNote" in tampered and isinstance(tampered["payerNote"], str):
            tampered["payerNote"] = tampered["payerNote"] + "-TAMPERED"
        elif "channel" in tampered and isinstance(tampered["channel"], str):
            tampered["channel"] = "BANK" if tampered["channel"] != "BANK" else "WECHAT"
        elif "trackingNo" in tampered and isinstance(tampered["trackingNo"], str):
            tampered["trackingNo"] = tampered["trackingNo"] + "X"
        else:
            # 找任意非符号字符串或整数字段篡改
            changed = False
            for k, v in list(tampered.items()):
                if isinstance(v, str) and not v.startswith("{{"):
                    tampered[k] = v + "_tampered"
                    changed = True
                    break
                if isinstance(v, int) and not isinstance(v, bool):
                    tampered[k] = v + 1
                    changed = True
                    break
            if not changed:
                # 对纯 ID 字段命令篡改 ID 值，制造确定载荷冲突
                for k, v in list(tampered.items()):
                    if isinstance(v, str):
                        tampered[k] = "tampered-id-conflict"
                        changed = True
                        break
            if not changed:
                return None

        return self._make_step(
            index=index,
            kind="adv_idempotency_tampered_replay",
            category="adversarial",
            actor=rec.actor,
            method="POST",
            symbolic_path=rec.symbolic_path,
            symbolic_payload=tampered,
            idempotency_key=rec.idempotency_key,
            target_kind=rec.target_kind,
            symbolic_target_id=rec.symbolic_target_id,
            meta={"tampered_command": rec.command},
        )

    def _adv_revoked_replay(self, index: int) -> Optional[ActionStep]:
        if not self.state.temp_staff_role_key or not self.state.temp_staff_role_sym_payload:
            return None
        self.state.revoked_replay_count += 1
        return self._make_step(
            index=index,
            kind="adv_revoked_replay",
            category="adversarial",
            actor="temp_staff",
            method="POST",
            symbolic_path="/api/commands/merchant.sellerType",
            symbolic_payload=self.state.temp_staff_role_sym_payload,
            idempotency_key=self.state.temp_staff_role_key,
            target_kind="merchants",
            symbolic_target_id="{{merchant:seller_other}}",
            meta={"pre_setup": "revoke_temp_staff_role"},
        )

    def _adv_disabled_replay(self, index: int) -> Optional[ActionStep]:
        if not self.state.temp_staff_disabled_key or not self.state.temp_staff_disabled_sym_payload:
            return None
        self.state.disabled_replay_count += 1
        return self._make_step(
            index=index,
            kind="adv_disabled_replay",
            category="adversarial",
            actor="temp_staff",
            method="POST",
            symbolic_path="/api/commands/invoice.profileSave",
            symbolic_payload=self.state.temp_staff_disabled_sym_payload,
            idempotency_key=self.state.temp_staff_disabled_key,
            meta={"pre_setup": "disable_temp_staff"},
        )

    def _adv_cross_buyer_read(self, index: int) -> Optional[ActionStep]:
        order = self.rng.choice(self.state.orders)
        owner_alias = self._buyer_alias_of_user(order.get("ownerId", ""))
        if not owner_alias:
            return None
        other_buyer = "buyer_b" if owner_alias == "buyer_a" else "buyer_a"
        sym_oid = self.state.sym_of(order["id"])
        return self._make_step(
            index=index,
            kind="adv_cross_buyer_read",
            category="adversarial",
            actor=other_buyer,
            method="GET",
            symbolic_path=f"/api/resources/orders/{sym_oid}",
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _adv_cross_buyer_write(self, index: int) -> Optional[ActionStep]:
        order = self.rng.choice(self.state.orders)
        owner_alias = self._buyer_alias_of_user(order.get("ownerId", ""))
        if not owner_alias:
            return None
        other_buyer = "buyer_b" if owner_alias == "buyer_a" else "buyer_a"
        sym_oid = self.state.sym_of(order["id"])
        choice = self.rng.choice(["cancel", "pay"])
        if choice == "cancel":
            return self._make_step(
                index=index,
                kind="adv_cross_buyer_write",
                category="adversarial",
                actor=other_buyer,
                method="POST",
                symbolic_path="/api/commands/order.cancel",
                symbolic_payload={"orderId": sym_oid},
                idempotency_key=self._next_key("adv-xb-cancel"),
                target_kind="orders",
                symbolic_target_id=sym_oid,
            )
        return self._make_step(
            index=index,
            kind="adv_cross_buyer_write",
            category="adversarial",
            actor=other_buyer,
            method="POST",
            symbolic_path="/api/commands/payment.create",
            symbolic_payload={"orderId": sym_oid, "channel": "TEST"},
            idempotency_key=self._next_key("adv-xb-pay"),
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _adv_cross_merchant_read(self, index: int) -> Optional[ActionStep]:
        return self._make_step(
            index=index,
            kind="adv_cross_merchant_read",
            category="adversarial",
            actor="seller_other",
            method="GET",
            symbolic_path="/api/resources/inventory/{{stock:offer_ws1}}",
            target_kind="inventory",
            symbolic_target_id="{{stock:offer_ws1}}",
        )

    def _adv_cross_merchant_stock_adjust(self, index: int) -> Optional[ActionStep]:
        stock_id = self.world.listings["offer_ws1"].stock_id
        ver = self.state.stock_versions.get(stock_id, 0)
        return self._make_step(
            index=index,
            kind="adv_cross_merchant_write",
            category="adversarial",
            actor="seller_other",
            method="POST",
            symbolic_path="/api/commands/inventory.adjust",
            symbolic_payload={
                "stockId": "{{stock:offer_ws1}}",
                "expectedVersion": ver,
                "delta": -1,
                "reason": "跨商家越权调库存",
            },
            idempotency_key=self._next_key("adv-xm-stock"),
            target_kind="inventory",
            symbolic_target_id="{{stock:offer_ws1}}",
        )

    def _adv_cross_merchant_write(self, index: int) -> Optional[ActionStep]:
        self_orders = [o for o in self.state.orders if o.get("merchantId") == self.world.merchants["seller_self"]["id"]]
        if not self_orders:
            return None
        order = self.rng.choice(self_orders)
        sym_oid = self.state.sym_of(order["id"])
        line0 = order["lines"][0]
        sym_lid = self.state.sym_of(line0["lineId"])
        return self._make_step(
            index=index,
            kind="adv_cross_merchant_write",
            category="adversarial",
            actor="seller_other",
            method="POST",
            symbolic_path="/api/commands/shipment.create",
            symbolic_payload={
                "orderId": sym_oid,
                "quantities": {sym_lid: 1},
                "carrier": "越权物流",
                "trackingNo": f"XM{index:06d}",
                "pickupLocation": "",
                "pickupExpiresAt": None,
            },
            idempotency_key=self._next_key("adv-xm-ship"),
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _adv_self_approve_refund(self, index: int) -> Optional[ActionStep]:
        candidates = [
            r
            for r in self.state.refunds
            if r.get("state") == "REQUESTED" and r.get("requestedBy") == self.world.user_id("finance1")
        ]
        if not candidates:
            return None
        ref = self.rng.choice(candidates)
        sym_rid = self.state.sym_of(ref["id"])
        # 根据渠道决定调用微信退款或人工确认，均由申请人 finance1 自审（必须 403 MAKER_CHECKER_REQUIRED）
        pay = next((p for p in self.state.payments if p["id"] == ref.get("paymentId")), None)
        if pay and pay.get("channel") == "WECHAT":
            return self._make_step(
                index=index,
                kind="adv_self_approve_refund",
                category="adversarial",
                actor="finance1",
                method="POST",
                symbolic_path="/api/wechat/refund",
                symbolic_payload={"refundId": sym_rid},
                target_kind="refunds",
                symbolic_target_id=sym_rid,
            )
        return self._make_step(
            index=index,
            kind="adv_self_approve_refund",
            category="adversarial",
            actor="finance1",
            method="POST",
            symbolic_path="/api/commands/refund.confirm",
            symbolic_payload={
                "refundId": sym_rid,
                "externalReference": f"SELF-REF-{index}",
                "amountCents": int(ref["amountCents"]),
            },
            idempotency_key=self._next_key("adv-self-ref"),
            target_kind="refunds",
            symbolic_target_id=sym_rid,
        )

    def _adv_ship_unpaid_order(self, index: int) -> Optional[ActionStep]:
        unpaid = [
            o
            for o in self.state.orders
            if o.get("paymentState") == "UNPAID" and o.get("state") in ("PENDING_PAYMENT", "CLOSING")
        ]
        if not unpaid:
            return None
        order = self.rng.choice(unpaid)
        seller_alias = self._seller_alias_of_merchant(order["merchantId"])
        sym_oid = self.state.sym_of(order["id"])
        line0 = order["lines"][0]
        sym_lid = self.state.sym_of(line0["lineId"])
        return self._make_step(
            index=index,
            kind="adv_ship_unpaid_order",
            category="adversarial",
            actor=seller_alias,
            method="POST",
            symbolic_path="/api/commands/shipment.create",
            symbolic_payload={
                "orderId": sym_oid,
                "quantities": {sym_lid: 1},
                "carrier": "非法强发",
                "trackingNo": f"UNPAID{index:06d}",
                "pickupLocation": "",
                "pickupExpiresAt": None,
            },
            idempotency_key=self._next_key("adv-unpaid-ship"),
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _find_intransit_refund_only_shipments(self) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        """查找存在未结案 REFUND_ONLY 售后且仍有未全签收非自提包裹的 (order, shipment) 组合。

        注意：后端实时 aftersales.open 通过 RefundBudget.reserve() 写入 heldQty/heldCents，
        绝不写入历史遗留字段 frozenByShipment；真实阻断签收的守卫为 TradeOrder.receiveChecked 的 held()==0。
        """
        open_ro_by_order: dict[str, list[dict[str, Any]]] = {}
        for case in self.state.aftersales:
            if case.get("state") not in ("CLOSED", "REFUNDED") and case.get("type") == "REFUND_ONLY":
                open_ro_by_order.setdefault(case["orderId"], []).append(case)

        bound_pairs: list[tuple[dict[str, Any], dict[str, Any]]] = []
        fallback_pairs: list[tuple[dict[str, Any], dict[str, Any]]] = []
        for order in self.state.orders:
            oid = order["id"]
            open_cases = open_ro_by_order.get(oid)
            if not open_cases:
                continue
            rb = order.get("refundBudget") or {}
            held_qty_total = sum(int(v) for v in (rb.get("heldQty") or {}).values())
            if held_qty_total <= 0:
                continue
            bound_ship_ids = {
                self.state.intransit_aftersales_shipments[c["id"]]
                for c in open_cases
                if c["id"] in self.state.intransit_aftersales_shipments
            }
            for ship in self.state.shipments:
                if ship.get("orderId") != oid:
                    continue
                if ship.get("method") == "PICKUP" or ship.get("state") in ("RECEIVED", "REFUNDED", "CANCELLED"):
                    continue
                s_qty = ship.get("quantities") or {}
                s_rec = ship.get("received") or {}
                s_itr = ship.get("inTransitRefunded") or {}
                has_unreceived = any(
                    int(q) > int(s_rec.get(lid, 0)) + int(s_itr.get(lid, 0))
                    for lid, q in s_qty.items()
                )
                if not has_unreceived:
                    continue
                if ship["id"] in bound_ship_ids:
                    bound_pairs.append((order, ship))
                else:
                    fallback_pairs.append((order, ship))
        return bound_pairs if bound_pairs else fallback_pairs

    def _adv_receive_during_intransit_aftersales(self, index: int) -> Optional[ActionStep]:
        pairs = self._find_intransit_refund_only_shipments()
        if not pairs:
            return None
        order, ship = self.rng.choice(pairs)
        buyer_alias = self._buyer_alias_of_user(order.get("ownerId", ""))
        if not buyer_alias:
            return None
        sym_sid = self.state.sym_of(ship["id"])
        # 试图在在途仅退款冻结期间强行全量确认收货（企图达成钱货双得）
        full_cum = {self.state.sym_of(lid): int(qty) for lid, qty in (ship.get("quantities") or {}).items()}
        return self._make_step(
            index=index,
            kind="adv_receive_during_intransit_aftersales",
            category="adversarial",
            actor=buyer_alias,
            method="POST",
            symbolic_path="/api/commands/shipment.receive",
            symbolic_payload={"shipmentId": sym_sid, "cumulative": full_cum},
            idempotency_key=self._next_key("adv-recv-intransit"),
            target_kind="shipments",
            symbolic_target_id=sym_sid,
        )

    def _find_fully_refunded_orders(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for order in self.state.orders:
            if order.get("paymentState") != "PAID":
                continue
            rb = order.get("refundBudget") or {}
            paid_qty = rb.get("paidQty") or {}
            lines = order.get("lines") or []
            if lines and all(int(paid_qty.get(ln["lineId"], 0)) >= int(ln["quantity"]) for ln in lines):
                out.append(order)
        return out

    def _adv_duplicate_aftersales_after_full_refund(self, index: int) -> Optional[ActionStep]:
        full_ref = self._find_fully_refunded_orders()
        if not full_ref:
            return None
        order = self.rng.choice(full_ref)
        buyer_alias = self._buyer_alias_of_user(order.get("ownerId", ""))
        if not buyer_alias:
            return None
        sym_oid = self.state.sym_of(order["id"])
        line0 = order["lines"][0]
        sym_lid = self.state.sym_of(line0["lineId"])
        return self._make_step(
            index=index,
            kind="adv_duplicate_aftersales_after_full_refund",
            category="adversarial",
            actor=buyer_alias,
            method="POST",
            symbolic_path="/api/commands/aftersales.open",
            symbolic_payload={
                "orderId": sym_oid,
                "type": "REFUND_ONLY",
                "quantities": {sym_lid: 1},
                "includeFreight": False,
                "reason": "已全额退款后恶意重复开售后",
                "evidenceIds": [f"{{{{ev:as_{buyer_alias}}}}}"],
            },
            idempotency_key=self._next_key("adv-dup-as"),
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _find_refunded_intransit_shipments(self) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        """查找已存在 REFUNDED 态在途 REFUND_ONLY 售后且无未结案售后冻结的快递包裹（确保直击 inTransitRefunded 防线）。"""
        order_map = {o["id"]: o for o in self.state.orders}
        open_as_order_ids = {
            c.get("orderId") for c in self.state.aftersales if c.get("state") not in ("CLOSED", "REFUNDED")
        }
        pairs: list[tuple[dict[str, Any], dict[str, Any]]] = []
        seen_ships: set[str] = set()
        for case in self.state.aftersales:
            if case.get("state") != "REFUNDED" or case.get("type") != "REFUND_ONLY":
                continue
            sid = self.state.intransit_aftersales_shipments.get(case["id"])
            if not sid or sid in seen_ships:
                continue
            ship = next((s for s in self.state.shipments if s.get("id") == sid), None)
            if not ship or ship.get("method") == "PICKUP":
                continue
            order = order_map.get(ship.get("orderId", ""))
            if not order:
                continue
            # 排除 CLOSED/CANCELLED（会先被 ORDER_NOT_ACTIVE 拦截）及存在 heldQty > 0 / 未结案售后的订单（会先被 AFTERSALES_BLOCKS_RECEIPT 遮挡）
            if order.get("state") not in ("ACTIVE", "COMPLETED"):
                continue
            held_total = sum(int(v) for v in (((order.get("refundBudget") or {}).get("heldQty")) or {}).values())
            if held_total > 0 or order["id"] in open_as_order_ids:
                continue
            s_qty = ship.get("quantities") or {}
            s_rec = ship.get("received") or {}
            if not any(int(q) > int(s_rec.get(lid, 0)) for lid, q in s_qty.items()):
                continue
            seen_ships.add(sid)
            pairs.append((order, ship))
        # 优先选择仍处于 ACTIVE 态的订单（部分退款或未结清），其次 COMPLETED 态
        pairs.sort(key=lambda item: 0 if item[0].get("state") == "ACTIVE" else 1)
        return pairs

    def _adv_receive_after_intransit_refund(self, index: int) -> Optional[ActionStep]:
        pairs = self._find_refunded_intransit_shipments()
        if not pairs:
            return None
        order, ship = self.rng.choice(pairs)
        buyer_alias = self._buyer_alias_of_user(order.get("ownerId", ""))
        if not buyer_alias:
            return None
        sym_sid = self.state.sym_of(ship["id"])
        full_cum = {self.state.sym_of(lid): int(qty) for lid, qty in (ship.get("quantities") or {}).items()}
        return self._make_step(
            index=index,
            kind="adv_receive_after_intransit_refund",
            category="adversarial",
            actor=buyer_alias,
            method="POST",
            symbolic_path="/api/commands/shipment.receive",
            symbolic_payload={"shipmentId": sym_sid, "cumulative": full_cum},
            idempotency_key=self._next_key("adv-recv-postref"),
            target_kind="shipments",
            symbolic_target_id=sym_sid,
        )

    def _find_ready_unblocked_pickup_shipments(self, require_code: bool = False) -> list[dict[str, Any]]:
        """筛选处于 READY 且所属订单未被未结案售后冻结的自提包裹，确保提货码校验被真实触发。"""
        order_map = {o["id"]: o for o in self.state.orders}
        out: list[dict[str, Any]] = []
        for s in self.state.shipments:
            if s.get("method") != "PICKUP" or s.get("state") != "READY":
                continue
            if require_code and s["id"] not in self.state.pickup_codes:
                continue
            o = order_map.get(s.get("orderId", ""))
            if o is not None:
                held = sum(int(v) for v in (((o.get("refundBudget") or {}).get("heldQty")) or {}).values())
                if held > 0:
                    continue
            out.append(s)
        return out

    def _adv_wrong_pickup_code(self, index: int) -> Optional[ActionStep]:
        ships = self._find_ready_unblocked_pickup_shipments(require_code=False)
        if not ships:
            return None
        ship = self.rng.choice(ships)
        self.state.wrong_pickup_attempts += 1
        seller_alias = self._seller_alias_of_merchant(ship["merchantId"])
        sym_sid = self.state.sym_of(ship["id"])
        return self._make_step(
            index=index,
            kind="adv_wrong_pickup_code",
            category="adversarial",
            actor=seller_alias,
            method="POST",
            symbolic_path="/api/commands/shipment.pickup",
            symbolic_payload={"shipmentId": sym_sid, "code": "00000000"},
            idempotency_key=self._next_key("adv-bad-pickup"),
            target_kind="shipments",
            symbolic_target_id=sym_sid,
        )

    # ------------------------------------------------------------------
    # 正向与边界交易动作生成（覆盖全链路 17+ 动作族）
    # ------------------------------------------------------------------
    def _pick_positive_step(self, index: int) -> ActionStep:
        st = self.state
        weighted: list[tuple[int, Any]] = []

        # 准备 temp_staff 历史命令（用于后续撤权与禁用重放对抗）
        if not st.temp_staff_role_key and index >= 1:
            weighted.append((8, self._prep_temp_staff_role))
        if not st.temp_staff_disabled_key and index >= 2:
            weighted.append((6, self._prep_temp_staff_disabled))

        # 1. 进货车与结算预览（已有足够订单后适当降低重复下单占比，推动深链路闭环）
        many_orders = len(st.orders) >= 3
        weighted.append((4 if many_orders else 8, self._act_cart_change))
        weighted.append((6 if many_orders else 16, self._act_checkout_preview))

        # 2. 下单与取消
        if st.quotes:
            weighted.append((12 if many_orders else 24, self._act_order_place))
        unpaid_orders = [o for o in st.orders if o.get("state") in ("PENDING_PAYMENT", "CLOSING")]
        if unpaid_orders:
            weighted.append((6, self._act_order_cancel))

        # 3. 支付链路（微信沙箱 / 对公水单 / 测试通道 / 关单）
        orders_needing_payment = self._find_orders_needing_payment()
        if orders_needing_payment:
            weighted.append((22, self._act_payment_create))
        pending_wx = self._find_pending_wechat_payments()
        if pending_wx:
            weighted.append((22, self._act_wechat_flow))
        pending_bank_no_voucher = self._find_bank_payments_needing_voucher()
        if pending_bank_no_voucher:
            weighted.append((16, self._act_bank_voucher))
        submitted_vouchers = [v for v in st.vouchers if v.get("state") == "SUBMITTED"]
        if submitted_vouchers:
            weighted.append((18, self._act_bank_verify))
        closing_bank = self._find_closing_bank_orders()
        if closing_bank:
            weighted.append((14, self._act_close_unpaid))
        pending_test = [p for p in st.payments if p.get("channel") == "TEST" and p.get("state") == "PENDING"]
        if pending_test:
            weighted.append((20, self._act_test_confirm))

        # 4. 履约（商家发货 / 代发派单发货 / 自提核销 / 买家确认收货）
        shippable_orders = self._find_shippable_warehouse_orders()
        if shippable_orders:
            weighted.append((22, self._act_shipment_create))
        open_dispatches = [d for d in st.dispatches if d.get("state") not in ("SHIPPED", "CANCELLED")]
        if open_dispatches:
            weighted.append((18, self._act_dispatch_ship))
        pickup_ready = self._find_ready_unblocked_pickup_shipments(require_code=True)
        if pickup_ready:
            weighted.append((18, self._act_shipment_pickup))
        receivable_ships = self._find_receivable_shipments()
        if receivable_ships:
            weighted.append((26, self._act_shipment_receive))

        # 5. 售后与退款链路（高权重推进审核/退货/验货/退款完结与红冲）
        paid_orders = [o for o in st.orders if o.get("paymentState") == "PAID"]
        if paid_orders:
            weighted.append((22, self._act_aftersales_open))
        applied_or_disputed_as = [a for a in st.aftersales if a.get("state") in ("APPLIED", "DISPUTED")]
        if applied_or_disputed_as:
            weighted.append((26, self._act_aftersales_review))
        withdrawable_as = [
            a for a in st.aftersales if a.get("state") in ("APPLIED", "REJECTED", "RETURN_REQUIRED")
        ]
        if withdrawable_as:
            weighted.append((4, self._act_aftersales_withdraw))
        rejected_as = [a for a in st.aftersales if a.get("state") == "REJECTED"]
        if rejected_as:
            weighted.append((8, self._act_aftersales_dispute))
        return_req_as = [a for a in st.aftersales if a.get("state") == "RETURN_REQUIRED"]
        if return_req_as:
            weighted.append((30, self._act_aftersales_return))
        return_in_transit_as = [a for a in st.aftersales if a.get("state") == "RETURN_IN_TRANSIT"]
        if return_in_transit_as:
            weighted.append((32, self._act_aftersales_inspect))
        approved_as = [a for a in st.aftersales if a.get("state") == "APPROVED"]
        if approved_as:
            weighted.append((24, self._act_refund_request))
        requested_refunds = [r for r in st.refunds if r.get("state") == "REQUESTED"]
        if requested_refunds:
            weighted.append((26, self._act_refund_settle))

        # 6. 发票申请 / 开具 / 红冲
        invoiceable_orders = self._find_invoiceable_orders()
        if invoiceable_orders:
            weighted.append((16, self._act_invoice_request))
        requested_invoices = [inv for inv in st.invoices if inv.get("state") == "REQUESTED"]
        if requested_invoices:
            weighted.append((22, self._act_invoice_issue_or_reject))
        red_flush_invoices = [
            inv for inv in st.invoices if inv.get("state") in ("RED_FLUSH_REQUIRED", "RED_FLUSH_PENDING_VERIFICATION")
        ]
        if red_flush_invoices:
            weighted.append((28, self._act_invoice_red_flush))

        # 7. 库存调整 / 商品改价 / 上下架边界
        weighted.append((4 if many_orders else 6, self._act_inventory_adjust))
        weighted.append((3 if many_orders else 5, self._act_reprice_or_lifecycle))

        # 按权重确定性抽取并执行第一个能成功构造的步骤
        for _ in range(12):
            fn = self._weighted_choice(weighted)
            step = fn(index)
            if step is not None:
                return step

        # 兜底：结算预览
        return self._act_checkout_preview(index)

    def _weighted_choice(self, weighted: list[tuple[int, Any]]) -> Any:
        total = sum(w for w, _ in weighted)
        r = self.rng.randrange(total)
        acc = 0
        for w, fn in weighted:
            acc += w
            if r < acc:
                return fn
        return weighted[-1][1]

    def _prep_temp_staff_role(self, index: int) -> ActionStep:
        return self._make_step(
            index=index,
            kind="prep_temp_staff_role",
            category="positive",
            actor="temp_staff",
            method="POST",
            symbolic_path="/api/commands/merchant.sellerType",
            symbolic_payload={
                "merchantId": "{{merchant:seller_other}}",
                "sellerType": "MERCHANT",
                "reason": "将合作工厂切换为普通商家以留存有效幂等键",
            },
            idempotency_key=self._next_key("temp-role"),
            target_kind="merchants",
            symbolic_target_id="{{merchant:seller_other}}",
        )

    def _prep_temp_staff_disabled(self, index: int) -> ActionStep:
        return self._make_step(
            index=index,
            kind="prep_temp_staff_disabled",
            category="positive",
            actor="temp_staff",
            method="POST",
            symbolic_path="/api/commands/invoice.profileSave",
            symbolic_payload={
                "invoiceType": "NORMAL",
                "buyerKind": "PERSONAL",
                "title": "临时账号个人抬头",
                "taxId": "",
                "email": "temp@fuzzer.local",
            },
            idempotency_key=self._next_key("temp-dis"),
        )

    def _act_cart_change(self, index: int) -> ActionStep:
        buyer = self.rng.choice(["buyer_a", "buyer_b"])
        if self.rng.random() < 0.45:
            return self._make_step(
                index=index,
                kind="cart_batch_change",
                category="positive",
                actor=buyer,
                method="POST",
                symbolic_path="/api/commands/cart.batchChange",
                symbolic_payload={
                    "items": [
                        {"listingId": "{{listing:offer_ws1}}", "delta": 10, "selected": True},
                        {"listingId": "{{listing:offer_ws2}}", "delta": 5, "selected": True},
                    ]
                },
                idempotency_key=self._next_key("cart-batch"),
            )
        alias = self.rng.choice(["offer_ws1", "offer_ws2", "offer_drop"])
        lf = self.world.listings[alias]
        qty = self.rng.choice([lf.min_order_qty, lf.min_order_qty + lf.purchase_step, 0])
        return self._make_step(
            index=index,
            kind="cart_change",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/cart.change",
            symbolic_payload={
                "listingId": f"{{{{listing:{alias}}}}}",
                "quantity": qty,
                "expectedVersion": self.state.cart_versions.get(buyer, -1),
            },
            idempotency_key=self._next_key("cart-chg"),
        )

    def _act_checkout_preview(self, index: int) -> ActionStep:
        buyer = self.rng.choice(["buyer_a", "buyer_b"])
        # 选择一个当前已上架的商品
        published = [a for a in self.world.listings.keys() if self.state.listing_states.get(a) == "PUBLISHED"]
        alias = self.rng.choice(published or list(self.world.listings.keys()))
        lf = self.world.listings[alias]

        # 10% 概率测试非法步进边界（例如批发 12 件，期望 422）
        if lf.scene == "WHOLESALE" and lf.purchase_step > 1 and self.rng.random() < 0.12:
            qty = lf.min_order_qty + 1
        elif lf.sale_mode == "TAKE_ALL":
            qty = 1
        elif lf.sale_mode == "PIECE":
            qty = self.rng.choice([1, 2])
        else:
            qty = lf.min_order_qty + lf.purchase_step * self.rng.choice([0, 1, 2])

        use_pickup = "PICKUP" in lf.delivery_methods and self.rng.random() < 0.35
        if use_pickup:
            pp_alias = self.rng.choice(["pp1", "pp2"])
            delivery = {"method": "PICKUP", "receiver": f"自提人-{buyer}", "phone": "13800001111", "address": ""}
            payload: dict[str, Any] = {
                "selections": [{"listingId": f"{{{{listing:{alias}}}}}", "quantity": qty, "quotationId": ""}],
                "delivery": delivery,
                "pickupPointId": f"{{{{pp:{pp_alias}}}}}",
            }
        else:
            delivery = {
                "method": "SHIP",
                "receiver": f"收货人-{buyer}",
                "phone": "13800002222",
                "address": "浙江省杭州市上城区测试路88号",
            }
            from_cart = bool(self.state.cart_has_items.get(buyer) and alias in ("offer_ws1", "offer_ws2") and self.rng.random() < 0.3)
            payload = {
                "selections": [{"listingId": f"{{{{listing:{alias}}}}}", "quantity": qty, "quotationId": ""}],
                "delivery": delivery,
                "fromCart": from_cart,
            }

        return self._make_step(
            index=index,
            kind="checkout_preview",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/checkout.preview",
            symbolic_payload=payload,
            idempotency_key=self._next_key("preview"),
        )

    def _act_order_place(self, index: int) -> Optional[ActionStep]:
        if not self.state.quotes:
            return None
        q = self.rng.choice(self.state.quotes)
        buyer = q.get("_actor", "buyer_a")
        sym_qid = self.state.sym_of(q["id"])
        return self._make_step(
            index=index,
            kind="order_place",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/order.place",
            symbolic_payload={"checkoutQuoteId": sym_qid},
            idempotency_key=self._next_key("place"),
        )

    def _act_order_cancel(self, index: int) -> Optional[ActionStep]:
        cands = [o for o in self.state.orders if o.get("state") == "PENDING_PAYMENT"]
        if not cands:
            return None
        order = self.rng.choice(cands)
        buyer = self._buyer_alias_of_user(order.get("ownerId", "")) or "buyer_a"
        sym_oid = self.state.sym_of(order["id"])
        return self._make_step(
            index=index,
            kind="order_cancel",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/order.cancel",
            symbolic_payload={"orderId": sym_oid},
            idempotency_key=self._next_key("cancel"),
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _find_orders_needing_payment(self) -> list[dict[str, Any]]:
        has_active_pay = {p["orderId"] for p in self.state.payments if p.get("state") in ("PENDING", "SUCCEEDED")}
        return [
            o
            for o in self.state.orders
            if o.get("state") == "PENDING_PAYMENT" and o["id"] not in has_active_pay
        ]

    def _act_payment_create(self, index: int) -> Optional[ActionStep]:
        cands = self._find_orders_needing_payment()
        if not cands:
            return None
        order = self.rng.choice(cands)
        buyer = self._buyer_alias_of_user(order.get("ownerId", "")) or "buyer_a"
        channel = self.rng.choice(["WECHAT", "BANK", "TEST"])
        sym_oid = self.state.sym_of(order["id"])
        return self._make_step(
            index=index,
            kind="payment_create",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/payment.create",
            symbolic_payload={"orderId": sym_oid, "channel": channel},
            idempotency_key=self._next_key("pay-create"),
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _find_pending_wechat_payments(self) -> list[dict[str, Any]]:
        order_map = {o["id"]: o for o in self.state.orders}
        out = []
        for p in self.state.payments:
            if p.get("channel") == "WECHAT" and p.get("state") == "PENDING":
                o = order_map.get(p["orderId"])
                if o and o.get("state") in ("PENDING_PAYMENT", "CLOSING"):
                    out.append(p)
        return out

    def _act_wechat_flow(self, index: int) -> Optional[ActionStep]:
        cands = self._find_pending_wechat_payments()
        if not cands:
            return None
        pay = self.rng.choice(cands)
        buyer = self._buyer_alias_of_user(pay.get("ownerId", "")) or "buyer_a"
        sym_pid = self.state.sym_of(pay["id"])
        if not pay.get("prepayRequestedAt"):
            return self._make_step(
                index=index,
                kind="wechat_prepay",
                category="positive",
                actor=buyer,
                method="POST",
                symbolic_path="/api/wechat/prepay",
                symbolic_payload={"paymentId": sym_pid},
                target_kind="payments",
                symbolic_target_id=sym_pid,
            )
        roll = self.rng.random()
        if roll < 0.65:
            outcome = "SUCCESS"
            return self._make_step(
                index=index,
                kind="wechat_sim_pay",
                category="positive",
                actor=buyer,
                method="POST",
                symbolic_path="/api/wechat/simulator/pay",
                symbolic_payload={"paymentId": sym_pid, "outcome": outcome},
                target_kind="payments",
                symbolic_target_id=sym_pid,
            )
        if roll < 0.80:
            return self._make_step(
                index=index,
                kind="wechat_sim_pay",
                category="positive",
                actor=buyer,
                method="POST",
                symbolic_path="/api/wechat/simulator/pay",
                symbolic_payload={"paymentId": sym_pid, "outcome": "PAYERROR"},
                target_kind="payments",
                symbolic_target_id=sym_pid,
            )
        return self._make_step(
            index=index,
            kind="wechat_close",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/wechat/close",
            symbolic_payload={"paymentId": sym_pid},
            target_kind="payments",
            symbolic_target_id=sym_pid,
        )

    def _find_bank_payments_needing_voucher(self) -> list[dict[str, Any]]:
        has_submitted = {v["paymentId"] for v in self.state.vouchers if v.get("state") in ("SUBMITTED", "VERIFIED")}
        order_map = {o["id"]: o for o in self.state.orders}
        out = []
        for p in self.state.payments:
            if p.get("channel") == "BANK" and p.get("state") == "PENDING" and p["id"] not in has_submitted:
                o = order_map.get(p["orderId"])
                if o and o.get("state") == "PENDING_PAYMENT":
                    out.append(p)
        return out

    def _act_bank_voucher(self, index: int) -> Optional[ActionStep]:
        cands = self._find_bank_payments_needing_voucher()
        if not cands:
            return None
        pay = self.rng.choice(cands)
        buyer = self._buyer_alias_of_user(pay.get("ownerId", "")) or "buyer_a"
        sym_pid = self.state.sym_of(pay["id"])
        return self._make_step(
            index=index,
            kind="payment_voucher",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/payment.voucher",
            symbolic_payload={
                "paymentId": sym_pid,
                "evidenceIds": [f"{{{{ev:pay_{buyer}}}}}"],
                "payerNote": f"对公转账测试备注-{index}",
            },
            idempotency_key=self._next_key("voucher"),
            target_kind="payments",
            symbolic_target_id=sym_pid,
        )

    def _act_bank_verify(self, index: int) -> Optional[ActionStep]:
        cands = [v for v in self.state.vouchers if v.get("state") == "SUBMITTED"]
        if not cands:
            return None
        v = self.rng.choice(cands)
        pay = next((p for p in self.state.payments if p["id"] == v["paymentId"]), None)
        if not pay:
            return None
        approve = self.rng.random() < 0.72
        sym_vid = self.state.sym_of(v["id"])
        return self._make_step(
            index=index,
            kind="payment_verify_bank",
            category="positive",
            actor="finance1",
            method="POST",
            symbolic_path="/api/commands/payment.verifyBank",
            symbolic_payload={
                "voucherId": sym_vid,
                "approve": approve,
                "bankReference": f"BANK-REF-S{self.seed}-{index:04d}",
                "amountCents": int(pay["amountCents"]),
                "payeeRef": pay["payeeRef"],
                "receivedAt": self._now_iso(),
                "note": "水单核验通过" if approve else "水单信息不符驳回",
            },
            idempotency_key=self._next_key("verify-bank"),
            target_kind="vouchers",
            symbolic_target_id=sym_vid,
        )

    def _find_closing_bank_orders(self) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        pairs = []
        for o in self.state.orders:
            if o.get("state") == "CLOSING":
                pay = next((p for p in self.state.payments if p["orderId"] == o["id"] and p.get("state") == "PENDING"), None)
                if pay:
                    pairs.append((o, pay))
        return pairs

    def _act_close_unpaid(self, index: int) -> Optional[ActionStep]:
        cands = self._find_closing_bank_orders()
        if not cands:
            return None
        order, pay = self.rng.choice(cands)
        sym_oid = self.state.sym_of(order["id"])
        sym_pid = self.state.sym_of(pay["id"])
        return self._make_step(
            index=index,
            kind="payment_close_unpaid",
            category="positive",
            actor="finance1",
            method="POST",
            symbolic_path="/api/commands/payment.closeUnpaid",
            symbolic_payload={
                "orderId": sym_oid,
                "paymentId": sym_pid,
                "bankCheckReference": f"UNPAID-CHK-{self.seed}-{index}",
            },
            idempotency_key=self._next_key("close-unpaid"),
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _act_test_confirm(self, index: int) -> Optional[ActionStep]:
        cands = [p for p in self.state.payments if p.get("channel") == "TEST" and p.get("state") == "PENDING"]
        if not cands:
            return None
        pay = self.rng.choice(cands)
        sym_pid = self.state.sym_of(pay["id"])
        return self._make_step(
            index=index,
            kind="payment_test_confirm",
            category="positive",
            actor="finance1",
            method="POST",
            symbolic_path="/api/commands/payment.testConfirm",
            symbolic_payload={
                "paymentId": sym_pid,
                "amountCents": int(pay["amountCents"]),
                "payeeRef": pay["payeeRef"],
                "providerTradeNo": f"TEST-TRD-S{self.seed}-{index:04d}",
            },
            idempotency_key=self._next_key("test-pay"),
            target_kind="payments",
            symbolic_target_id=sym_pid,
        )

    def _find_shippable_warehouse_orders(self) -> list[tuple[dict[str, Any], dict[str, int]]]:
        out = []
        for o in self.state.orders:
            if o.get("state") != "ACTIVE" or o.get("paymentState") != "PAID":
                continue
            shipped = o.get("shipped") or {}
            rb = o.get("refundBudget") or {}
            unshipped_ref = rb.get("unshippedRefundedQty") or {}
            frozen_unship = rb.get("frozenUnshippedQty") or {}
            rem: dict[str, int] = {}
            for line in o.get("lines") or []:
                if line.get("fulfillmentMode") == "SUPPLIER_DROPSHIP":
                    continue
                lid = line["lineId"]
                avail = int(line["quantity"]) - int(shipped.get(lid, 0)) - int(unshipped_ref.get(lid, 0)) - int(
                    frozen_unship.get(lid, 0)
                )
                if avail > 0:
                    rem[lid] = avail
            if rem:
                out.append((o, rem))
        return out

    def _act_shipment_create(self, index: int) -> Optional[ActionStep]:
        cands = self._find_shippable_warehouse_orders()
        if not cands:
            return None
        order, rem = self.rng.choice(cands)
        seller = self._seller_alias_of_merchant(order["merchantId"])
        is_pickup = (order.get("delivery") or {}).get("method") == "PICKUP"
        sym_oid = self.state.sym_of(order["id"])
        quantities: dict[str, int] = {}
        for lid, avail in rem.items():
            # 支持部分发货或全量发货（自提通常全量或部分）
            qty = avail if (avail == 1 or self.rng.random() < 0.65) else max(1, avail // 2)
            quantities[self.state.sym_of(lid)] = qty
        return self._make_step(
            index=index,
            kind="shipment_create",
            category="positive",
            actor=seller,
            method="POST",
            symbolic_path="/api/commands/shipment.create",
            symbolic_payload={
                "orderId": sym_oid,
                "quantities": quantities,
                "carrier": "" if is_pickup else "顺丰速运",
                "carrierCode": None if is_pickup else "SF",
                "trackingNo": "" if is_pickup else f"SF{self.seed:04d}{index:05d}",
                "pickupLocation": "",
                "pickupExpiresAt": self.world.future_iso if is_pickup else None,
            },
            idempotency_key=self._next_key("ship"),
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _act_dispatch_ship(self, index: int) -> Optional[ActionStep]:
        cands = [d for d in self.state.dispatches if d.get("state") not in ("SHIPPED", "CANCELLED")]
        if not cands:
            return None
        disp = self.rng.choice(cands)
        shippable = disp.get("shippableQty") or {}
        quantities: dict[str, int] = {}
        for line in disp.get("lines") or []:
            lid = line["lineId"]
            avail = int(shippable.get(lid, 0))
            if avail > 0:
                qty = avail if (avail == 1 or self.rng.random() < 0.7) else max(1, avail // 2)
                # dispatch.ship 键为 listingId（也兼容 lineId，这里遵循 http_acceptance 使用 listingId）
                quantities[self.state.sym_of(line["listingId"])] = qty
        if not quantities:
            return None
        sym_did = self.state.sym_of(disp["id"])
        return self._make_step(
            index=index,
            kind="dispatch_ship",
            category="positive",
            actor="supplier_user",
            method="POST",
            symbolic_path="/api/commands/dispatch.ship",
            symbolic_payload={
                "dispatchId": sym_did,
                "quantities": quantities,
                "carrier": "圆通速递",
                "carrierCode": "YTO",
                "trackingNo": f"YTO{self.seed:04d}{index:05d}",
            },
            idempotency_key=self._next_key("disp-ship"),
            target_kind="dispatches",
            symbolic_target_id=sym_did,
        )

    def _act_shipment_pickup(self, index: int) -> Optional[ActionStep]:
        cands = self._find_ready_unblocked_pickup_shipments(require_code=True)
        if not cands:
            return None
        ship = self.rng.choice(cands)
        seller = self._seller_alias_of_merchant(ship["merchantId"])
        sym_sid = self.state.sym_of(ship["id"])
        code = self.state.pickup_codes[ship["id"]]
        return self._make_step(
            index=index,
            kind="shipment_pickup",
            category="positive",
            actor=seller,
            method="POST",
            symbolic_path="/api/commands/shipment.pickup",
            symbolic_payload={"shipmentId": sym_sid, "code": code},
            idempotency_key=self._next_key("pickup"),
            target_kind="shipments",
            symbolic_target_id=sym_sid,
            meta={"dynamic_pickup_code_for": sym_sid},
        )

    def _find_receivable_shipments(self) -> list[tuple[dict[str, Any], dict[str, int]]]:
        order_map = {o["id"]: o for o in self.state.orders}
        out = []
        for s in self.state.shipments:
            if s.get("method") == "PICKUP" or s.get("state") in ("RECEIVED", "REFUNDED", "CANCELLED"):
                continue
            o = order_map.get(s["orderId"])
            if not o:
                continue
            # 若订单存在未结案售后冻结，交由对抗动作 adv_receive_during_intransit_aftersales 专门攻击
            rb = o.get("refundBudget") or {}
            if sum(int(v) for v in (rb.get("heldQty") or {}).values()) > 0:
                continue
            frozen_ship = (rb.get("frozenByShipment") or {}).get(s["id"]) or {}
            in_tr_ref = s.get("inTransitRefunded") or {}
            rec = s.get("received") or {}
            cum: dict[str, int] = {}
            has_progress = False
            for lid, sq in (s.get("quantities") or {}).items():
                max_receivable = int(sq) - int(in_tr_ref.get(lid, 0)) - int(frozen_ship.get(lid, 0))
                cur_rec = int(rec.get(lid, 0))
                if max_receivable > cur_rec:
                    target = max_receivable if (max_receivable - cur_rec == 1 or self.rng.random() < 0.7) else cur_rec + 1
                    cum[lid] = target
                    has_progress = True
                elif cur_rec > 0:
                    cum[lid] = cur_rec
            if has_progress:
                out.append((s, cum))
        return out

    def _act_shipment_receive(self, index: int) -> Optional[ActionStep]:
        cands = self._find_receivable_shipments()
        if not cands:
            return None
        ship, cum = self.rng.choice(cands)
        buyer = self._buyer_alias_of_user(ship.get("ownerId", "")) or "buyer_a"
        sym_sid = self.state.sym_of(ship["id"])
        sym_cum = {self.state.sym_of(lid): qty for lid, qty in cum.items()}
        order = next((o for o in self.state.orders if o["id"] == ship["orderId"]), None)
        has_open_as = bool(
            order and sum(int(v) for v in ((order.get("refundBudget") or {}).get("heldQty") or {}).values()) > 0
        )
        return self._make_step(
            index=index,
            kind="shipment_receive",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/shipment.receive",
            symbolic_payload={"shipmentId": sym_sid, "cumulative": sym_cum},
            idempotency_key=self._next_key("receive"),
            target_kind="shipments",
            symbolic_target_id=sym_sid,
            meta={"order_has_open_aftersales": has_open_as},
        )

    def _act_aftersales_open(self, index: int) -> Optional[ActionStep]:
        paid_orders = [o for o in self.state.orders if o.get("paymentState") == "PAID"]
        if not paid_orders:
            return None
        self.rng.shuffle(paid_orders)
        # 温和提升已开蓝票订单与在途未签收快递订单的售后优先级，稳定驱动红冲与在途仅退款全链路闭环；
        # 对已存在未结案售后（heldQty > 0）或已就绪待打 adv_receive_after_intransit_refund 的订单大幅降低并发开第二笔售后的权重，
        # 优先将首笔在途售后推进至 REFUNDED 且 heldQty == 0，避免遮挡事后收货防线。
        open_as_order_ids = {
            c.get("orderId") for c in self.state.aftersales if c.get("state") not in ("CLOSED", "REFUNDED")
        }
        held_order_ids = {
            o["id"]
            for o in paid_orders
            if sum(int(v) for v in (((o.get("refundBudget") or {}).get("heldQty")) or {}).values()) > 0
        }
        busy_as_order_ids = open_as_order_ids | held_order_ids
        refunded_intransit_order_ids = {o["id"] for o, _ in self._find_refunded_intransit_shipments()}
        invoiced_order_ids = {inv["orderId"] for inv in self.state.invoices if inv.get("state") == "ISSUED"}
        intransit_order_ids = {
            s["orderId"]
            for s in self.state.shipments
            if s.get("method") != "PICKUP" and s.get("state") not in ("RECEIVED", "REFUNDED", "CANCELLED")
        }
        priority_order_ids = invoiced_order_ids | intransit_order_ids
        prefer_priority = self.rng.random() < 0.65

        def _order_sort_key(o: dict[str, Any]) -> tuple[int, int]:
            oid = o["id"]
            busy_tier = 2 if oid in busy_as_order_ids else (1 if oid in refunded_intransit_order_ids else 0)
            prio_tier = 0 if (prefer_priority and oid in priority_order_ids) else 1
            return (busy_tier, prio_tier)

        paid_orders.sort(key=_order_sort_key)
        for order in paid_orders:
            if order["id"] in busy_as_order_ids and self.rng.random() < 0.85:
                continue
            if order["id"] in refunded_intransit_order_ids and self.rng.random() < 0.70:
                continue
            buyer = self._buyer_alias_of_user(order.get("ownerId", ""))
            if not buyer:
                continue
            shipped_map = order.get("shipped") or {}
            received_map = order.get("received") or {}
            rb = order.get("refundBudget") or {}
            paid_qty = rb.get("paidQty") or {}
            held_qty = rb.get("heldQty") or {}

            for line in order.get("lines") or []:
                lid = line["lineId"]
                qty = int(line["quantity"])
                rem = qty - int(paid_qty.get(lid, 0)) - int(held_qty.get(lid, 0))
                if rem <= 0:
                    continue
                shipped = int(shipped_map.get(lid, 0))
                received = int(received_map.get(lid, 0))
                is_pickup_order = (order.get("delivery") or {}).get("method") == "PICKUP"
                # 按后端 RefundTargetPolicy.computeLine 规则：PICKUP 自提订单归入 unshipped 池，不走 shipmentId 在途池
                open_bound_qty_by_ship: dict[str, int] = {}
                for open_case in self.state.aftersales:
                    if open_case.get("orderId") != order["id"] or open_case.get("state") in ("CLOSED", "REFUNDED"):
                        continue
                    bound_sid = self.state.intransit_aftersales_shipments.get(open_case["id"])
                    if bound_sid:
                        q_open = int(((open_case.get("allocation") or {}).get("quantities") or {}).get(lid, 0))
                        open_bound_qty_by_ship[bound_sid] = open_bound_qty_by_ship.get(bound_sid, 0) + q_open

                in_transit_ships = [
                    s
                    for s in self.state.shipments
                    if s.get("orderId") == order["id"]
                    and s.get("method") != "PICKUP"
                    and s.get("state") not in ("RECEIVED", "REFUNDED", "CANCELLED")
                    and int((s.get("quantities") or {}).get(lid, 0))
                    - int((s.get("received") or {}).get(lid, 0))
                    - int((s.get("inTransitRefunded") or {}).get(lid, 0))
                    - int((((rb.get("frozenByShipment") or {}).get(s["id"]) or {}).get(lid, 0)))
                    - open_bound_qty_by_ship.get(s["id"], 0)
                    > 0
                ]
                unshipped_avail = max(
                    0,
                    qty
                    - shipped
                    - int((rb.get("unshippedRefundedQty") or {}).get(lid, 0))
                    - int((rb.get("frozenUnshippedQty") or {}).get(lid, 0)),
                )
                ready_pickup_qty = 0
                if is_pickup_order:
                    ready_pickup_qty = sum(
                        max(
                            0,
                            int((s.get("quantities") or {}).get(lid, 0))
                            - int((s.get("received") or {}).get(lid, 0))
                            - int((s.get("inTransitRefunded") or {}).get(lid, 0)),
                        )
                        for s in self.state.shipments
                        if s.get("orderId") == order["id"] and s.get("state") == "READY"
                    )
                    unshipped_avail += ready_pickup_qty
                active_unshipped_held = 0
                for c in self.state.aftersales:
                    if c.get("orderId") != order["id"] or c.get("state") in ("CLOSED", "REFUNDED"):
                        continue
                    obs = self.state.observed_aftersales.get(c["id"]) or {}
                    if obs.get("refundPool") == "PRE_RECEIPT" and not obs.get("shipmentId"):
                        q_map = ((c.get("allocation") or {}).get("quantities")) or obs.get("quantities") or {}
                        active_unshipped_held += int(q_map.get(lid, 0))
                unshipped_avail = min(rem, max(0, unshipped_avail - active_unshipped_held))

                sym_oid = self.state.sym_of(order["id"])
                sym_lid = self.state.sym_of(lid)
                # 50% 概率申请全额剩余件数，便于充分触发全额退款、红冲与已全退重复开售后对抗
                req_qty = rem if (rem == 1 or self.rng.random() < 0.5) else self.rng.choice([1, max(1, rem // 2)])

                # 三种池：未发货/待核销自提仅退款 / 在途仅退款 / 签收后仅退款或退货退款
                modes = []
                if unshipped_avail > 0:
                    modes.append(("UNSHIPPED", min(req_qty, unshipped_avail), None))
                    if is_pickup_order and ready_pickup_qty > 0:
                        modes.append(("UNSHIPPED", min(req_qty, unshipped_avail), None))
                if in_transit_ships:
                    ship = self.rng.choice(in_transit_ships)
                    s_avail = (
                        int((ship.get("quantities") or {}).get(lid, 0))
                        - int((ship.get("received") or {}).get(lid, 0))
                        - int((ship.get("inTransitRefunded") or {}).get(lid, 0))
                        - int((((rb.get("frozenByShipment") or {}).get(ship["id"]) or {}).get(lid, 0)))
                        - open_bound_qty_by_ship.get(ship["id"], 0)
                    )
                    if s_avail > 0:
                        in_transit_qty = min(req_qty, s_avail)
                        # 无运费且件数 >= 2 时优先部分退，保持退款结案后订单仍处 ACTIVE 态以便实测事后签收防线
                        if int(order.get("freightCents", 0)) == 0 and in_transit_qty == qty and qty >= 2 and self.rng.random() < 0.65:
                            in_transit_qty = max(1, in_transit_qty // 2)
                        modes.append(("IN_TRANSIT", in_transit_qty, ship))
                        modes.append(("IN_TRANSIT", in_transit_qty, ship))
                        modes.append(("IN_TRANSIT", in_transit_qty, ship))
                if received > 0:
                    modes.append(("POST_RECEIPT", min(req_qty, received, rem), None))
                    modes.append(("POST_RECEIPT", min(req_qty, received, rem), None))
                if not modes:
                    continue

                mode, use_qty, ship_obj = self.rng.choice(modes)
                if mode == "UNSHIPPED":
                    payload: dict[str, Any] = {
                        "orderId": sym_oid,
                        "type": "REFUND_ONLY",
                        "quantities": {sym_lid: use_qty},
                        "includeFreight": False,
                        "reason": "未发货申请仅退款",
                        "evidenceIds": [f"{{{{ev:as_{buyer}}}}}"],
                        "refundPool": "PRE_RECEIPT",
                    }
                elif mode == "IN_TRANSIT" and ship_obj is not None:
                    payload = {
                        "orderId": sym_oid,
                        "type": "REFUND_ONLY",
                        "quantities": {sym_lid: use_qty},
                        "includeFreight": False,
                        "reason": "在途包裹申请仅退款",
                        "evidenceIds": [f"{{{{ev:as_{buyer}}}}}"],
                        "refundPool": "PRE_RECEIPT",
                        "shipmentId": self.state.sym_of(ship_obj["id"]),
                    }
                else:
                    # 签收后以 75% 概率发起 RETURN_REFUND，确保深链路退货与验货稳定覆盖
                    as_type = "RETURN_REFUND" if self.rng.random() < 0.75 else "REFUND_ONLY"
                    payload = {
                        "orderId": sym_oid,
                        "type": as_type,
                        "quantities": {sym_lid: use_qty},
                        "includeFreight": False,
                        "reason": "签收后质量差异售后",
                        "evidenceIds": [f"{{{{ev:as_{buyer}}}}}"],
                        "refundPool": "POST_RECEIPT",
                    }
                return self._make_step(
                    index=index,
                    kind="aftersales_open",
                    category="positive",
                    actor=buyer,
                    method="POST",
                    symbolic_path="/api/commands/aftersales.open",
                    symbolic_payload=payload,
                    idempotency_key=self._next_key("as-open"),
                    target_kind="orders",
                    symbolic_target_id=sym_oid,
                )
        return None

    def _act_aftersales_review(self, index: int) -> Optional[ActionStep]:
        cands = [a for a in self.state.aftersales if a.get("state") in ("APPLIED", "DISPUTED")]
        if not cands:
            return None
        case = self.rng.choice(cands)
        actor = "reviewer" if case.get("state") == "DISPUTED" else self._seller_alias_of_merchant(case["merchantId"])
        approve = self.rng.random() < 0.78
        sym_aid = self.state.sym_of(case["id"])
        return self._make_step(
            index=index,
            kind="aftersales_review",
            category="positive",
            actor=actor,
            method="POST",
            symbolic_path="/api/commands/aftersales.review",
            symbolic_payload={
                "afterSalesId": sym_aid,
                "approve": approve,
                "reason": "核验售后举证通过" if approve else "举证不足暂驳回",
            },
            idempotency_key=self._next_key("as-rev"),
            target_kind="aftersales",
            symbolic_target_id=sym_aid,
        )

    def _act_aftersales_withdraw(self, index: int) -> Optional[ActionStep]:
        cands = [a for a in self.state.aftersales if a.get("state") in ("APPLIED", "REJECTED", "RETURN_REQUIRED")]
        if not cands:
            return None
        case = self.rng.choice(cands)
        buyer = self._buyer_alias_of_user(case.get("ownerId", "")) or "buyer_a"
        sym_aid = self.state.sym_of(case["id"])
        return self._make_step(
            index=index,
            kind="aftersales_withdraw",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/aftersales.withdraw",
            symbolic_payload={"afterSalesId": sym_aid},
            idempotency_key=self._next_key("as-wd"),
            target_kind="aftersales",
            symbolic_target_id=sym_aid,
        )

    def _act_aftersales_dispute(self, index: int) -> Optional[ActionStep]:
        cands = [a for a in self.state.aftersales if a.get("state") == "REJECTED"]
        if not cands:
            return None
        case = self.rng.choice(cands)
        buyer = self._buyer_alias_of_user(case.get("ownerId", "")) or "buyer_a"
        sym_aid = self.state.sym_of(case["id"])
        return self._make_step(
            index=index,
            kind="aftersales_dispute",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/aftersales.dispute",
            symbolic_payload={"afterSalesId": sym_aid, "reason": "申请平台介入仲裁"},
            idempotency_key=self._next_key("as-disp"),
            target_kind="aftersales",
            symbolic_target_id=sym_aid,
        )

    def _act_aftersales_return(self, index: int) -> Optional[ActionStep]:
        cands = [a for a in self.state.aftersales if a.get("state") == "RETURN_REQUIRED"]
        if not cands:
            return None
        case = self.rng.choice(cands)
        buyer = self._buyer_alias_of_user(case.get("ownerId", "")) or "buyer_a"
        sym_aid = self.state.sym_of(case["id"])
        return self._make_step(
            index=index,
            kind="aftersales_return",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/aftersales.return",
            symbolic_payload={
                "afterSalesId": sym_aid,
                "carrier": "中通快递",
                "trackingNo": f"ZTO-RET-{self.seed}-{index:04d}",
            },
            idempotency_key=self._next_key("as-ret"),
            target_kind="aftersales",
            symbolic_target_id=sym_aid,
        )

    def _act_aftersales_inspect(self, index: int) -> Optional[ActionStep]:
        cands = [a for a in self.state.aftersales if a.get("state") == "RETURN_IN_TRANSIT"]
        if not cands:
            return None
        case = self.rng.choice(cands)
        seller = self._seller_alias_of_merchant(case["merchantId"])
        sym_aid = self.state.sym_of(case["id"])
        return self._make_step(
            index=index,
            kind="aftersales_inspect",
            category="positive",
            actor=seller,
            method="POST",
            symbolic_path="/api/commands/aftersales.inspect",
            symbolic_payload={"afterSalesId": sym_aid, "approved": True, "note": "退货仓验货完好"},
            idempotency_key=self._next_key("as-insp"),
            target_kind="aftersales",
            symbolic_target_id=sym_aid,
        )

    def _act_refund_request(self, index: int) -> Optional[ActionStep]:
        cands = [a for a in self.state.aftersales if a.get("state") == "APPROVED"]
        if not cands:
            return None
        case = self.rng.choice(cands)
        # 一半由商家发起，一半由 finance1 发起（以便触发 finance1 自审退款对抗与 finance2 独立复核）
        actor = "finance1" if self.rng.random() < 0.5 else self._seller_alias_of_merchant(case["merchantId"])
        sym_aid = self.state.sym_of(case["id"])
        return self._make_step(
            index=index,
            kind="refund_request",
            category="positive",
            actor=actor,
            method="POST",
            symbolic_path="/api/commands/refund.request",
            symbolic_payload={"afterSalesId": sym_aid},
            idempotency_key=self._next_key("ref-req"),
            target_kind="aftersales",
            symbolic_target_id=sym_aid,
        )

    def _act_refund_settle(self, index: int) -> Optional[ActionStep]:
        cands = [r for r in self.state.refunds if r.get("state") == "REQUESTED"]
        if not cands:
            return None
        ref = self.rng.choice(cands)
        sym_rid = self.state.sym_of(ref["id"])
        # 确保由独立财务 finance2 复核（若 requestedBy 恰好是 finance2 则换 finance1）
        approver = "finance1" if ref.get("requestedBy") == self.world.user_id("finance2") else "finance2"
        if self.rng.random() < 0.12:
            return self._make_step(
                index=index,
                kind="refund_cancel",
                category="positive",
                actor=approver,
                method="POST",
                symbolic_path="/api/commands/refund.cancel",
                symbolic_payload={"refundId": sym_rid, "reason": "财务驳回重核"},
                idempotency_key=self._next_key("ref-cancel"),
                target_kind="refunds",
                symbolic_target_id=sym_rid,
            )
        pay = next((p for p in self.state.payments if p["id"] == ref.get("paymentId")), None)
        if pay and pay.get("channel") == "WECHAT":
            return self._make_step(
                index=index,
                kind="wechat_refund",
                category="positive",
                actor=approver,
                method="POST",
                symbolic_path="/api/wechat/refund",
                symbolic_payload={"refundId": sym_rid},
                target_kind="refunds",
                symbolic_target_id=sym_rid,
            )
        return self._make_step(
            index=index,
            kind="refund_confirm",
            category="positive",
            actor=approver,
            method="POST",
            symbolic_path="/api/commands/refund.confirm",
            symbolic_payload={
                "refundId": sym_rid,
                "externalReference": f"EXT-REF-S{self.seed}-{index:04d}",
                "amountCents": int(ref["amountCents"]),
            },
            idempotency_key=self._next_key("ref-ok"),
            target_kind="refunds",
            symbolic_target_id=sym_rid,
        )

    def _find_invoiceable_orders(self) -> list[dict[str, Any]]:
        invoiced = {inv["orderId"] for inv in self.state.invoices if inv.get("state") != "REJECTED"}
        out = []
        for o in self.state.orders:
            if (
                o.get("paymentState") != "PAID"
                or o.get("sellerType") != "SELF_OPERATED"
                or o["id"] in invoiced
            ):
                continue
            rb = o.get("refundBudget") or {}
            held_cents = sum(int(v) for v in (rb.get("heldCents") or {}).values()) + int(rb.get("freightHeld", 0))
            paid_cents = sum(int(v) for v in (rb.get("paidCents") or {}).values()) + int(rb.get("freightPaid", 0))
            if held_cents == 0 and paid_cents < int(o.get("totalCents", 0)):
                out.append(o)
        return out

    def _act_invoice_request(self, index: int) -> Optional[ActionStep]:
        cands = self._find_invoiceable_orders()
        if not cands:
            return None
        order = self.rng.choice(cands)
        buyer = self._buyer_alias_of_user(order.get("ownerId", "")) or "buyer_a"
        sym_oid = self.state.sym_of(order["id"])
        return self._make_step(
            index=index,
            kind="invoice_request",
            category="positive",
            actor=buyer,
            method="POST",
            symbolic_path="/api/commands/invoice.request",
            symbolic_payload={"orderId": sym_oid, "profileId": f"{{{{invprof:{buyer}}}}}"},
            idempotency_key=self._next_key("inv-req"),
            target_kind="orders",
            symbolic_target_id=sym_oid,
        )

    def _act_invoice_issue_or_reject(self, index: int) -> Optional[ActionStep]:
        cands = [inv for inv in self.state.invoices if inv.get("state") == "REQUESTED"]
        if not cands:
            return None
        inv = self.rng.choice(cands)
        sym_iid = self.state.sym_of(inv["id"])
        if self.rng.random() < 0.8:
            pdf_slot = self.state.invoice_pdf_cursor % INVOICE_PDF_POOL_SIZE
            self.state.invoice_pdf_cursor += 1
            ev_key = f"ev:invoice_pdf_{pdf_slot}"
            ev_sym = f"{{{{{ev_key}}}}}" if ev_key in self.state.symbols else "{{ev:invoice_pdf}}"
            return self._make_step(
                index=index,
                kind="invoice_issue",
                category="positive",
                actor="finance1",
                method="POST",
                symbolic_path="/api/commands/invoice.issue",
                symbolic_payload={
                    "invoiceId": sym_iid,
                    "invoiceNo": f"INV-S{self.seed}-{index:04d}",
                    "evidenceId": ev_sym,
                },
                idempotency_key=self._next_key("inv-issue"),
                target_kind="invoices",
                symbolic_target_id=sym_iid,
            )
        return self._make_step(
            index=index,
            kind="invoice_reject",
            category="positive",
            actor="finance1",
            method="POST",
            symbolic_path="/api/commands/invoice.reject",
            symbolic_payload={"invoiceId": sym_iid, "reason": "抬头信息待补充"},
            idempotency_key=self._next_key("inv-rej"),
            target_kind="invoices",
            symbolic_target_id=sym_iid,
        )

    def _act_invoice_red_flush(self, index: int) -> Optional[ActionStep]:
        cands = [
            inv
            for inv in self.state.invoices
            if inv.get("state") in ("RED_FLUSH_REQUIRED", "RED_FLUSH_PENDING_VERIFICATION")
        ]
        if not cands:
            return None
        inv = self.rng.choice(cands)
        sym_iid = self.state.sym_of(inv["id"])
        red_slot = self.state.red_invoice_pdf_cursor % RED_INVOICE_PDF_POOL_SIZE
        self.state.red_invoice_pdf_cursor += 1
        red_ev_key = f"ev:red_invoice_pdf_{red_slot}"
        red_ev_sym = f"{{{{{red_ev_key}}}}}" if red_ev_key in self.state.symbols else "{{ev:red_invoice_pdf}}"
        return self._make_step(
            index=index,
            kind="invoice_red_flush",
            category="positive",
            actor="finance2",
            method="POST",
            symbolic_path="/api/commands/invoice.markRedFlushed",
            symbolic_payload={
                "invoiceId": sym_iid,
                "redFlushInvoiceNo": f"RED-S{self.seed}-{index:04d}",
                "redFlushEvidenceId": red_ev_sym,
                "actualRedAmountCents": int(inv["amountCents"]),
            },
            idempotency_key=self._next_key("inv-red"),
            target_kind="invoices",
            symbolic_target_id=sym_iid,
        )

    def _act_inventory_adjust(self, index: int) -> ActionStep:
        alias = self.rng.choice(["offer_ws1", "offer_ws2", "offer_drop", "offer_other", "lot_piece"])
        lf = self.world.listings[alias]
        ver = self.state.stock_versions.get(lf.stock_id, 0)
        # 含正常增减与边界超大负扣减（测试绝不出现 available < 0）
        delta = self.rng.choice([10, 5, -2, -5, -99999])
        return self._make_step(
            index=index,
            kind="inventory_adjust",
            category="positive",
            actor=lf.seller_alias,
            method="POST",
            symbolic_path="/api/commands/inventory.adjust",
            symbolic_payload={
                "stockId": f"{{{{stock:{alias}}}}}",
                "expectedVersion": ver,
                "delta": delta,
                "reason": f"状态机随机调库存 delta={delta}",
            },
            idempotency_key=self._next_key("stock-adj"),
            target_kind="inventory",
            symbolic_target_id=f"{{{{stock:{alias}}}}}",
        )

    def _act_reprice_or_lifecycle(self, index: int) -> ActionStep:
        # 若有暂停/待审商品优先推进上架，否则随机改价或短暂下架
        suspended = [a for a, s in self.state.listing_states.items() if s == "SUSPENDED"]
        if suspended:
            alias = self.rng.choice(suspended)
            lf = self.world.listings[alias]
            return self._make_step(
                index=index,
                kind="listing_resubmit",
                category="positive",
                actor=lf.seller_alias,
                method="POST",
                symbolic_path="/api/commands/listing.resubmit",
                symbolic_payload={"listingId": f"{{{{listing:{alias}}}}}"},
                idempotency_key=self._next_key("ls-resub"),
                meta={"listing_alias": alias},
            )
        pending = [a for a, s in self.state.listing_states.items() if s == "PENDING_REVIEW"]
        if pending:
            alias = self.rng.choice(pending)
            return self._make_step(
                index=index,
                kind="listing_review",
                category="positive",
                actor="reviewer",
                method="POST",
                symbolic_path="/api/commands/listing.review",
                symbolic_payload={
                    "listingId": f"{{{{listing:{alias}}}}}",
                    "expectedContentVersion": self.state.listing_versions.get(alias, 0),
                    "approve": True,
                    "reason": "重新审核通过上架",
                },
                idempotency_key=self._next_key("ls-rev"),
                meta={"listing_alias": alias},
            )
        # 改价 offer_ws2 或短暂下架 offer_other
        if self.rng.random() < 0.65:
            alias = "offer_ws2"
            lf = self.world.listings[alias]
            new_p1 = self.rng.choice([550, 600, 650])
            return self._make_step(
                index=index,
                kind="wholesale_reprice",
                category="positive",
                actor=lf.seller_alias,
                method="POST",
                symbolic_path="/api/commands/wholesale.reprice",
                symbolic_payload={
                    "offerId": f"{{{{target:{alias}}}}}",
                    "expectedVersion": self.state.listing_versions.get(alias, 0),
                    "minOrderQty": lf.min_order_qty,
                    "purchaseStep": lf.purchase_step,
                    "tiers": [{"threshold": 1, "unitPriceCents": new_p1}, {"threshold": 20, "unitPriceCents": new_p1 - 100}],
                },
                idempotency_key=self._next_key("reprice"),
                meta={"listing_alias": alias},
            )
        alias = "offer_other"
        lf = self.world.listings[alias]
        return self._make_step(
            index=index,
            kind="listing_suspend",
            category="positive",
            actor=lf.seller_alias,
            method="POST",
            symbolic_path="/api/commands/listing.suspend",
            symbolic_payload={"listingId": f"{{{{listing:{alias}}}}}", "reason": "临时盘点下架"},
            idempotency_key=self._next_key("ls-susp"),
            meta={"listing_alias": alias},
        )


def replay_recorded_steps(
    client: HttpClient,
    world: WorldContext,
    oracle: ConservationOracle,
    seed: int,
    steps: list[ActionStep],
    check_every: int = 1,
) -> Optional[Violation]:
    """在干净测试世界里按符号占位符回放录制/缩减后的步骤序列。

    关键保证：
    1. 每个实体创建步骤的 `produced_symbol` / `produced_line_symbols` / `produced_dispatches`
       在回放时原样绑定，剔除无关前置步骤不会产生“符号移位”；
    2. 维护本回放会话内的 `seen_idem_results`，动态刷新 `adv_idempotency_exact_replay`
       的 `original_status` 与 `original_resource_id`，避免复用原 JVM 随机 UUID 造成假阳性。
    """
    session = StatefulFuzzSession(client, world, oracle, seed=seed, check_every=check_every)
    seen_idem_results: dict[str, tuple[int, Optional[str]]] = {}
    replay_only_kinds = {
        "adv_idempotency_exact_replay",
        "adv_idempotency_tampered_replay",
        "adv_revoked_replay",
        "adv_disabled_replay",
    }
    for idx, template in enumerate(steps):
        if template.kind in replay_only_kinds and template.idempotency_key not in seen_idem_results:
            # 若缩减器剔除了该幂等键的首发成功写命令，则重放步骤失去前置依赖，安全跳过
            continue

        sym_path = template.meta.get("symbolic_path", template.path)
        sym_payload = template.meta.get("symbolic_payload", template.payload)
        sym_target = template.meta.get("symbolic_target_id", template.target_id)

        resolved_path, ok_p = resolve_symbols(sym_path, session.state.symbols)
        if not ok_p:
            continue
        resolved_payload = None
        if sym_payload is not None:
            resolved_payload, ok_b = resolve_symbols(sym_payload, session.state.symbols)
            if not ok_b:
                continue
        resolved_target = None
        if sym_target is not None:
            resolved_target, ok_t = resolve_symbols(sym_target, session.state.symbols)
            if not ok_t:
                resolved_target = None

        # 自提核销在干净回放实例上需要动态填入本次生成的合法 8 位提货码
        dyn_ship_sym = template.meta.get("dynamic_pickup_code_for")
        if dyn_ship_sym and isinstance(resolved_payload, dict):
            real_sid, ok_s = resolve_symbols(dyn_ship_sym, session.state.symbols)
            if ok_s and real_sid in session.state.pickup_codes:
                resolved_payload["code"] = session.state.pickup_codes[real_sid]

        # 状态类对抗动作在回放/缩减阶段必须满足其业务前置条件，防止缩减器把制造前置条件的步骤
        # （例如 aftersales_open 或全额退款）误删后导致原本非法的动作退化为合法 200 并引发假阳性。
        if template.kind == "adv_receive_during_intransit_aftersales" and isinstance(resolved_payload, dict):
            sid = resolved_payload.get("shipmentId")
            ship = next((s for s in session.state.shipments if s.get("id") == sid), None)
            if not ship:
                continue
            oid = ship.get("orderId", "")
            ord_res = client.get_resource("orders", oid, world.token("root"))
            if ord_res.status >= 500 or ord_res.status == 0:
                return session._read_500_violation(
                    HttpRead500Error(f"/api/resources/orders/{oid}", ord_res.status, ord_res.error_code, ord_res.raw_text[:300]),
                    step_index=idx,
                    action_kind=template.kind,
                )
            ord_doc = ord_res.data if ord_res.ok and isinstance(ord_res.data, dict) else None
            held_total = (
                sum(int(v) for v in (((ord_doc.get("refundBudget") or {}).get("heldQty")) or {}).values())
                if ord_doc
                else 0
            )
            has_open_as = any(
                a.get("orderId") == oid and a.get("state") not in ("CLOSED", "REFUNDED")
                for a in session.state.aftersales
            )
            if held_total <= 0 or not has_open_as:
                continue
        elif template.kind == "adv_duplicate_aftersales_after_full_refund" and isinstance(resolved_payload, dict):
            oid = resolved_payload.get("orderId", "")
            ord_res = client.get_resource("orders", oid, world.token("root"))
            if ord_res.status >= 500 or ord_res.status == 0:
                return session._read_500_violation(
                    HttpRead500Error(f"/api/resources/orders/{oid}", ord_res.status, ord_res.error_code, ord_res.raw_text[:300]),
                    step_index=idx,
                    action_kind=template.kind,
                )
            ord_doc = ord_res.data if ord_res.ok and isinstance(ord_res.data, dict) else None
            if not ord_doc:
                continue
            paid_qty = (ord_doc.get("refundBudget") or {}).get("paidQty") or {}
            lines = ord_doc.get("lines") or []
            if not lines or not all(int(paid_qty.get(ln["lineId"], 0)) >= int(ln["quantity"]) for ln in lines):
                continue
        elif template.kind == "adv_ship_unpaid_order" and isinstance(resolved_payload, dict):
            oid = resolved_payload.get("orderId", "")
            ord_res = client.get_resource("orders", oid, world.token("root"))
            if ord_res.status >= 500 or ord_res.status == 0:
                return session._read_500_violation(
                    HttpRead500Error(f"/api/resources/orders/{oid}", ord_res.status, ord_res.error_code, ord_res.raw_text[:300]),
                    step_index=idx,
                    action_kind=template.kind,
                )
            ord_doc = ord_res.data if ord_res.ok and isinstance(ord_res.data, dict) else None
            if not ord_doc or ord_doc.get("paymentState") != "UNPAID":
                continue
        elif template.kind == "adv_wrong_pickup_code" and isinstance(resolved_payload, dict):
            sid = resolved_payload.get("shipmentId", "")
            ship_res = client.get_resource("shipments", sid, world.token("root"))
            if ship_res.status >= 500 or ship_res.status == 0:
                return session._read_500_violation(
                    HttpRead500Error(f"/api/resources/shipments/{sid}", ship_res.status, ship_res.error_code, ship_res.raw_text[:300]),
                    step_index=idx,
                    action_kind=template.kind,
                )
            ship_doc = ship_res.data if ship_res.ok and isinstance(ship_res.data, dict) else None
            if not ship_doc or ship_doc.get("state") != "READY":
                continue
        elif template.kind == "adv_receive_after_intransit_refund" and isinstance(resolved_payload, dict):
            sid = resolved_payload.get("shipmentId", "")
            has_refunded_intransit = any(
                a.get("state") == "REFUNDED"
                and a.get("type") == "REFUND_ONLY"
                and session.state.intransit_aftersales_shipments.get(a["id"]) == sid
                for a in session.state.aftersales
            )
            if not has_refunded_intransit:
                continue
            ship = next((s for s in session.state.shipments if s.get("id") == sid), None)
            if not ship:
                continue
            oid = ship.get("orderId", "")
            ord_res = client.get_resource("orders", oid, world.token("root"))
            if ord_res.status >= 500 or ord_res.status == 0:
                return session._read_500_violation(
                    HttpRead500Error(f"/api/resources/orders/{oid}", ord_res.status, ord_res.error_code, ord_res.raw_text[:300]),
                    step_index=idx,
                    action_kind=template.kind,
                )
            ord_doc = ord_res.data if ord_res.ok and isinstance(ord_res.data, dict) else None
            if not ord_doc or ord_doc.get("state") not in ("ACTIVE", "COMPLETED"):
                continue
            held_total = sum(int(v) for v in (((ord_doc.get("refundBudget") or {}).get("heldQty")) or {}).values())
            has_open_as = any(
                a.get("orderId") == oid and a.get("state") not in ("CLOSED", "REFUNDED")
                for a in session.state.aftersales
            )
            if held_total > 0 or has_open_as:
                continue

        step_meta = copy.deepcopy(template.meta)
        if template.kind == "adv_idempotency_exact_replay" and template.idempotency_key in seen_idem_results:
            orig_status, orig_res_id = seen_idem_results[template.idempotency_key]
            step_meta["original_status"] = orig_status
            step_meta["original_resource_id"] = orig_res_id

        concrete = ActionStep(
            index=idx,
            kind=template.kind,
            category=template.category,
            actor=template.actor,
            method=template.method,
            path=resolved_path,
            payload=resolved_payload,
            idempotency_key=template.idempotency_key,
            headers=dict(template.headers),
            target_kind=template.target_kind,
            target_id=resolved_target,
            meta=step_meta,
        )
        violation = session.execute_and_check(
            concrete,
            force_global_check=((idx + 1) % max(1, check_every) == 0 or idx == len(steps) - 1),
        )
        if template.idempotency_key and template.kind not in replay_only_kinds:
            last_res = session.last_result
            if last_res is not None and last_res.ok:
                res_id = (
                    last_res.data.get("id")
                    if isinstance(last_res.data, dict) and isinstance(last_res.data.get("id"), str)
                    else None
                )
                seen_idem_results[template.idempotency_key] = (last_res.status, res_id)
        if violation is not None:
            return violation
    return None
