package com.yifulu.market.domain.fulfillment.model.aggregate;

import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentDispatchState;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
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
        Instant createdAt, Map<String, Integer> refunded) implements Aggregate {
    public FulfillmentDispatch(String id, long version, String merchantId, String orderId, String supplierId,
            String scene, List<DispatchLine> lines, String receiver, String phone, String address,
            Map<String, Integer> shipped, String state, Instant createdAt) {
        this(id, version, merchantId, orderId, supplierId, scene, lines, receiver, phone, address, shipped, state,
                createdAt, Map.of());
    }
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
        require(!lines.isEmpty() && lines.size() <= 50, FulfillmentErrorCode.INVALID_DISPATCH_LINES);
        require(lines.stream().map(DispatchLine::lineId).distinct().count() == lines.size(),
                FulfillmentErrorCode.DUPLICATE_DISPATCH_LINE);
        Checks.text(receiver, "RECEIVER", 80);
        Checks.text(phone, "PHONE", 40);
        Checks.text(address, "ADDRESS", 500);
        shipped = shipped == null ? Map.of() : Map.copyOf(shipped);
        refunded = refunded == null ? Map.of() : Map.copyOf(refunded);
        state = FulfillmentDispatchState.parse(state).name();
        for (var line : lines) {
            int s = shipped.getOrDefault(line.lineId(), 0);
            int cancelled = refunded.getOrDefault(line.lineId(), 0);
            require(s >= 0 && cancelled >= 0 && s <= line.quantity() - cancelled,
                    FulfillmentErrorCode.DISPATCH_FULFILLMENT_INVARIANT);
        }
        Checks.notNull(createdAt, "CREATED_AT");
    }

    public FulfillmentDispatchState stateEnum() {
        return FulfillmentDispatchState.parse(state);
    }

    public boolean isShippable() {
        return stateEnum().isShippable();
    }

    public boolean isTerminal() {
        return stateEnum().isTerminal();
    }

    @Override
    public String ownerId() {
        return supplierId;
    }

    public DispatchLine line(String lineId) {
        return lines.stream().filter(l -> l.lineId().equals(lineId)).findFirst()
                .orElseThrow(() -> new BusinessException(FulfillmentErrorCode.INVALID_SHIPMENT_LINE));
    }

    public FulfillmentDispatch recordShipped(Map<String, Integer> delta) {
        return recordShipped(delta, refunded);
    }

    public FulfillmentDispatch recordShipped(Map<String, Integer> delta, Map<String, Integer> refundedQty) {
        require(isShippable(), FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE);
        require(delta != null && !delta.isEmpty(), SharedDomainErrorCode.EMPTY_SHIPMENT);
        var lineRefunds = refundsForDispatch(refundedQty);
        var next = new TreeMap<>(shipped);
        for (var e : delta.entrySet()) {
            var line = line(e.getKey());
            Checks.qty(e.getValue());
            int total = next.getOrDefault(line.lineId(), 0) + e.getValue();
            require(total <= line.quantity() - lineRefunds.getOrDefault(line.lineId(), 0),
                    FulfillmentErrorCode.SHIP_EXCEEDS_DISPATCH);
            next.put(line.lineId(), total);
        }
        boolean done = lines.stream()
                .allMatch(l -> next.getOrDefault(l.lineId(), 0) + lineRefunds.getOrDefault(l.lineId(), 0) >= l
                        .quantity());
        FulfillmentDispatchState nextState = done
                ? FulfillmentDispatchState.SHIPPED
                : FulfillmentDispatchState.PARTIALLY_SHIPPED;
        return new FulfillmentDispatch(id, version + 1, merchantId, orderId, supplierId, scene,
                lines, receiver, phone, address, next, nextState.name(), createdAt, lineRefunds);
    }

    /** 当订单退款确认导致该派单剩余待发数量归零时，未发货派单转为 CANCELLED，已部分发货派单转为 SHIPPED。 */
    public FulfillmentDispatch syncWithRefunded(Map<String, Integer> refundedQty) {
        if (!isShippable())
            return this;
        var lineRefunds = refundsForDispatch(refundedQty);
        boolean noRemaining = lines.stream()
                .allMatch(l -> shipped.getOrDefault(l.lineId(), 0) + lineRefunds.getOrDefault(l.lineId(), 0) >= l
                        .quantity());
        if (!noRemaining && refunded.equals(lineRefunds))
            return this;
        boolean anyShipped = shipped.values().stream().anyMatch(q -> q > 0);
        FulfillmentDispatchState nextState = noRemaining
                ? (anyShipped ? FulfillmentDispatchState.SHIPPED : FulfillmentDispatchState.CANCELLED)
                : stateEnum();
        return new FulfillmentDispatch(id, version + 1, merchantId, orderId, supplierId, scene,
                lines, receiver, phone, address, shipped, nextState.name(), createdAt, lineRefunds);
    }
    private Map<String, Integer> refundsForDispatch(Map<String, Integer> orderRefunds) {
        var quantities = new TreeMap<>(refunded);
        for (var line : lines) {
            int quantity = orderRefunds == null ? 0 : orderRefunds.getOrDefault(line.lineId(), 0);
            if (quantity > 0)
                quantities.merge(line.lineId(), quantity, Math::max);
        }
        return quantities;
    }

    /** 旧派单快照未记录逐行退款；读取时补齐本派单已确认的未发退款，保留持久化版本。 */
    public FulfillmentDispatch withRefundsForRead(Map<String, Integer> unshippedRefunds) {
        var lineRefunds = refundsForDispatch(unshippedRefunds);
        if (refunded.equals(lineRefunds))
            return this;
        return new FulfillmentDispatch(id, version, merchantId, orderId, supplierId, scene,
                lines, receiver, phone, address, shipped, state, createdAt, lineRefunds);
    }

    /** 未发货派单改址同步（仅 PENDING 且零已发时允许修改收货人/电话/地址）。 */
    public FulfillmentDispatch updateShippingAddress(String nextReceiver, String nextPhone, String nextAddress) {
        boolean anyShipped = shipped.values().stream().anyMatch(q -> q != null && q > 0);
        require(stateEnum() == FulfillmentDispatchState.PENDING && !anyShipped,
                FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE);
        String normalizedReceiver = Checks.text(nextReceiver, "RECEIVER", 80);
        String normalizedPhone = Checks.text(nextPhone, "PHONE", 40);
        String normalizedAddress = Checks.text(nextAddress, "ADDRESS", 500);
        return new FulfillmentDispatch(id, version + 1, merchantId, orderId, supplierId, scene,
                lines, normalizedReceiver, normalizedPhone, normalizedAddress, shipped, state, createdAt, refunded);
    }

    /** 供应商视图脱敏：隐藏内部采购结算成本，保留商品明细与收货信息。 */
    public FulfillmentDispatch forSupplierView() {
        return new FulfillmentDispatch(id, version, merchantId, orderId, supplierId, scene,
                lines.stream().map(DispatchLine::withoutCost).toList(),
                receiver, phone, address, shipped, state, createdAt, refunded);
    }
}
