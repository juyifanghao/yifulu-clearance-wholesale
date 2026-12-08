"""黄金场景响应集中归一化规则（单一权威文件）。

设计原则：
1. 所有非确定字段（聚合 ID、复合 ID、时间戳、非空 requestId/nonceStr、token、随机提货码、
   模拟渠道流水号、随机盐哈希等）统一在本文件完成替换，避免规则散落在场景脚本或比对逻辑中。
2. 同一个随机 ID 在同一场景内多次出现时，始终映射到同一个稳定占位符（例如 `<ORD_1>`），
   以便差分裁判不仅校验单步结构，还能校验跨步骤的引用一致性（如 `pay_<ORD_1>`、`inv_<ORD_1>`、
   `refund_<AS_1>`、`quantities["<OFF_1>"]`、`redFlushReason` 中的退款单引用）。
3. 严禁过度归一化确定性字段与空值：
   - 确定性内容摘要（如 `evidence.upload` 与二进制下载的 `sha256`）原样保留，用于检出摘要计算或内容损坏回归；
   - `requestId` / `nonceStr` 仅在非空白且长度 >= 8 时才替换，空字符串原样保留以便差分报错。
4. 时间戳统一替换为 `<TIMESTAMP>`（不按出现顺序编号），避免同一毫秒与跨毫秒边界造成的偶发抖动。
5. 对 Java 17 不可变 `Set.copyOf` 序列化顺序不稳定的标量集合、服务端按随机 UUID 排序的局部对象列表，
   以及内嵌 JSON 字符串 `disclosureSnapshot` 做规范排序；通用列表查询 `items` 默认保留服务端返回顺序。
"""
from __future__ import annotations

import json
import re
from typing import Any, Iterable

# ---------------------------------------------------------------------------
# 1. 聚合 ID 与外部模拟凭证正则规则
# ---------------------------------------------------------------------------

# 覆盖 CaseSupport.id(prefix) 生成的全部聚合前缀（前缀 + "_" + 32位小写十六进制）
AGGREGATE_ID_PREFIXES: tuple[str, ...] = (
    "usr",
    "mer",
    "off",
    "lot",
    "ord",
    "ship",
    "as",
    "file",
    "checkout",
    "voucher",
    "pp",
    "sup",
    "disp",
    "invp",
    "mix",
    "quote",
    "apt",
    "role",
    "audit",
    "recon",
    "unit",
    "retry",
)

# 允许出现在字符串开头、空白/标点后，或复合前缀下划线后（如 pay_ord_xxx、inv_ord_xxx、refund_as_xxx）
AGGREGATE_ID_PATTERN = re.compile(
    r"(?:(?<![A-Za-z0-9])|(?<=_))("
    + "|".join(AGGREGATE_ID_PREFIXES)
    + r")_([0-9a-f]{32})(?![0-9a-fA-F])"
)

# ISO-8601 / RFC 3339 时间戳（如 2026-12-05T02:10:00.123456Z）
ISO_TIMESTAMP_PATTERN = re.compile(
    r"\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})\b"
)

# 模拟微信支付交易号 / 退款号 / 预支付单号 / 发货同步流水号 / 模拟电子面单号
SIMULATED_TX_PATTERN = re.compile(r"\bSIMULATED_TX_[A-Z0-9]{16,32}\b")
SIMULATED_REFUND_PATTERN = re.compile(r"\bSIMULATED_REFUND_[A-Z0-9]{16,32}\b")
SIMULATED_OUT_TRADE_PATTERN = re.compile(r"(?<![A-Za-z0-9])SIMULATED_([0-9a-f]{32})(?![0-9a-fA-F])")
SIM_WXS_PATTERN = re.compile(r"\bSIM_WXS_[A-Za-z0-9_-]{8,64}\b")
SIM_WAYBILL_PATTERN = re.compile(r"\b(?:SF|JD|YTO|ZTO|STO|YD)1688[0-9]{8,20}\b")

# 64 位小写十六进制哈希（仅限带随机盐/随机 ID 的字段，绝不覆盖确定性文件内容 sha256）
HEX64_FULL_PATTERN = re.compile(r"^[0-9a-f]{64}$")
HEX32_FULL_PATTERN = re.compile(r"^[0-9a-f]{32}$")
PICKUP_CODE_8_PATTERN = re.compile(r"^\d{8}$")
EPOCH_SECONDS_PATTERN = re.compile(r"^\d{10}$")

# ---------------------------------------------------------------------------
# 2. 按字段名识别的非确定值与无序集合规范化规则
# ---------------------------------------------------------------------------

# 每次请求必变的协议级字段（仅在非空白且长度 >= 8 时替换，空值原样保留以便检出协议回归）
CONSTANT_PLACEHOLDER_FIELDS: dict[str, str] = {
    "requestId": "<REQUEST_ID>",
    "nonceStr": "<NONCE_STR>",
}
CONSTANT_PLACEHOLDER_MIN_LEN = 8

