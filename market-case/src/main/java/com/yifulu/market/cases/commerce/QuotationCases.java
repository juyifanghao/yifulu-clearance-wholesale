package com.yifulu.market.cases.commerce;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.quotation.model.valobj.QuotationErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 清仓议价请求、报价、接受和撤回。 */
@Service
public class QuotationCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    public QuotationCases(CaseSupport support) {
        this(support, support, support, support);
    }

    @Autowired
    public QuotationCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "RequestClearanceQuote")
    public Quotation requestQuote(Actor buyer, String key, QuoteRequestDTO command) {
        return commandKernel.write(
                buyer,
                CommandId.QUOTATION_REQUEST,
                key,
                command,
                Quotation.class,
                tx -> {
                },
                tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    CommandValidation validation = runtime.validation();
                    validation.requireSceneEnabled("CLEARANCE");
                    ClearanceLot lot = tx.get(ClearanceLot.class, command.lotId());
                    lot.purchasable();
                    Merchant merchant = tx.get(Merchant.class, lot.merchantId());
                    merchant.sell(lot.category());
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                    validation.requireCategory(tx, lot.category(), "CLEARANCE");
                    validation.requireActiveDropshipSupplier(
                            tx, lot.merchantId(), lot.fulfillmentMode(), lot.supplierId());
                    require(lot.negotiable(), QuotationErrorCode.NEGOTIATION_DISABLED);
                    lot.total(command.quantity());
                    Instant now = runtime.now();
                    require(now.isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                    requireQuotationStock(tx, lot, command.quantity());
                    var quote = new Quotation(
                            runtime.id("quote"),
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
                            null,
                            now);
                    tx.save(quote, -1);
                    eventJournal.emit(tx, buyer, OutboxEventType.CLEARANCE_QUOTE_REQUESTED, quote);
                    return quote;
                },
                (tx, committed) -> authorization.owner(buyer, committed));
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "IssueClearanceQuote")
    public Quotation issueQuote(Actor merchantOperator, String key, QuoteIssueRequestDTO command) {
        return commandKernel.write(
                merchantOperator,
                CommandId.QUOTATION_ISSUE,
                key,
                command,
                Quotation.class,
                tx -> {
                    var quote = tx.get(Quotation.class, command.quotationId());
                    authorization.merchant(
                            tx,
                            merchantOperator,
                            quote.merchantId(),
                            PermissionCatalog.MERCHANT_QUOTE_REPLY);
                    require(!merchantOperator.userId().equals(quote.ownerId()),
                            CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
                },
                tx -> {
                    CommandValidation validation = runtime.validation();
                    validation.requireSceneEnabled("CLEARANCE");
                    Quotation quotePeek = tx.get(Quotation.class, command.quotationId());
                    require(!merchantOperator.userId().equals(quotePeek.ownerId()),
                            CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
                    UserAccount buyerAccount = tx.getForUpdate(UserAccount.class, quotePeek.ownerId());
                    require(buyerAccount.enabled(), QuotationErrorCode.BUYER_ACCOUNT_DISABLED);
                    Quotation quote = tx.getForUpdate(Quotation.class, command.quotationId());
                    require(!merchantOperator.userId().equals(quote.ownerId()),
                            CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
                    ClearanceLot lot = tx.get(ClearanceLot.class, quote.lotId());
                    lot.purchasable();
                    Merchant merchant = tx.get(Merchant.class, lot.merchantId());
                    merchant.sell(lot.category());
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                    validation.requireCategory(tx, lot.category(), "CLEARANCE");
                    validation.requireActiveDropshipSupplier(
                            tx, lot.merchantId(), lot.fulfillmentMode(), lot.supplierId());
                    require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                    require(quote.lotVersion() == lot.version(), CatalogErrorCode.CONTENT_VERSION_CONFLICT);
                    requireQuotationStock(tx, lot, quote.quantity());
                    var next = quote.issue(command.goodsCents(), command.expiresAt(), runtime.now(), lot.expiresAt());
                    tx.save(next, quote.version());
                    eventJournal.emit(tx, merchantOperator, OutboxEventType.CLEARANCE_QUOTE_ISSUED, next);
                    return next;
                },
                (tx, committed) -> {
                    authorization.merchant(tx, merchantOperator, committed.merchantId(),
                            PermissionCatalog.MERCHANT_QUOTE_REPLY);
                    require(!merchantOperator.userId().equals(committed.ownerId()),
                            CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
                });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "AcceptClearanceQuote")
    public Quotation acceptQuote(Actor buyer, String key, QuoteIdRequestDTO command) {
        return commandKernel.write(
                buyer,
                CommandId.QUOTATION_ACCEPT,
                key,
                command,
                Quotation.class,
                tx -> {
                    var quote = tx.get(Quotation.class, command.quotationId());
                    authorization.owner(buyer, quote);
                },
                tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    CommandValidation validation = runtime.validation();
                    validation.requireSceneEnabled("CLEARANCE");
                    Quotation quote = tx.getForUpdate(Quotation.class, command.quotationId());
                    ClearanceLot lot = tx.get(ClearanceLot.class, quote.lotId());
                    lot.purchasable();
                    Merchant merchant = tx.get(Merchant.class, quote.merchantId());
                    require(merchant.stateEnum() == MerchantState.ACTIVE, MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    merchant.sell(lot.category());
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                    validation.requireCategory(tx, lot.category(), "CLEARANCE");
                    validation.requireActiveDropshipSupplier(
                            tx, lot.merchantId(), lot.fulfillmentMode(), lot.supplierId());
                    require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                    require(quote.lotVersion() == lot.version(), CatalogErrorCode.CONTENT_VERSION_CONFLICT);
                    requireQuotationStock(tx, lot, quote.quantity());
                    var next = quote.accept(runtime.now());
                    tx.save(next, quote.version());
                    eventJournal.emit(tx, buyer, OutboxEventType.CLEARANCE_QUOTE_ACCEPTED, next);
                    return next;
                },
                (tx, committed) -> authorization.owner(buyer, committed));
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "WithdrawClearanceQuote")
    public Quotation withdrawQuote(Actor actor, String key, QuoteIdRequestDTO command) {
        return commandKernel.write(
                actor,
                CommandId.QUOTATION_WITHDRAW,
                key,
                command,
                Quotation.class,
                tx -> {
                    var quote = tx.get(Quotation.class, command.quotationId());
                    if (!quote.ownerId().equals(actor.userId())) {
                        authorization.merchant(tx, actor, quote.merchantId(), PermissionCatalog.MERCHANT_QUOTE_REPLY);
                    }
                },
                tx -> {
                    var quotePeek = tx.get(Quotation.class, command.quotationId());
                    if (quotePeek.ownerId().equals(actor.userId())) {
                        authorization.lockActiveUser(tx, actor);
                    } else {
                        authorization.merchant(tx, actor, quotePeek.merchantId(),
                                PermissionCatalog.MERCHANT_QUOTE_REPLY);
                    }
                    var quote = tx.getForUpdate(Quotation.class, command.quotationId());
                    var next = quote.withdraw();
                    tx.save(next, quote.version());
                    eventJournal.emit(tx, actor, OutboxEventType.CLEARANCE_QUOTE_WITHDRAWN, next);
                    return next;
                });
    }

    private static void requireQuotationStock(ReadRepository tx, ClearanceLot lot, int quantity) {
        InventoryItem stock = tx.get(InventoryItem.class, lot.stockId());
        require(stock.available() > 0,
                lot.saleModeEnum() == ClearanceSaleMode.TAKE_ALL && stock.sold() > 0
                        ? (ErrorCode) CatalogErrorCode.LOT_ALREADY_SOLD
                        : InventoryErrorCode.OUT_OF_STOCK);
        require(stock.available() >= quantity, InventoryErrorCode.OUT_OF_STOCK);
    }
}
