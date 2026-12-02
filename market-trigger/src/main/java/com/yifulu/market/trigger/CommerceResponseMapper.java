package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.TimelineEntry;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.cart.model.aggregate.Cart.Item;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget.Allocation;
import java.util.List;

/** 进货车、议价单与售后工单响应映射。 */
final class CommerceResponseMapper {
    private CommerceResponseMapper() {
    }

    static CommandResponses.AfterSalesCase from(AfterSalesCase value) {
        if (value == null)
            return null;
        return new CommandResponses.AfterSalesCase(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.type(),
                from(value.allocation()),
                value.reason(),
                value.evidenceIds(),
                value.state(),
                value.decisionReason(),
                value.returnCarrier(),
                value.returnTracking(),
                value.createdAt(),
                value.reviewDeadline(),
                value.timeline() == null
                        ? List.of()
                        : value.timeline().stream().map(CommerceResponseMapper::from).toList(),
                value.legacyRestockSource());
    }

    static CommandResponses.TimelineEntry from(TimelineEntry value) {
        if (value == null)
            return null;
        return new CommandResponses.TimelineEntry(
                value.occurredAt(),
                value.actorId(),
                value.actorRole(),
                value.action(),
                value.targetState(),
                value.note());
    }

    static CommandResponses.Allocation from(Allocation value) {
        if (value == null)
            return null;
        return new CommandResponses.Allocation(
                value.quantities(),
                value.cents(),
                value.freightCents());
    }

    static CommandResponses.Cart from(Cart value) {
        if (value == null)
            return null;
        return new CommandResponses.Cart(
                value.id(),
                value.version(),
                value.ownerId(),
                value.items() == null
                        ? List.of()
                        : value.items().stream().map(CommerceResponseMapper::from).toList());
    }

    static CommandResponses.Item from(Item value) {
        if (value == null)
            return null;
        return new CommandResponses.Item(
                value.listingId(),
                value.merchantId(),
                value.quantity(),
                value.seenVersion(),
                value.selected());
    }

    static CommandResponses.Quotation from(Quotation value) {
        if (value == null)
            return null;
        return new CommandResponses.Quotation(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.lotId(),
                value.lotVersion(),
                value.saleMode(),
                value.quantity(),
                value.goodsTotalCents(),
                value.message(),
                value.state(),
                value.expiresAt(),
                value.orderId());
    }
}
