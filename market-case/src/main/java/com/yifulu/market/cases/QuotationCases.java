package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.types.BusinessException;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓议价请求、报价、接受和撤回。 */
public final class QuotationCases {
    private final CaseSupport caseSupport;

    public QuotationCases(CaseSupport support) {
        this.caseSupport = support;
    }

    public Quotation requestQuote(Actor buyer, String key, ScalarRequests.QuoteRequest command) {
        return caseSupport.write(
                buyer,
                "RequestClearanceQuote",
                key,
                command,
                Quotation.class,
                tx -> {
                },
                tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    var lot = tx.get(ClearanceLot.class, command.lotId());
                    tx.get(Listing.class, lot.id()).purchasable();
                    var merchant = tx.get(Merchant.class, lot.merchantId());
                    merchant.sell(lot.category());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, lot.category(), "CLEARANCE");
                    requireActiveDropshipSupplier(tx, lot);
                    require(lot.negotiable(), "NEGOTIATION_DISABLED");
                    lot.total(command.quantity());
                    require(caseSupport.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                    var quote = new Quotation(
                            caseSupport.id("quote"),
                            0,
                            buyer.userId(),
                            lot.merchantId(),
                            lot.id(),
                            lot.version(),
                            lot.saleMode(),
                            command.quantity(),
                            0,
                            command.message(),
                            "REQUESTED",
                            null,
                            null);
                    tx.save(quote, -1);
                    caseSupport.emit(tx, buyer, "ClearanceQuoteRequested", quote);
                    return quote;
                },
                (tx, committed) -> {
                    caseSupport.owner(buyer, committed);
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    caseSupport.requireSellerTypeAllowed(tx.get(Merchant.class, committed.merchantId()).sellerType());
                    var committedLot = tx.find(ClearanceLot.class, committed.lotId());
                    if (committedLot.isPresent()) {
                        caseSupport.requireCategory(tx, committedLot.get().category(), "CLEARANCE");
                        requireActiveDropshipSupplier(tx, committedLot.get());
                    }
                });
    }

    public Quotation issueQuote(Actor merchantOperator, String key, ScalarRequests.QuoteIssue command) {
        return caseSupport.write(
                merchantOperator,
                "IssueClearanceQuote",
                key,
                command,
                Quotation.class,
                tx -> {
                    var quote = tx.get(Quotation.class, command.quotationId());
                    var merchant = caseSupport.merchant(
                            tx,
                            merchantOperator,
                            quote.merchantId(),
                            "merchant.quote.reply");
                    require(!merchantOperator.userId().equals(quote.ownerId()), "SELF_APPROVAL_FORBIDDEN");
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    var lot = tx.find(ClearanceLot.class, quote.lotId());
                    if (lot.isPresent()) {
                        caseSupport.requireCategory(tx, lot.get().category(), "CLEARANCE");
                        requireActiveDropshipSupplier(tx, lot.get());
                    }
                },
                tx -> {
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    var quotePeek = tx.get(Quotation.class, command.quotationId());
                    require(!merchantOperator.userId().equals(quotePeek.ownerId()), "SELF_APPROVAL_FORBIDDEN");
                    caseSupport.lockActiveUser(tx, new Actor(quotePeek.ownerId()));
                    var quote = tx.getForUpdate(Quotation.class, command.quotationId());
                    require(!merchantOperator.userId().equals(quote.ownerId()), "SELF_APPROVAL_FORBIDDEN");
                    var lot = tx.get(ClearanceLot.class, quote.lotId());
                    tx.get(Listing.class, lot.id()).purchasable();
                    var merchant = tx.get(Merchant.class, lot.merchantId());
                    merchant.sell(lot.category());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, lot.category(), "CLEARANCE");
                    requireActiveDropshipSupplier(tx, lot);
                    require(caseSupport.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                    require(quote.lotVersion() == lot.version(), "CONTENT_VERSION_CONFLICT");
                    var next = quote.issue(command.goodsCents(), command.expiresAt(), caseSupport.now());
                    tx.save(next, quote.version());
                    caseSupport.emit(tx, merchantOperator, "ClearanceQuoteIssued", next);
                    return next;
                });
    }

    public Quotation acceptQuote(Actor buyer, String key, ScalarRequests.QuoteId command) {
        return caseSupport.write(
                buyer,
                "AcceptClearanceQuote",
                key,
                command,
                Quotation.class,
                tx -> {
                    var quote = tx.get(Quotation.class, command.quotationId());
                    caseSupport.owner(buyer, quote);
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    caseSupport.requireSellerTypeAllowed(tx.get(Merchant.class, quote.merchantId()).sellerType());
                    var lot = tx.find(ClearanceLot.class, quote.lotId());
                    if (lot.isPresent()) {
                        caseSupport.requireCategory(tx, lot.get().category(), "CLEARANCE");
                        requireActiveDropshipSupplier(tx, lot.get());
                    }
                },
                tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    var quote = tx.getForUpdate(Quotation.class, command.quotationId());
                    var lot = tx.get(ClearanceLot.class, quote.lotId());
                    tx.get(Listing.class, lot.id()).purchasable();
                    var merchant = tx.get(Merchant.class, quote.merchantId());
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    merchant.sell(lot.category());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, lot.category(), "CLEARANCE");
                    requireActiveDropshipSupplier(tx, lot);
                    require(caseSupport.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                    require(quote.lotVersion() == lot.version(), "CONTENT_VERSION_CONFLICT");
                    var next = quote.accept(caseSupport.now());
                    tx.save(next, quote.version());
                    caseSupport.emit(tx, buyer, "ClearanceQuoteAccepted", next);
                    return next;
                });
    }

    public Quotation withdrawQuote(Actor actor, String key, ScalarRequests.QuoteId command) {
        return caseSupport.write(
                actor,
                "WithdrawClearanceQuote",
                key,
                command,
                Quotation.class,
                tx -> {
                    var quote = tx.get(Quotation.class, command.quotationId());
                    if (!quote.ownerId().equals(actor.userId())) {
                        caseSupport.merchant(tx, actor, quote.merchantId(), "merchant.quote.reply");
                    }
                },
                tx -> {
                    var quotePeek = tx.get(Quotation.class, command.quotationId());
                    if (quotePeek.ownerId().equals(actor.userId())) {
                        caseSupport.lockActiveUser(tx, actor);
                    } else {
                        caseSupport.merchant(tx, actor, quotePeek.merchantId(), "merchant.quote.reply");
                    }
                    var quote = tx.getForUpdate(Quotation.class, command.quotationId());
                    var next = quote.withdraw();
                    tx.save(next, quote.version());
                    caseSupport.emit(tx, actor, "ClearanceQuoteWithdrawn", next);
                    return next;
                });
    }

    private static void requireActiveDropshipSupplier(ReadRepository tx, ClearanceLot lot) {
        if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
            var supplier = tx.find(Supplier.class, lot.supplierId())
                    .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
            require(supplier.merchantId().equals(lot.merchantId()) && supplier.active(), "SUPPLIER_DISABLED");
        }
    }
}
