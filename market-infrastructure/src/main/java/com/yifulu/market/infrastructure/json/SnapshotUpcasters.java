package com.yifulu.market.infrastructure.json;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.UnaryOperator;

/**
 * 领域聚合与嵌套值对象的历史快照演进注册表（Upcaster）。
 * 替代在通用 JSON 解析器内散落硬编码 if-else，统一管理字段改名与结构升版。
 */
public final class SnapshotUpcasters {
    private final Map<Class<?>, List<UnaryOperator<Map<String, Object>>>> rules;

    private SnapshotUpcasters(Map<Class<?>, List<UnaryOperator<Map<String, Object>>>> rules) {
        var copy = new LinkedHashMap<Class<?>, List<UnaryOperator<Map<String, Object>>>>();
        rules.forEach((k, v) -> copy.put(k, List.copyOf(v)));
        this.rules = Collections.unmodifiableMap(copy);
    }

    public static SnapshotUpcasters defaults() {
        return builder()
                .register(Cart.Item.class, renameField("offerId", "listingId"))
                .register(CheckoutQuote.class, defaultField("fromCart", Boolean.FALSE))
                .register(CheckoutQuote.class, defaultField("sellerType", ""))
                .register(TradeOrder.class, defaultField("sellerType", ""))
                .register(WholesaleOffer.class, clearWarehouseResiduals())
                .register(ClearanceLot.class, clearWarehouseResiduals())
                .register(InventoryItem.class, defaultField("refundRestockQuota", Integer.valueOf(0)))
                .register(InventoryItem.class, map -> {
                    if (Boolean.FALSE.equals(map.get("replenishable"))
                            && (!map.containsKey("legacySnapshot") || !map.containsKey("frozenLegacyRestockQuota"))) {
                        map.put("legacySnapshot", true);
                    }
                    if (!map.containsKey("frozenLegacyRestockQuota")
                            && Boolean.FALSE.equals(map.get("replenishable"))) {
                        map.put("frozenLegacyRestockQuota", map.get("refundRestockQuota"));
                        map.put("refundRestockQuota", 0);
                    }
                    return map;
                })
                .register(AfterSalesCase.class, map -> {
                    // Only the old writer confirmed these refunds under the blanket allowance policy.
                    if (!map.containsKey("legacyRestockSource")) {
                        map.put("legacyRestockSource",
                                !map.containsKey("refundTarget") && "REFUNDED".equals(map.get("state")));
                    }
                    return map;
                })
                .register(RefundBudget.class, defaultField("unshippedRefundedQty", Map.of()))
                .register(RefundBudget.class, defaultField("inTransitRefundedQty", Map.of()))
                .register(OrderLine.class, defaultField("supplierCostCents", null))
                .register(RefundOrder.class, defaultField("requestedBy", ""))
                .register(RefundOrder.class, defaultField("settlementChannel", ""))
                .register(RefundOrder.class, defaultField("providerStatus", ""))
                .register(RefundOrder.class, map -> {
                    if (map.get("providerRefundedAt") != null) {
                        return map;
                    }
                    Object fallback = "SUCCEEDED".equals(map.get("state")) ? map.get("confirmedAt") : null;
                    if (fallback == null && map.containsKey("providerRefundedAt")) {
                        return map;
                    }
                    var migrated = new LinkedHashMap<>(map);
                    migrated.put("providerRefundedAt", fallback);
                    return migrated;
                })
                .register(PaymentOrder.class, defaultField("voucherDeadlineAt", null))
                .register(PaymentOrder.class, defaultField("verificationDeadlineAt", null))
                .register(PaymentOrder.class, defaultField("prepayRequestedAt", null))
                .register(PaymentOrder.class, defaultField("payerOpenId", ""))
                .register(WechatShippingSync.class, defaultField("payerOpenId", ""))
                .register(Reconciliation.class, map -> {
                    if (map.containsKey("comparedPayments") && map.get("comparedPayments") != null) {
                        return map;
                    }
                    int fallback = map.get("comparedRows") instanceof Number n ? n.intValue() : 0;
                    var migrated = new LinkedHashMap<>(map);
                    migrated.put("comparedPayments", Integer.valueOf(fallback));
                    return migrated;
                })
                .register(Reconciliation.class, defaultField("comparedRefunds", Integer.valueOf(0)))
                .register(Reconciliation.class, map -> {
                    Object currentStatus = map.get("status");
                    if (currentStatus instanceof String s && !s.isBlank()) {
                        return map;
                    }
                    boolean hasMismatches = map.get("mismatches") instanceof List<?> list && !list.isEmpty();
                    var migrated = new LinkedHashMap<>(map);
                    migrated.put("status", hasMismatches ? "MISMATCH_DETECTED" : "MATCHED");
                    return migrated;
                })
                .build();
    }