# 场景内按首次出现顺序稳定映射占位符的字段（保留同值引用关系）
SCOPED_SYMBOL_FIELDS: dict[str, str] = {
    "token": "TOKEN",
    "apiKey": "API_KEY",
    "pickupCodeHash": "PICKUP_CODE_HASH",
    "outTradeNo": "OUT_TRADE_NO",
    "outRefundNo": "OUT_REFUND_NO",
    "providerOrderNo": "PROVIDER_ORDER_NO",
}

# 明确基于随机 ID 或随机密钥生成的 64 位哈希字段（例如 InboxEntry.id = hash(outboxId:userId)）
# 注意：静态确定性文件内容摘要字段 `sha256` 绝不加入此集合
RANDOM_HEX64_FIELDS: frozenset[str] = frozenset({"id", "inboxId"})

# Java Set 序列化产生的无序标量数组（归一化后按字典序排序）
UNORDERED_SCALAR_LIST_FIELDS: frozenset[str] = frozenset(
    {
        "categories",
        "deliveryMethods",
        "roles",
        "platformRoles",
        "permissions",
        "workspaces",
        "scenes",
        "enabledScenes",
        "allowedSellerTypes",
        "merchantRoles",
    }
)

# 服务端确知按随机 UUID 排序的对象数组：归一化后按指定稳定键排序，消除跨次录制随机 UUID 顺序翻转
# 注意：通用查询分页列表 `items` 默认保留服务端返回顺序，如需排序由具体步骤显式通过 sortListFields 声明
ID_SORTED_OBJECT_LIST_KEYS: dict[str, tuple[str, ...]] = {
    "lines": ("lineId", "listingId", "id"),
    "pricing": ("lineId", "listingId", "id"),
    "pricingBreakdown": ("lineId", "listingId", "id"),
    "siblingSkus": ("listingId", "skuCode", "id"),
    "merchantGroups": ("merchantId",),
    "mixedProgress": ("mixedGroupId", "id"),
    "pickupPoints": ("id", "name"),
    "suppliers": ("id", "name"),
    "dispatches": ("id",),
}

# 显式 opt-in 排序时的默认排序候选键（例如某些步骤显式指定 sortListFields: ["items"]）
OPT_IN_OBJECT_LIST_KEYS: dict[str, tuple[str, ...]] = {
    "items": ("id", "listingId", "lineId", "code"),
}

# 内嵌 JSON 字符串字段：先反序列化再递归归一化并按规范 JSON 序列化，消除跨实现键序/集合序漂移
EMBEDDED_JSON_STRING_FIELDS: frozenset[str] = frozenset({"disclosureSnapshot"})


