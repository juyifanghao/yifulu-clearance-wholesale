package com.yifulu.market.domain.fulfillment.model.aggregate;

import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 供应商代发派单（按订单 + 供应商隔离拆分）。
 * 仅包含归属该供应商的商品明细和收货信息，不包含买家支付总价及其他供应商商品。
 * ownerId 复用为 supplierId，以便在聚合快照表上按 supplierId 索引查询（买家不可读取此视图）。
 */
@AggregateCode("FulfillmentDispatch")
public record FulfillmentDispatch(
        String id,
        long version,
        String merchantId,
        String orderId,
        String supplierId,
        String scene,
        List<DispatchLine> lines,
        String receiver,
        String phone,
        String address,
        Map<String, Integer> shipped,
        String state,
        Instant createdAt) implements Aggregate {
    public record DispatchLine(
            String lineId,
            String listingId,
            String title,
            String supplierSkuCode,
            int quantity,
            Long supplierCostCents) {
        public DispatchLine {
            Checks.text(lineId, "LINE", 80);
            Checks.text(listingId, "LISTING", 80);
            Checks.text(title, "TITLE", 160);
            supplierSkuCode = supplierSkuCode == null ? "" : supplierSkuCode.strip();
            if (!supplierSkuCode.isEmpty())
                Checks.text(supplierSkuCode, "SUPPLIER_SKU_CODE", 80);
            Checks.qty(quantity);
            if (supplierCostCents != null)
                Checks.amount(supplierCostCents);
        }

        public DispatchLine withoutCost() {
            return new DispatchLine(lineId, listingId, title, supplierSkuCode, quantity, null);
        }
    }

    public FulfillmentDispatch {
        Checks.text(id, "DISPATCH_ID", 80);
        Checks.text(merchantId, "MERCHANT", 80);
        Checks.text(orderId, "ORDER_ID", 80);
        Checks.text(supplierId, "SUPPLIER_ID", 80);
        MarketScene.parse(scene);
        lines = List.copyOf(lines);
        require(!lines.isEmpty() && lines.size() <= 50, "INVALID_DISPATCH_LINES");
        require(lines.stream().map(DispatchLine::lineId).distinct().count() == lines.size(), "DUPLICATE_DISPATCH_LINE");
        Checks.text(receiver, "RECEIVER", 80);
        Checks.text(phone, "PHONE", 40);
        Checks.text(address, "ADDRESS", 500);
        shipped = shipped == null ? Map.of() : Map.copyOf(shipped);
        require(Set.of("PENDING", "PARTIALLY_SHIPPED", "SHIPPED", "CANCELLED").contains(state),
                "INVALID_DISPATCH_STATE");
        for (var line : lines) {
            int s = shipped.getOrDefault(line.lineId(), 0);
            require(s >= 0 && s <= line.quantity(), "DISPATCH_FULFILLMENT_INVARIANT");
        }
        Checks.notNull(createdAt, "CREATED_AT");
    }

    @Override
    public String ownerId() {
        return supplierId;
    }

    public DispatchLine line(String lineId) {
        return lines.stream().filter(l -> l.lineId().equals(lineId)).findFirst()
                .orElseThrow(() -> new com.yifulu.market.types.BusinessException("DISPATCH_LINE_NOT_FOUND"));
    }

    public FulfillmentDispatch recordShipped(Map<String, Integer> delta) {
        return recordShipped(delta, Map.of());
    }

    public FulfillmentDispatch recordShipped(Map<String, Integer> delta, Map<String, Integer> refundedQty) {
        require(state.equals("PENDING") || state.equals("PARTIALLY_SHIPPED"), "DISPATCH_NOT_SHIPPABLE");
        require(delta != null && !delta.isEmpty(), "EMPTY_SHIPMENT");
        Map<String, Integer> refunded = refundedQty == null ? Map.of() : refundedQty;
        var next = new TreeMap<>(shipped);
        for (var e : delta.entrySet()) {
            var line = line(e.getKey());
            Checks.qty(e.getValue());
            int total = next.getOrDefault(line.lineId(), 0) + e.getValue();
            require(total <= line.quantity() - refunded.getOrDefault(line.lineId(), 0), "SHIP_EXCEEDS_DISPATCH");
            next.put(line.lineId(), total);
        }
        boolean done = lines.stream()
                .allMatch(l -> next.getOrDefault(l.lineId(), 0) + refunded.getOrDefault(l.lineId(), 0) >= l.quantity());
        return new FulfillmentDispatch(id, version + 1, merchantId, orderId, supplierId, scene,
                lines, receiver, phone, address, next, done ? "SHIPPED" : "PARTIALLY_SHIPPED", createdAt);
    }

    /** 当订单退款确认导致该派单剩余待发数量归零时，未发货派单转为 CANCELLED，已部分发货派单转为 SHIPPED。 */
    public FulfillmentDispatch syncWithRefunded(Map<String, Integer> refundedQty) {
        if (!state.equals("PENDING") && !state.equals("PARTIALLY_SHIPPED"))
            return this;
        Map<String, Integer> refunded = refundedQty == null ? Map.of() : refundedQty;
        boolean noRemaining = lines.stream()
                .allMatch(l -> shipped.getOrDefault(l.lineId(), 0) + refunded.getOrDefault(l.lineId(), 0) >= l
                        .quantity());
        if (!noRemaining)
            return this;
        boolean anyShipped = shipped.values().stream().anyMatch(q -> q > 0);
        return new FulfillmentDispatch(id, version + 1, merchantId, orderId, supplierId, scene,
                lines, receiver, phone, address, shipped, anyShipped ? "SHIPPED" : "CANCELLED", createdAt);
    }

    /** 供应商视图脱敏：隐藏内部采购结算成本，保留商品明细与收货信息。 */
    public FulfillmentDispatch forSupplierView() {
        return new FulfillmentDispatch(id, version, merchantId, orderId, supplierId, scene,
                lines.stream().map(DispatchLine::withoutCost).toList(),
                receiver, phone, address, shipped, state, createdAt);
    }
}