    public static Builder builder() {
        return new Builder();
    }

    static Object historicalReceipt(Class<?> type, Object result) {
        if (type == InventoryItem.class && result instanceof Map<?, ?> item
                && !item.containsKey("frozenLegacyRestockQuota")) {
            // The freeze governs current stock. At the time of this receipt no allowance was frozen.
            Map<Object, Object> historical = new LinkedHashMap<>(item);
            historical.put("frozenLegacyRestockQuota", 0);
            return historical;
        }
        return result;
    }

    public Builder toBuilder() {
        var b = new Builder();
        rules.forEach((type, list) -> list.forEach(op -> b.register(type, op)));
        return b;
    }

    public Map<String, Object> apply(Class<?> targetType, Map<String, Object> raw) {
        var ops = rules.get(targetType);
        if (ops == null || ops.isEmpty()) {
            return raw;
        }
        Map<String, Object> current = new LinkedHashMap<>(raw);
        for (var op : ops) {
            current = new LinkedHashMap<>(Objects.requireNonNull(op.apply(current), "upcaster result"));
        }
        return current;
    }

    public static UnaryOperator<Map<String, Object>> renameField(String oldName, String newName) {
        return map -> {
            if (!map.containsKey(oldName)) {
                return map;
            }
            var migrated = new LinkedHashMap<String, Object>();
            map.forEach((k, v) -> {
                if (k.equals(oldName)) {
                    if (!map.containsKey(newName)) {
                        migrated.put(newName, v);
                    }
                } else {
                    migrated.put(k, v);
                }
            });
            return migrated;
        };
    }

    public static UnaryOperator<Map<String, Object>> defaultField(String fieldName, Object defaultValue) {
        return map -> {
            if (map.containsKey(fieldName) && map.get(fieldName) != null) {
                return map;
            }
            var migrated = new LinkedHashMap<>(map);
            migrated.put(fieldName, defaultValue);
            return migrated;
        };
    }

    private static UnaryOperator<Map<String, Object>> clearWarehouseResiduals() {
        return map -> {
            Object rawMode = map.get("fulfillmentMode");
            boolean isWarehouse = rawMode == null || "COMPANY_WAREHOUSE".equals(String.valueOf(rawMode));
            Object rawSupplier = map.get("supplierId");
            boolean emptySupplier = rawSupplier == null || String.valueOf(rawSupplier).isBlank();
            if (!isWarehouse || !emptySupplier) {
                return map;
            }
            Object rawSku = map.get("supplierSkuCode");
            Object rawCost = map.get("supplierCostCents");
            boolean hasResidualSku = rawSku instanceof String skuStr && !skuStr.isBlank();
            if (!hasResidualSku && rawCost == null) {
                return map;
            }
            var migrated = new LinkedHashMap<>(map);
            migrated.put("supplierSkuCode", "");
            migrated.put("supplierCostCents", null);
            return migrated;
        };
    }

    public static final class Builder {
        private final Map<Class<?>, List<UnaryOperator<Map<String, Object>>>> rules = new LinkedHashMap<>();

        public Builder register(Class<?> targetType, UnaryOperator<Map<String, Object>> upcaster) {
            Objects.requireNonNull(targetType, "targetType");
            Objects.requireNonNull(upcaster, "upcaster");
            rules.computeIfAbsent(targetType, ignored -> new ArrayList<>()).add(upcaster);
            return this;
        }

        public SnapshotUpcasters build() {
            return new SnapshotUpcasters(rules);
        }
    }
}
