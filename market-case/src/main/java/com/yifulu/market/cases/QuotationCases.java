package com.yifulu.market.cases;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.shared.model.valobj.Actor;

import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓议价请求、报价、接受和撤回。 */
public final class QuotationCases {
    private final CaseSupport s;

    public QuotationCases(CaseSupport support) {
        this.s = support;
    }

    public Quotation requestQuote(Actor actor, String key, Commands.QuoteRequest command) {
        return s.write(actor, "RequestClearanceQuote", key, command, Quotation.class, tx -> {
        }, tx -> {
            s.lockActiveUser(tx, actor);
            s.requireSceneEnabled("CLEARANCE");
            var lot = tx.get(ClearanceLot.class, command.lotId());
            tx.get(Listing.class, lot.id()).purchasable();
            var merchant = tx.get(Merchant.class, lot.merchantId());
            merchant.sell(lot.category());
            s.requireSellerTypeAllowed(merchant.sellerType());
            require(lot.negotiable(), "NEGOTIATION_DISABLED");
            lot.total(command.quantity());
            require(s.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
            var quote = new Quotation(
                    s.id("quote"),
                    0,
                    actor.userId(),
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
            s.emit(tx, actor, "ClearanceQuoteRequested", quote);
            return quote;
        });
    }

    public Quotation issueQuote(Actor actor, String key, Commands.QuoteIssue command) {
        return s.write(
                actor,
                "IssueClearanceQuote",
                key,
                command,
                Quotation.class,
                tx -> s.merchant(
                        tx,
                        actor,
                        tx.get(Quotation.class, command.quotationId()).merchantId(),
                        "merchant.quote.reply"),
                tx -> {
                    s.requireSceneEnabled("CLEARANCE");
                    var quotePeek = tx.get(Quotation.class, command.quotationId());
                    s.lockActiveUser(tx, new Actor(quotePeek.ownerId()));
                    var quote = tx.getForUpdate(Quotation.class, command.quotationId());
                    var lot = tx.get(ClearanceLot.class, quote.lotId());
                    tx.get(Listing.class, lot.id()).purchasable();
                    var merchant = tx.get(Merchant.class, lot.merchantId());
                    merchant.sell(lot.category());
                    s.requireSellerTypeAllowed(merchant.sellerType());
                    require(s.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                    require(quote.lotVersion() == lot.version(), "CONTENT_VERSION_CONFLICT");
                    var next = quote.issue(command.goodsCents(), command.expiresAt(), s.now());
                    tx.save(next, quote.version());
                    s.emit(tx, actor, "ClearanceQuoteIssued", next);
                    return next;
                });
    }

    public Quotation acceptQuote(Actor actor, String key, Commands.QuoteId command) {
        return s.write(
                actor,
                "AcceptClearanceQuote",
                key,
                command,
                Quotation.class,
                tx -> s.owner(actor, tx.get(Quotation.class, command.quotationId())),
                tx -> {
                    s.lockActiveUser(tx, actor);
                    s.requireSceneEnabled("CLEARANCE");
                    var quote = tx.getForUpdate(Quotation.class, command.quotationId());
                    var merchant = tx.get(Merchant.class, quote.merchantId());
                    require(merchant.state().equals("ACTIVE"), "MERCHANT_NOT_ACTIVE");
                    s.requireSellerTypeAllowed(merchant.sellerType());
                    var next = quote.accept(s.now());
                    tx.save(next, quote.version());
                    s.emit(tx, actor, "ClearanceQuoteAccepted", next);
                    return next;
                });
    }

    public Quotation withdrawQuote(Actor actor, String key, Commands.QuoteId command) {
        return s.write(
                actor,
                "WithdrawClearanceQuote",
                key,
                command,
                Quotation.class,
                tx -> {
                    var quote = tx.get(Quotation.class, command.quotationId());
                    if (!quote.ownerId().equals(actor.userId())) {
                        s.merchant(tx, actor, quote.merchantId(), "merchant.quote.reply");
                    }
                },
                tx -> {
                    var quotePeek = tx.get(Quotation.class, command.quotationId());
                    if (quotePeek.ownerId().equals(actor.userId())) {
                        s.lockActiveUser(tx, actor);
                    } else {
                        s.merchant(tx, actor, quotePeek.merchantId(), "merchant.quote.reply");
                    }
                    var quote = tx.getForUpdate(Quotation.class, command.quotationId());
                    var next = quote.withdraw();
                    tx.save(next, quote.version());
                    s.emit(tx, actor, "ClearanceQuoteWithdrawn", next);
                    return next;
                });
    }
}
