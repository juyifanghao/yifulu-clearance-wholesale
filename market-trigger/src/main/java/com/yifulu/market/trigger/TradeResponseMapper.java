package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.merchant.MerchantTaxPolicyDTO;
import com.yifulu.market.api.dto.trade.BuyerOrderLineResponseDTO;
import com.yifulu.market.api.dto.trade.CheckoutPreviewResponseDTO;
import com.yifulu.market.api.dto.trade.ClosedOrderResponseDTO;
import com.yifulu.market.api.dto.trade.DeliveryResponseDTO;
import com.yifulu.market.api.dto.trade.FinanceOrderLineResponseDTO;
import com.yifulu.market.api.dto.trade.FinanceOrderResponseDTO;
import com.yifulu.market.api.dto.trade.LinePricingResponseDTO;
import com.yifulu.market.api.dto.trade.RefundBudgetResponseDTO;
import com.yifulu.market.api.dto.trade.TradeOrderResponseDTO;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.operations.ResourceMaskingPolicy;
import com.yifulu.market.cases.trade.ClosedOrderDisclosure;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.LinePricing;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.types.Codec;
import java.util.Map;

/** 命令执行与幂等重放共用的买家交易披露边界。 */
public final class TradeResponseMapper {
    private final Codec codec;

    public TradeResponseMapper(Codec codec) {
        this.codec = codec;
    }

    private BuyerOrderLineResponseDTO from(String scene, OrderLine line) {
        return new BuyerOrderLineResponseDTO(
                line.lineId(),
                line.listingId(),
                line.stockId(),
                line.contentVersion(),
                line.title(),
                line.quantity(),
                line.goodsCents(),
                line.priceBasis(),
                HistoricalSnapshot.encodeDisclosure(codec, scene, line.disclosureSnapshot()),
                line.quotationId(),
                line.fulfillmentMode().name());
    }

    private static DeliveryResponseDTO from(Delivery delivery) {
        return new DeliveryResponseDTO(
                delivery.method().name(),
                delivery.receiver(),
                delivery.phone(),
                delivery.address(),
                delivery.pickupPointId(),
                delivery.pickupPointName(),
                delivery.pickupPointPhone(),
                delivery.pickupPointHours());
    }

    private static LinePricingResponseDTO from(LinePricing pricing) {
        return new LinePricingResponseDTO(
                pricing.lineId(),
                pricing.listingId(),
                pricing.scene(),
                pricing.ruleCode(),
                pricing.quantity(),
                pricing.minOrderQty(),
                pricing.purchaseStep(),
                pricing.matchedTierThreshold(),
                pricing.unitPriceCents(),
                pricing.goodsCents(),
                pricing.mixedGroupId(),
                pricing.waiveSkuMinimum(),
                pricing.explanation());
    }

    private static RefundBudgetResponseDTO from(RefundBudget budget) {
        var unshipped = new java.util.TreeMap<String, Integer>();
        var parcels = new java.util.TreeMap<String, Map<String, Integer>>();
        budget.pendingAttribution().values()
                .forEach(lines -> lines.forEach((line, pending) -> pending.sources().keySet().forEach(source -> {
                    if (RefundBudget.UNSHIPPED.equals(source))
                        unshipped.computeIfAbsent(line, key -> budget.frozenAt(key, source));
                    else if (!RefundBudget.RECEIVED.equals(source))
                        parcels.computeIfAbsent(source, id -> new java.util.TreeMap<>())
                                .computeIfAbsent(line, key -> budget.frozenAt(key, source));
                })));
        return new RefundBudgetResponseDTO(
                budget.heldQty(),
                budget.paidQty(),
                budget.heldCents(),
                budget.paidCents(),
                budget.freightHeld(),
                budget.freightPaid(),
                budget.unshippedRefundedQty(),
                budget.inTransitRefundedQty(), unshipped, parcels);
    }

    public CheckoutPreviewResponseDTO from(CheckoutQuote quote) {
        return new CheckoutPreviewResponseDTO(
                quote.id(),
                quote.version(),
                quote.ownerId(),
                quote.merchantId(),
                quote.scene(),
                quote.lines().stream().map(line -> from(quote.scene(), line)).toList(),
                quote.pricingBreakdown().stream().map(TradeResponseMapper::from).toList(),
                from(quote.delivery()),
                quote.goodsCents(),
                quote.freightCents(),
                quote.totalCents(),
                quote.boundVersions(),
                quote.payeeRef(),
                quote.expiresAt(),
                quote.fromCart(),
                quote.freightMode(),
                quote.freightSettlement(),
                quote.freightPendingConfirmation(),
                quote.estimatedFreightMinCents(),
                quote.estimatedFreightMaxCents(),
                quote.freightNote(),
                quote.handlingTerms(),
                quote.requiresDisclosureAck(),
                quote.disclosureSummaryDigest());
    }

