package com.yifulu.market.domain.trade.model.aggregate;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.FreightMode;
import com.yifulu.market.domain.trade.model.valobj.FreightSettlement;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.trade.model.valobj.PurchasePurpose;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
/** 一单一商家一场景，付款/履约/售后用独立事实表达。交易状态不承载所有枚举组合。 */
@AggregateCode("TradeOrder")
public record TradeOrder(String id, long version, String ownerId, String merchantId, String scene,
        List<OrderLine> lines,
        long goodsCents, long freightCents, long totalCents, Delivery delivery, String payeeRef,
        String state, String paymentState, Map<String, Integer> shipped, Map<String, Integer> received,
        RefundBudget refundBudget, Instant createdAt, Instant expiresAt, String sellerType,
        String freightMode, String freightSettlement, String freightNote,
        String purchasePurpose, String disclosureAckDigest, Instant disclosureAckAt,
        MerchantTaxPolicy taxPolicySnapshot,
        String previewId) implements Aggregate {
    private static final Set<String> VALID_ORDER_FREIGHT_MODES = Set.of(
            FreightMode.FIXED.name(),
            FreightMode.FREE.name(),
            FreightMode.PER_UNIT.name(),
            FreightMode.BY_WEIGHT.name(),
            FreightMode.FREIGHT_COLLECT.name(),
            FreightMode.NEGOTIATED_FREIGHT.name(),
            "PICKUP_FREE",
            "MIXED");

    public TradeOrder {
        lines = List.copyOf(lines);
        require(!lines.isEmpty() && lines.size() <= 50, TradeErrorCode.INVALID_ORDER_LINES);
        require(lines.stream().map(OrderLine::lineId).distinct().count() == lines.size(),
                TradeErrorCode.DUPLICATE_ORDER_LINE);
        Checks.amount(goodsCents);
        Checks.amount(freightCents);
        Checks.amount(totalCents);
        require(lines.stream().mapToLong(OrderLine::goodsCents).reduce(0L, Checks::addAmount) == goodsCents,
                TradeErrorCode.ORDER_AMOUNT_MISMATCH);
        require(Checks.addAmount(goodsCents, freightCents) == totalCents, TradeErrorCode.ORDER_AMOUNT_MISMATCH);
        MarketScene.parse(scene);
        state = TradeOrderState.parse(state).name();
        paymentState = OrderPaymentState.parse(paymentState).name();
        sellerType = sellerType == null ? "" : sellerType.strip();
        freightMode = freightMode == null || freightMode.isBlank() ? FreightMode.FIXED.name() : freightMode.strip();
        require(VALID_ORDER_FREIGHT_MODES.contains(freightMode), TradeErrorCode.INVALID_FREIGHT_POLICY);
        freightSettlement = freightSettlement == null || freightSettlement.isBlank()
                ? FreightSettlement.PREPAID_ONLINE.name()
                : FreightSettlement.parse(freightSettlement).name();
        freightNote = freightNote == null ? "" : freightNote.strip();
        if (!freightNote.isEmpty()) {
            Checks.text(freightNote, "FREIGHT_NOTE", 500);
        }
        purchasePurpose = PurchasePurpose.fromNullable(purchasePurpose).name();
        disclosureAckDigest = disclosureAckDigest == null ? "" : disclosureAckDigest.strip();
        if (!disclosureAckDigest.isEmpty()) {
            Checks.text(disclosureAckDigest, "DISCLOSURE_ACK_DIGEST", 128);
        }
        previewId = previewId == null || previewId.isBlank() ? null : Checks.text(previewId, "PREVIEW_ID", 80);
        shipped = Map.copyOf(shipped);
        received = Map.copyOf(received);
        Checks.notNull(refundBudget, "REFUND_BUDGET");
        for (OrderLine line : lines) {
            int shippedQuantity = shipped.getOrDefault(line.lineId(), 0);
            int receivedQuantity = received.getOrDefault(line.lineId(), 0);
            int unshippedRefundedQuantity = refundBudget.unshippedRefundedQty().getOrDefault(line.lineId(), 0);
            int inTransitRefundedQuantity = refundBudget.inTransitRefundedQty().getOrDefault(line.lineId(), 0);
            require(shippedQuantity >= 0 && unshippedRefundedQuantity >= 0 && inTransitRefundedQuantity >= 0
                    && shippedQuantity + unshippedRefundedQuantity <= line.quantity()
                    && receivedQuantity >= 0 && receivedQuantity + inTransitRefundedQuantity <= shippedQuantity,
                    SharedDomainErrorCode.FULFILLMENT_INVARIANT);
        }
        require(Checks.addAmount(refundBudget.held(), refundBudget.refunded()) <= totalCents,
                SharedDomainErrorCode.REFUND_AMOUNT_EXCEEDED);
    }
    public TradeOrder(String id, long version, String ownerId, String merchantId, String scene,
            List<OrderLine> lines,
            long goodsCents, long freightCents, long totalCents, Delivery delivery, String payeeRef,
            String state, String paymentState, Map<String, Integer> shipped, Map<String, Integer> received,
            RefundBudget refundBudget, Instant createdAt, Instant expiresAt, String sellerType,
            String freightMode, String freightSettlement, String freightNote,
            String purchasePurpose, String disclosureAckDigest, Instant disclosureAckAt,
            MerchantTaxPolicy taxPolicySnapshot) {
        this(id, version, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents, delivery, payeeRef,
                state, paymentState, shipped, received, refundBudget, createdAt, expiresAt, sellerType,
                freightMode, freightSettlement, freightNote, purchasePurpose, disclosureAckDigest, disclosureAckAt,
                taxPolicySnapshot, null);
    }
    public TradeOrder(String id, long version, String ownerId, String merchantId, String scene,
            List<OrderLine> lines,
            long goodsCents, long freightCents, long totalCents, Delivery delivery, String payeeRef,
            String state, String paymentState, Map<String, Integer> shipped, Map<String, Integer> received,
            RefundBudget refundBudget, Instant createdAt, Instant expiresAt, String sellerType,
            String freightMode, String freightSettlement, String freightNote,
            String purchasePurpose, String disclosureAckDigest, Instant disclosureAckAt) {
        this(id, version, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents, delivery, payeeRef,
                state, paymentState, shipped, received, refundBudget, createdAt, expiresAt, sellerType,
                freightMode, freightSettlement, freightNote, purchasePurpose, disclosureAckDigest, disclosureAckAt,
                null, null);
    }
    public TradeOrder(String id, long version, String ownerId, String merchantId, String scene,
            List<OrderLine> lines,
            long goodsCents, long freightCents, long totalCents, Delivery delivery, String payeeRef,
            String state, String paymentState, Map<String, Integer> shipped, Map<String, Integer> received,
            RefundBudget refundBudget, Instant createdAt, Instant expiresAt, String sellerType) {
        this(id, version, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents, delivery, payeeRef,
                state, paymentState, shipped, received, refundBudget, createdAt, expiresAt, sellerType,
                FreightMode.FIXED.name(), FreightSettlement.PREPAID_ONLINE.name(), "",
                PurchasePurpose.ENTERPRISE_PROCUREMENT.name(), "", null, null, null);
    }
    public TradeOrder(String id, long version, String ownerId, String merchantId, String scene,
            List<OrderLine> lines,
            long goodsCents, long freightCents, long totalCents, Delivery delivery, String payeeRef,
            String state, String paymentState, Map<String, Integer> shipped, Map<String, Integer> received,
            RefundBudget refundBudget, Instant createdAt, Instant expiresAt) {
        this(id, version, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents, delivery, payeeRef,
                state, paymentState, shipped, received, refundBudget, createdAt, expiresAt, "");
    }
    public MarketScene sceneEnum() {
        return MarketScene.parse(scene);
    }
    public TradeOrderState stateEnum() {
        return TradeOrderState.parse(state);
    }
    public OrderPaymentState paymentStateEnum() {
        return OrderPaymentState.parse(paymentState);
    }
    public boolean isPaid() {
        return paymentStateEnum().isPaid();
    }
    public void requirePaid() {
        require(isPaid(), TradeErrorCode.ORDER_NOT_PAID);
    }
    /** 解析订单生效的不可变卖家税票政策：优先使用下单时快照，历史 V6 前存量单按销售主体回退商家当前政策。 */
    public MerchantTaxPolicy effectiveTaxPolicy(Merchant merchant) {
        if (taxPolicySnapshot != null) {
            return taxPolicySnapshot;
        }
        boolean isSelfOperatedOrder = !sellerType.isBlank()
                ? SellerType.SELF_OPERATED.name().equals(sellerType)
                : merchant.selfOperated();
        return isSelfOperatedOrder && !merchant.selfOperated()
                ? MerchantTaxPolicy.defaultFor(SellerType.SELF_OPERATED)
                : merchant.taxPolicy();
    }
    /** 仅整单未发货且申请全量剩余未发件数退款时，才允许一并退还运费。 */
    public void requireEligibleForFreightRefund(Map<String, Integer> requestedQuantities) {
        boolean allLinesUnshipped = shipped.values().stream().allMatch(shippedQty -> shippedQty == 0);
        boolean fullRemainingRequested = requestedQuantities != null && lines.stream()
                .allMatch(orderLine -> Objects.equals(
                        requestedQuantities.getOrDefault(orderLine.lineId(), 0),
                        orderLine.quantity()
                                - refundBudget.unshippedRefundedQty().getOrDefault(orderLine.lineId(), 0)));
        require(allLinesUnshipped && fullRemainingRequested,
                TradeErrorCode.FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER);
    }
    public OrderLine line(String id) {
        return lines.stream().filter(orderLine -> orderLine.lineId().equals(id)).findFirst()
                .orElseThrow(() -> new BusinessException(TradeErrorCode.INVALID_ORDER_LINE));
    }
    private TradeOrder copy(TradeOrderState nextState, OrderPaymentState nextPaymentState,
            Map<String, Integer> nextShipped, Map<String, Integer> nextReceived, RefundBudget budget) {
        return new TradeOrder(id, version + 1, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents,
                delivery, payeeRef, nextState.name(), nextPaymentState.name(), nextShipped, nextReceived, budget,
                createdAt, expiresAt, sellerType, freightMode, freightSettlement, freightNote,
                purchasePurpose, disclosureAckDigest, disclosureAckAt, taxPolicySnapshot, previewId);
    }
    public boolean acceptsPaymentAt(Instant paidAt) {
        return stateEnum().isPayableWindow() && !paidAt.isAfter(expiresAt);
    }
    public TradeOrder paid() {
        require(stateEnum().isPayableWindow() && paymentStateEnum().isUnpaid(), TradeErrorCode.ORDER_NOT_PAYABLE);
        return copy(TradeOrderState.ACTIVE, OrderPaymentState.PAID, shipped, received, refundBudget);
    }
    public TradeOrder extendDeadline(Instant candidateExpiresAt) {
        require(stateEnum().isCancellableUnpaidWindow() && paymentStateEnum().isUnpaid(),
                TradeErrorCode.ORDER_NOT_PAYABLE);
        Checks.notNull(candidateExpiresAt, "EXPIRES_AT");
        if (!candidateExpiresAt.isAfter(expiresAt))
            return this;
        return new TradeOrder(id, version + 1, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents,
                delivery, payeeRef, state, paymentState, shipped, received, refundBudget, createdAt,
                candidateExpiresAt, sellerType, freightMode, freightSettlement, freightNote,
                purchasePurpose, disclosureAckDigest, disclosureAckAt, taxPolicySnapshot, previewId);
    }
    public TradeOrder updateShippingAddress(String nextReceiver, String nextPhone, String nextAddress) {
        require(delivery.method() == com.yifulu.market.domain.shared.model.valobj.DeliveryMethod.SHIP,
                TradeErrorCode.DELIVERY_NOT_SUPPORTED);
        require(shipped.values().stream().allMatch(q -> q == 0), TradeErrorCode.INVALID_ORDER_STATE);
        TradeOrderState current = stateEnum();
        require(current == TradeOrderState.PENDING_PAYMENT
                || current == TradeOrderState.AWAITING_FREIGHT_QUOTE
                || current == TradeOrderState.AWAITING_FREIGHT_CONFIRM
                || current == TradeOrderState.ACTIVE, TradeErrorCode.INVALID_ORDER_STATE);
        String resolvedPhone = (nextPhone == null || nextPhone.isBlank()) ? delivery.phone() : nextPhone;
        Delivery nextDelivery = new Delivery(
                delivery.method(),
                Checks.text(nextReceiver, "RECEIVER", 80),
                Checks.text(resolvedPhone, "PHONE", 40),
                Checks.text(nextAddress, "ADDRESS", 500));
        return new TradeOrder(id, version + 1, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents,
                nextDelivery, payeeRef, state, paymentState, shipped, received, refundBudget, createdAt,
                expiresAt, sellerType, freightMode, freightSettlement, freightNote,
                purchasePurpose, disclosureAckDigest, disclosureAckAt, taxPolicySnapshot, previewId);
    }
    public TradeOrder withFreightNote(String newFreightNote) {
        return new TradeOrder(id, version, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents,
                delivery, payeeRef, state, paymentState, shipped, received, refundBudget, createdAt,
                expiresAt, sellerType, freightMode, freightSettlement, newFreightNote,
                purchasePurpose, disclosureAckDigest, disclosureAckAt, taxPolicySnapshot, previewId);
    }
    public TradeOrder quoteFreight(long quotedFreightCents, String nextFreightNote, Instant candidateExpiresAt) {
        TradeOrderState current = stateEnum();
        require((current == TradeOrderState.AWAITING_FREIGHT_QUOTE
                || current == TradeOrderState.AWAITING_FREIGHT_CONFIRM)
                && paymentStateEnum().isUnpaid(), TradeErrorCode.ORDER_FREIGHT_NOT_QUOTABLE);
        Checks.amount(quotedFreightCents);
        Checks.notNull(candidateExpiresAt, "EXPIRES_AT");
        long nextTotalCents = Checks.addAmount(goodsCents, quotedFreightCents);
        String resolvedNote = nextFreightNote == null || nextFreightNote.isBlank()
                ? freightNote
                : Checks.text(nextFreightNote, "FREIGHT_NOTE", 500);
        Instant resolvedExpiresAt = candidateExpiresAt.isAfter(expiresAt) ? candidateExpiresAt : expiresAt;
        return new TradeOrder(id, version + 1, ownerId, merchantId, scene, lines, goodsCents, quotedFreightCents,
                nextTotalCents, delivery, payeeRef, TradeOrderState.AWAITING_FREIGHT_CONFIRM.name(), paymentState,
                shipped, received, refundBudget, createdAt, resolvedExpiresAt, sellerType,
                freightMode, freightSettlement, resolvedNote,
                purchasePurpose, disclosureAckDigest, disclosureAckAt, taxPolicySnapshot, previewId);
    }
    public TradeOrder confirmFreight(Instant candidateExpiresAt) {
        require(stateEnum() == TradeOrderState.AWAITING_FREIGHT_CONFIRM && paymentStateEnum().isUnpaid(),
                TradeErrorCode.ORDER_FREIGHT_NOT_CONFIRMABLE);
        Checks.notNull(candidateExpiresAt, "EXPIRES_AT");
        Instant resolvedExpiresAt = candidateExpiresAt.isAfter(expiresAt) ? candidateExpiresAt : expiresAt;
        return new TradeOrder(id, version + 1, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents,
                delivery, payeeRef, TradeOrderState.PENDING_PAYMENT.name(), paymentState,
                shipped, received, refundBudget, createdAt, resolvedExpiresAt, sellerType,
                freightMode, freightSettlement, freightNote,
                purchasePurpose, disclosureAckDigest, disclosureAckAt, taxPolicySnapshot, previewId);
    }
    public TradeOrder paymentException() {
        require(!isPaid(), TradeErrorCode.ORDER_ALREADY_PAID);
        return copy(TradeOrderState.PAYMENT_EXCEPTION, OrderPaymentState.CAPTURED_EXCEPTION, shipped, received,
                refundBudget);
    }
    public TradeOrder closing() {
        require(stateEnum() == TradeOrderState.PENDING_PAYMENT, TradeErrorCode.ORDER_NOT_CANCELLABLE);
        return copy(TradeOrderState.CLOSING, paymentStateEnum(), shipped, received, refundBudget);
    }
    public TradeOrder cancel() {
        require(stateEnum().isCancellableUnpaidWindow() && paymentStateEnum().isUnpaid(),
                TradeErrorCode.ORDER_NOT_CANCELLABLE);
        return copy(TradeOrderState.CANCELLED, paymentStateEnum(), shipped, received, refundBudget);
    }
    public int shippableQuantity(String lineId) {
        return Math.max(0, line(lineId).quantity() - shipped.getOrDefault(lineId, 0)
                - refundBudget.unshippedRefundedQty().getOrDefault(lineId, 0)
                - refundBudget.frozenAt(lineId, RefundBudget.UNSHIPPED));
    }
    /** The parcel's own outstanding quantity excludes receipts and refunds already attributed to it. */
    public int receivableQuantity(String lineId, String shipmentId, int parcelOutstanding) {
        int outstanding = shipped.getOrDefault(lineId, 0) - received.getOrDefault(lineId, 0)
                - refundBudget.inTransitRefundedQty().getOrDefault(lineId, 0);
        return Math.max(0, Math.min(outstanding, parcelOutstanding - refundBudget.frozenAt(lineId, shipmentId)));
    }
    public TradeOrder ship(Map<String, Integer> quantities) {
        require(stateEnum().isActive() && isPaid(), TradeErrorCode.ORDER_NOT_FULFILLABLE);
        require(refundBudget.held() == 0, TradeErrorCode.AFTERSALES_BLOCKS_NEW_SHIPMENT);
        require(quantities != null && !quantities.isEmpty(), SharedDomainErrorCode.EMPTY_SHIPMENT);
        var next = new TreeMap<>(shipped);
        quantities.forEach((id, qty) -> {
            require(id != null, TradeErrorCode.INVALID_ORDER_LINE);
            Checks.qty(qty);
            require(qty <= shippableQuantity(id), TradeErrorCode.OVERSHIP);
            int total = Math.addExact(next.getOrDefault(id, 0), qty);
            next.put(id, total);
        });
        return copy(stateEnum(), paymentStateEnum(), next, received, refundBudget);
    }
    public TradeOrder receiveDelta(Map<String, Integer> delta) {
        require(delta != null, TradeErrorCode.NEGATIVE_RECEIPT_DELTA);
        require(refundBudget.pendingAttribution().isEmpty() || delta.entrySet().stream()
                .noneMatch(entry -> entry.getKey() != null && entry.getValue() != null && entry.getValue() > 0
                        && refundBudget.pendingQuantity(entry.getKey()) > 0),
                TradeErrorCode.HISTORICAL_REFUND_SOURCE_REQUIRED);
        return receiveChecked(delta);
    }
    public TradeOrder receiveDelta(Map<String, Integer> delta, String parcelId, Map<String, Integer> quantities,
            Map<String, Integer> priorReceived, Map<String, Integer> parcelRefunds) {
        require(delta != null, TradeErrorCode.NEGATIVE_RECEIPT_DELTA);
        delta.forEach((line, count) -> {
            require(line != null, TradeErrorCode.INVALID_ORDER_LINE);
            int shippedQty = quantities == null ? 0 : quantities.getOrDefault(line, 0);
            int receivedQty = priorReceived == null ? 0 : priorReceived.getOrDefault(line, 0);
            int refundedQty = parcelRefunds == null ? 0 : parcelRefunds.getOrDefault(line, 0);
            int outstanding = shippedQty - receivedQty - refundedQty;
            require(count != null && count <= receivableQuantity(line, parcelId, outstanding),
                    SharedDomainErrorCode.OVER_RECEIPT);
        });
        return receiveChecked(delta);
    }
    private TradeOrder receiveChecked(Map<String, Integer> delta) {
        require(stateEnum().isActive(), TradeErrorCode.ORDER_NOT_ACTIVE);
        requirePaid();
        require(refundBudget.held() == 0, TradeErrorCode.AFTERSALES_BLOCKS_RECEIPT);
        require(delta != null, TradeErrorCode.NEGATIVE_RECEIPT_DELTA);
        var next = new TreeMap<>(received);
        delta.forEach((id, qty) -> {
            require(id != null, TradeErrorCode.INVALID_ORDER_LINE);
            require(qty != null && qty >= 0, TradeErrorCode.NEGATIVE_RECEIPT_DELTA);
            line(id);
            int total = Math.addExact(next.getOrDefault(id, 0), qty);
            int maxReceivable = shipped.getOrDefault(id, 0) - refundBudget.inTransitRefundedQty().getOrDefault(id, 0);
            require(total <= maxReceivable, SharedDomainErrorCode.OVER_RECEIPT);
            next.put(id, total);
        });
        boolean complete = refundBudget.pendingAttribution().isEmpty() && lines.stream()
                .allMatch(orderLine -> next.getOrDefault(orderLine.lineId(), 0)
                        + refundBudget.unshippedRefundedQty().getOrDefault(orderLine.lineId(), 0)
                        + refundBudget.inTransitRefundedQty().getOrDefault(orderLine.lineId(), 0) >= orderLine
                                .quantity());
        return copy(complete ? TradeOrderState.COMPLETED : stateEnum(), paymentStateEnum(), shipped, next,
                refundBudget);
    }
    public TradeOrder budget(RefundBudget budget) {
        return applyRefund(budget, Map.of());
    }
    public TradeOrder applyRefund(RefundBudget budget, Map<String, Integer> cancelledReadyShipped) {
        var nextShipped = new TreeMap<>(shipped);
        if (cancelledReadyShipped != null) {
            cancelledReadyShipped.forEach((id, cut) -> {
                if (cut != null && cut > 0) {
                    line(id);
                    int updated = nextShipped.getOrDefault(id, 0) - cut;
                    require(updated >= received.getOrDefault(id, 0)
                            + budget.inTransitRefundedQty().getOrDefault(id, 0),
                            SharedDomainErrorCode.FULFILLMENT_INVARIANT);
                    if (updated == 0)
                        nextShipped.remove(id);
                    else
                        nextShipped.put(id, updated);
                }
            });
        }
        boolean settled = budget.pendingAttribution().isEmpty() && budget.held() == 0
                && lines.stream().allMatch(orderLine -> received.getOrDefault(orderLine.lineId(), 0)
                        + budget.unshippedRefundedQty().getOrDefault(orderLine.lineId(), 0)
                        + budget.inTransitRefundedQty().getOrDefault(orderLine.lineId(), 0) >= orderLine.quantity());
        TradeOrderState nextState = budget.pendingAttribution().isEmpty() && budget.refunded() == totalCents
                ? TradeOrderState.CLOSED
                : (settled && stateEnum().isActive() ? TradeOrderState.COMPLETED : stateEnum());
        return copy(nextState, paymentStateEnum(), nextShipped, received, budget);
    }
    public TradeOrder exceptionRefunded(RefundBudget budget) {
        require(stateEnum().isPaymentException() && budget.refunded() == totalCents && budget.held() == 0,
                TradeErrorCode.EXCEPTION_REFUND_INCOMPLETE);
        return copy(TradeOrderState.CANCELLED, OrderPaymentState.REFUNDED_EXCEPTION, shipped, received, budget);
    }
    public String fulfillmentState() {
        long shippedQuantity = shipped.values().stream().mapToLong(Integer::longValue).sum();
        if (shippedQuantity == 0)
            return "NOT_SHIPPED";
        long targetQuantity = lines.stream().mapToLong(line -> line.quantity()
                - refundBudget.unshippedRefundedQty().getOrDefault(line.lineId(), 0)).sum();
        if (shippedQuantity < targetQuantity)
            return "PARTIALLY_SHIPPED";
        long receivedQuantity = received.values().stream().mapToLong(Integer::longValue).sum();
        long refundedInTransit = refundBudget.inTransitRefundedQty().values().stream().mapToLong(Integer::longValue)
                .sum();
        return receivedQuantity > 0 && receivedQuantity + refundedInTransit == targetQuantity ? "RECEIVED" : "SHIPPED";
    }
    /** 自提单超期自动关闭时释放未核销备货配额，维持订单 shipped/received 数量守恒。 */
    public TradeOrder releaseExpiredPickup(Map<String, Integer> releasedQuantities) {
        require(stateEnum().isActive() && isPaid(), TradeErrorCode.ORDER_NOT_ACTIVE);
        require(refundBudget.held() == 0, TradeErrorCode.AFTERSALES_BLOCKS_NEW_SHIPMENT);
        if (releasedQuantities == null || releasedQuantities.isEmpty()) {
            return this;
        }
        var nextShipped = new TreeMap<>(shipped);
        boolean changed = false;
        for (var entry : releasedQuantities.entrySet()) {
            Integer cut = entry.getValue();
            if (cut == null || cut <= 0) {
                continue;
            }
            String lineId = entry.getKey();
            line(lineId);
            int updated = nextShipped.getOrDefault(lineId, 0) - cut;
            require(updated >= received.getOrDefault(lineId, 0)
                    + refundBudget.inTransitRefundedQty().getOrDefault(lineId, 0),
                    SharedDomainErrorCode.FULFILLMENT_INVARIANT);
            if (updated == 0) {
                nextShipped.remove(lineId);
            } else {
                nextShipped.put(lineId, updated);
            }
            changed = true;
        }
        if (!changed) {
            return this;
        }
        return copy(stateEnum(), paymentStateEnum(), nextShipped, received, refundBudget);
    }
}
