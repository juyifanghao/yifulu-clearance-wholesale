package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.aftersales.AfterSalesCaseResponseDTO;
import com.yifulu.market.api.dto.aftersales.AllocationResponseDTO;
import com.yifulu.market.api.dto.aftersales.DamagedAssetClaimDTO;
import com.yifulu.market.api.dto.aftersales.TimelineEntryResponseDTO;
import com.yifulu.market.api.dto.cart.CartItemResponseDTO;
import com.yifulu.market.api.dto.cart.CartResponseDTO;
import com.yifulu.market.api.dto.trade.QuotationResponseDTO;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.TimelineEntry;
import com.yifulu.market.domain.aftersales.model.valobj.DamagedAssetClaim;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.cart.model.aggregate.Cart.Item;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget.Allocation;
import java.util.List;
import java.util.Map;

/** 进货车、议价单与售后工单响应映射。 */
final class CommerceResponseMapper {
    private CommerceResponseMapper() {
    }

    static AfterSalesCaseResponseDTO from(AfterSalesCase value) {
        if (value == null)
            return null;
        return new AfterSalesCaseResponseDTO(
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
                value.resolutionMode(),
                value.counterLineAmountsCents() == null ? Map.of() : value.counterLineAmountsCents(),
                value.assetClaims() == null
                        ? List.of()
                        : value.assetClaims().stream().map(CommerceResponseMapper::from).toList());
    }

    static DamagedAssetClaimDTO from(DamagedAssetClaim value) {
        if (value == null)
            return null;
        return new DamagedAssetClaimDTO(
                value.assetRef(),
                value.damagedQty(),
                value.agreedAmountCents());
    }

    static TimelineEntryResponseDTO from(TimelineEntry value) {
        if (value == null)
            return null;
        return new TimelineEntryResponseDTO(
                value.occurredAt(),
                value.actorId(),
                value.actorRole(),
                value.action(),
                value.targetState(),
                value.note());
    }

    static AllocationResponseDTO from(Allocation value) {
        if (value == null)
            return null;
        return new AllocationResponseDTO(
                value.quantities(),
                value.cents(),
                value.freightCents());
    }

    static CartResponseDTO from(Cart value) {
        if (value == null)
            return null;
        return new CartResponseDTO(
                value.id(),
                value.version(),
                value.ownerId(),
                value.items() == null
                        ? List.of()
                        : value.items().stream().map(CommerceResponseMapper::from).toList());
    }

    static CartItemResponseDTO from(Item value) {
        if (value == null)
            return null;
        return new CartItemResponseDTO(
                value.listingId(),
                value.merchantId(),
                value.quantity(),
                value.seenVersion(),
                value.selected());
    }

    static QuotationResponseDTO from(Quotation value) {
        if (value == null)
            return null;
        return new QuotationResponseDTO(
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
                value.orderId(),
                value.createdAt());
    }
}