    public TradeOrderResponseDTO from(TradeOrder order) {
        return from(order, from(order.delivery()));
    }

    /** 按调用者可见性投影订单命令响应：买家本人与商家订单读权限可见原手机号，其余平台角色脱敏。 */
    public TradeOrderResponseDTO fromForActor(
            ActorAuthorization authorization, ReadOnlyCaseRuntime runtime, Actor actor, TradeOrder order) {
        TradeOrder projected = runtime.readOnly(tx -> {
            if (order.ownerId().equals(actor.userId())) {
                return order;
            }
            var masking = new ResourceMaskingPolicy(authorization);
            if (masking.isMerchantOrderReader(tx, actor, order.merchantId())) {
                return order;
            }
            return masking.maskOrder(order, true, masking.canReadOrderOperations(tx, actor));
        });
        return from(projected);
    }

    private TradeOrderResponseDTO from(TradeOrder order, DeliveryResponseDTO delivery) {
        return new TradeOrderResponseDTO(
                order.id(),
                order.version(),
                order.ownerId(),
                order.merchantId(),
                order.scene(),
                order.lines().stream().map(line -> from(order.scene(), line)).toList(),
                order.goodsCents(),
                order.freightCents(),
                order.totalCents(),
                delivery,
                order.payeeRef(),
                order.state(),
                order.paymentState(),
                order.shipped(),
                order.received(),
                from(order.refundBudget()),
                order.createdAt(),
                order.expiresAt(),
                order.sellerType(),
                order.freightMode(),
                order.freightSettlement(),
                order.freightNote(),
                order.purchasePurpose(),
                order.disclosureAckDigest(),
                order.disclosureAckAt(),
                toTaxPolicyDto(order.taxPolicySnapshot()));
    }
    public FinanceOrderResponseDTO forFinance(TradeOrder order) {
        return forFinance(order, from(order.delivery()));
    }

    public ClosedOrderResponseDTO closedOrder(
            ActorAuthorization authorization, ReadOnlyCaseRuntime runtime, Actor actor, TradeOrder order) {
        var disclosure = ClosedOrderDisclosure.forReader(authorization, runtime, actor, order);
        if (disclosure == ClosedOrderDisclosure.OWNER)
            return from(order);
        var contact = order.delivery();
        String phone = contact.phone();
        String masked = phone == null || phone.length() <= 7
                ? "***"
                : phone.substring(0, 3) + "****" + phone.substring(phone.length() - 4);
        var delivery = new DeliveryResponseDTO(contact.method().name(), "", masked, "",
                contact.pickupPointId(), contact.pickupPointName(), contact.pickupPointPhone(),
                contact.pickupPointHours());
        return disclosure == ClosedOrderDisclosure.RECONCILIATION_READER
                ? forFinance(order, delivery)
                : from(order, delivery);
    }

    private FinanceOrderResponseDTO forFinance(TradeOrder order, DeliveryResponseDTO delivery) {
        return new FinanceOrderResponseDTO(
                order.id(),
                order.version(),
                order.ownerId(),
                order.merchantId(),
                order.scene(),
                order.lines().stream().map(line -> financeLine(order.scene(), line)).toList(),
                order.goodsCents(),
                order.freightCents(),
                order.totalCents(),
                delivery,
                order.payeeRef(),
                order.state(),
                order.paymentState(),
                order.shipped(),
                order.received(),
                from(order.refundBudget()),
                order.createdAt(),
                order.expiresAt(),
                order.sellerType(),
                order.freightMode(),
                order.freightSettlement(),
                order.freightNote(),
                order.purchasePurpose(),
                order.disclosureAckDigest(),
                order.disclosureAckAt(),
                toTaxPolicyDto(order.taxPolicySnapshot()));
    }

    private static MerchantTaxPolicyDTO toTaxPolicyDto(MerchantTaxPolicy policy) {
        if (policy == null) {
            return null;
        }
        return new MerchantTaxPolicyDTO(
                policy.supportedInvoiceTypes(),
                policy.priceTaxInclusive(),
                policy.freightInvoicable(),
                policy.issueLeadDays());
    }

    private FinanceOrderLineResponseDTO financeLine(String scene, OrderLine line) {
        return new FinanceOrderLineResponseDTO(line.lineId(), line.listingId(), line.stockId(),
                line.contentVersion(), line.title(), line.quantity(), line.goodsCents(), line.priceBasis(),
                HistoricalSnapshot.encodeDisclosure(codec, scene, line.disclosureSnapshot()), line.quotationId(),
                line.fulfillmentMode().name(), line.supplierId(),
                line.supplierSkuCode(), line.supplierCostCents());
    }

}