class ScenarioNormalizer:
    """单场景有状态归一化器：维护场景级符号表，保证同一随机值多次出现时占位符一致。"""

    def __init__(self) -> None:
        # 类别 -> {原始值: 稳定占位符}
        self._symbols: dict[str, dict[str, str]] = {}

    def register_id(self, raw_id: str) -> str:
        """提前登记已知聚合 ID（例如 setup 阶段注册的用户 ID），确保符号编号与声明顺序一致。"""
        if not isinstance(raw_id, str) or not raw_id:
            return raw_id
        return self._normalize_string(raw_id, field_name=None)

    def normalize(
        self,
        value: Any,
        *,
        preserve_list_order: bool = False,
        sort_list_fields: Iterable[str] = (),
    ) -> Any:
        """递归归一化任意 JSON 兼容对象，返回全新确定性结构。"""
        extra_sort = frozenset(sort_list_fields)
        return self._walk(
            value,
            field_name=None,
            preserve_list_order=preserve_list_order,
            extra_sort_fields=extra_sort,
        )

    def _alloc(self, category: str, raw_value: str) -> str:
        bucket = self._symbols.setdefault(category, {})
        existing = bucket.get(raw_value)
        if existing is not None:
            return existing
        placeholder = f"<{category}_{len(bucket) + 1}>"
        bucket[raw_value] = placeholder
        return placeholder

    def _walk(
        self,
        value: Any,
        *,
        field_name: str | None,
        preserve_list_order: bool,
        extra_sort_fields: frozenset[str],
    ) -> Any:
        if isinstance(value, dict):
            # 先归一化键和值，再按归一化后的键名排序，消除随机 UUID 键顺序差异
            normalized_pairs: list[tuple[str, Any]] = []
            for raw_k, raw_v in value.items():
                key_str = str(raw_k)
                norm_k = self._normalize_string(key_str, field_name=None)
                norm_v = self._walk(
                    raw_v,
                    field_name=key_str,
                    preserve_list_order=preserve_list_order,
                    extra_sort_fields=extra_sort_fields,
                )
                normalized_pairs.append((norm_k, norm_v))
            normalized_pairs.sort(key=lambda item: item[0])
            return {k: v for k, v in normalized_pairs}

        if isinstance(value, list):
            normalized_items = [
                self._walk(
                    item,
                    field_name=None,
                    preserve_list_order=preserve_list_order,
                    extra_sort_fields=extra_sort_fields,
                )
                for item in value
            ]
            if not preserve_list_order and field_name:
                if field_name in UNORDERED_SCALAR_LIST_FIELDS and all(
                    isinstance(item, (str, int, float, bool)) for item in normalized_items
                ):
                    normalized_items.sort(key=lambda item: str(item))
                else:
                    sort_candidates = ID_SORTED_OBJECT_LIST_KEYS.get(field_name)
                    if sort_candidates is None and field_name in extra_sort_fields:
                        sort_candidates = OPT_IN_OBJECT_LIST_KEYS.get(
                            field_name, ("id", "listingId", "lineId", "code")
                        )
                    if (
                        sort_candidates is not None
                        and normalized_items
                        and all(isinstance(item, dict) for item in normalized_items)
                        and any(any(k in elem for k in sort_candidates) for elem in normalized_items)
                    ):
                        normalized_items.sort(
                            key=lambda elem: tuple(str(elem.get(k, "")) for k in sort_candidates)
                        )
            return normalized_items

        if isinstance(value, str):
            if field_name in EMBEDDED_JSON_STRING_FIELDS and value.startswith("{"):
                try:
                    parsed = json.loads(value)
                except Exception:
                    return self._normalize_string(value, field_name=field_name)
                normalized_embedded = self._walk(
                    parsed,
                    field_name=None,
                    preserve_list_order=preserve_list_order,
                    extra_sort_fields=extra_sort_fields,
                )
                return json.dumps(
                    normalized_embedded,
                    ensure_ascii=False,
                    separators=(",", ":"),
                    sort_keys=True,
                )
            return self._normalize_string(value, field_name=field_name)

        return value

    def _normalize_string(self, text: str, *, field_name: str | None) -> str:
        # 1. 协议级固定占位符字段（空值或过短畸形值原样保留，确保协议退化被差分捕获）
        if field_name in CONSTANT_PLACEHOLDER_FIELDS:
            stripped = text.strip()
            if len(stripped) >= CONSTANT_PLACEHOLDER_MIN_LEN:
                return CONSTANT_PLACEHOLDER_FIELDS[field_name]
            return text

        # 2. 微信预支付秒级时间戳字符串
        if field_name == "timeStamp" and EPOCH_SECONDS_PATTERN.match(text):
            return "<EPOCH_SECONDS>"

        # 3. 8 位随机自提码（绝不误伤错误码如 INVALID_PICKUP_CODE）
        if field_name in {"code", "pickupCode"} and PICKUP_CODE_8_PATTERN.match(text):
            return self._alloc("PICKUP_CODE", text)

        # 4. 场景级作用域符号字段（token、apiKey、pickupCodeHash、outTradeNo 等；空值原样保留）
        if field_name in SCOPED_SYMBOL_FIELDS and text.strip():
            return self._alloc(SCOPED_SYMBOL_FIELDS[field_name], text)

        # 5. 仅对明确含随机 ID/随机盐的 64 位哈希字段做归一化，保留确定性文件 sha256 原始值
        if field_name in RANDOM_HEX64_FIELDS and HEX64_FULL_PATTERN.match(text):
            return self._alloc("HASH64", text)

        # 6. 内嵌/独立聚合 ID 替换（支持 pay_ord_xxx、inv_ord_xxx、merchant:mer_xxx、文案中引用等）
        result = AGGREGATE_ID_PATTERN.sub(
            lambda m: self._alloc(m.group(1).upper(), f"{m.group(1)}_{m.group(2)}"),
            text,
        )

        # 7. 模拟微信支付/退款/发货同步/电子面单流水号替换
        result = SIMULATED_TX_PATTERN.sub(lambda m: self._alloc("SIMULATED_TX", m.group(0)), result)
        result = SIMULATED_REFUND_PATTERN.sub(
            lambda m: self._alloc("SIMULATED_REFUND", m.group(0)), result
        )
        result = SIMULATED_OUT_TRADE_PATTERN.sub(
            lambda m: self._alloc("SIMULATED_OUT_TRADE", m.group(0)), result
        )
        result = SIM_WXS_PATTERN.sub(lambda m: self._alloc("SIM_WXS", m.group(0)), result)
        result = SIM_WAYBILL_PATTERN.sub(lambda m: self._alloc("SIM_WAYBILL", m.group(0)), result)

        # 8. 独立 32 位十六进制随机号（如 providerTradeNo/outTradeNo 落在通用字段时）
        if field_name in {"providerTradeNo", "providerRefundNo", "externalReference"} and HEX32_FULL_PATTERN.match(
            result
        ):
            return self._alloc("HEX32", result)

        # 9. ISO-8601 时间戳统一归一化
        result = ISO_TIMESTAMP_PATTERN.sub("<TIMESTAMP>", result)
        return result
