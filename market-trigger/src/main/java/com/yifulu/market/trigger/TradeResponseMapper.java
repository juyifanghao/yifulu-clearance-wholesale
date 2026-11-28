package com.yifulu.market.trigger;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.LinePricing;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.ReadPage;
import java.util.*;

/** 命令执行与幂等重放共用的买家交易披露边界。 */
final class TradeResponseMapper {
    private TradeResponseMapper() {
    }

    private static BuyerOrderLineResponseDTO from(OrderLine line) {
        return new BuyerOrderLineResponseDTO(
                line.lineId(),
                line.listingId(),
                line.stockId(),
                line.contentVersion(),
                line.title(),
                line.quantity(),
                line.goodsCents(),
                line.priceBasis(),
                line.disclosureSnapshot(),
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
        return new RefundBudgetResponseDTO(
                budget.heldQty(),
                budget.paidQty(),
                budget.heldCents(),
                budget.paidCents(),
                budget.freightHeld(),
                budget.freightPaid(),
                budget.unshippedRefundedQty(),
                budget.inTransitRefundedQty());
    }

    static CheckoutPreviewResponseDTO from(CheckoutQuote quote) {
        return new CheckoutPreviewResponseDTO(
                quote.id(),
                quote.version(),
                quote.ownerId(),
                quote.merchantId(),
                quote.scene(),
                quote.lines().stream().map(TradeResponseMapper::from).toList(),
                quote.pricingBreakdown().stream().map(TradeResponseMapper::from).toList(),
                from(quote.delivery()),
                quote.goodsCents(),
                quote.freightCents(),
                quote.totalCents(),
                quote.boundVersions(),
                quote.payeeRef(),
                quote.expiresAt(),
                quote.fromCart());
    }

    static TradeOrderResponseDTO from(TradeOrder order) {
        return new TradeOrderResponseDTO(
                order.id(),
                order.version(),
                order.ownerId(),
                order.merchantId(),
                order.scene(),
                order.lines().stream().map(TradeResponseMapper::from).toList(),
                order.goodsCents(),
                order.freightCents(),
                order.totalCents(),
                from(order.delivery()),
                order.payeeRef(),
                order.state(),
                order.paymentState(),
                order.shipped(),
                order.received(),
                from(order.refundBudget()),
                order.createdAt(),
                order.expiresAt());
    }
    static FinanceOrderResponseDTO forFinance(TradeOrder order) {
        return new FinanceOrderResponseDTO(
                order.id(),
                order.version(),
                order.ownerId(),
                order.merchantId(),
                order.scene(),
                order.lines().stream().map(TradeResponseMapper::financeLine).toList(),
                order.goodsCents(),
                order.freightCents(),
                order.totalCents(),
                from(order.delivery()),
                order.payeeRef(),
                order.state(),
                order.paymentState(),
                order.shipped(),
                order.received(),
                from(order.refundBudget()),
                order.createdAt(),
                order.expiresAt());
    }

    private static FinanceOrderLineResponseDTO financeLine(OrderLine line) {
        return new FinanceOrderLineResponseDTO(line.lineId(), line.listingId(), line.stockId(),
                line.contentVersion(), line.title(), line.quantity(), line.goodsCents(), line.priceBasis(),
                line.disclosureSnapshot(), line.quotationId(), line.fulfillmentMode().name(), line.supplierId(),
                line.supplierSkuCode(), line.supplierCostCents());
    }

    static ReadPage forBuyer(ReadPage page) {
        return new ReadPage(page.items().stream().map(item -> {
            if (item instanceof TradeOrder order)
                return from(order);
            if (item instanceof Map<?, ?> row && row.get("_order") instanceof TradeOrder order) {
                var projected = new LinkedHashMap<Object, Object>(row);
                projected.put("_order", from(order));
                return projected;
            }
            return item;
        }).toList(), page.nextCursor());
    }
}
