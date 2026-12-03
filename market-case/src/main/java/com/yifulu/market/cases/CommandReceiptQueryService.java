package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 只读命令回执查询服务（GET /api/command-receipts）。
 *
 * <p>严格区分「历史回执只读恢复」与「新命令执行」：
 * <ul>
 *   <li>绝不执行写操作、不产生新订单/审计/库存变更。</li>
 *   <li>绝不放松租户隔离、主体归属或现行权限校验；特权命令在返回 NOT_FOUND 之前先校验基础权限（零存在性预言机）。</li>
 *   <li>仅根据 CommandReceipt（及 order.place 的 CheckoutQuote / unique_claim）返回权威状态。</li>
 * </ul>
 */
public final class CommandReceiptQueryService {
    private enum AuthMode {
        SELF, PLATFORM_ADMIN, PLATFORM_ANY, MERCHANT_ANY, SUPPLIER_MEMBER, OWNER_OR_MERCHANT_ANY, MERCHANT_OR_PLATFORM, MERCHANT_OR_SUPPLIER, ROLE_SCOPE, LISTING_REVIEW, LISTING_SUSPEND, LISTING_RESUBMIT, EVIDENCE
    }

    private record Entry(
            String internalCommand,
            Class<? extends Aggregate> resultType,
            AuthMode authMode,
            Set<String> platformPermissions,
            Set<String> merchantPermissions) {
        static Entry self(String internal, Class<? extends Aggregate> type) {
            return new Entry(internal, type, AuthMode.SELF, Set.of(), Set.of());
        }

        static Entry admin(String internal, Class<? extends Aggregate> type) {
            return new Entry(internal, type, AuthMode.PLATFORM_ADMIN, Set.of(), Set.of());
        }

        static Entry platform(String internal, Class<? extends Aggregate> type, String... perms) {
            return new Entry(internal, type, AuthMode.PLATFORM_ANY, Set.of(perms), Set.of());
        }

        static Entry merchant(String internal, Class<? extends Aggregate> type, String... perms) {
            return new Entry(internal, type, AuthMode.MERCHANT_ANY, Set.of(), Set.of(perms));
        }

        static Entry ownerOrMerchant(String internal, Class<? extends Aggregate> type, String... perms) {
            return new Entry(internal, type, AuthMode.OWNER_OR_MERCHANT_ANY, Set.of(), Set.of(perms));
        }

        static Entry merchantOrPlatform(String internal, Class<? extends Aggregate> type,
                Set<String> platformPerms, Set<String> merchantPerms) {
            return new Entry(internal, type, AuthMode.MERCHANT_OR_PLATFORM, platformPerms, merchantPerms);
        }
    }

    private static final Map<String, Entry> REGISTRY = buildRegistry();

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public CommandReceiptQueryService(CaseSupport support) {
        this(support, support);
    }

    public CommandReceiptQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public Map<String, Object> query(Actor actor, String httpCommand, String key, String optionalQuoteId) {
        String command = Checks.text(httpCommand, "COMMAND", 100);
        String idempotencyKey = Checks.text(key, "IDEMPOTENCY_KEY", 100);
        Entry entry = REGISTRY.get(command);
        require(entry != null, CommonErrorCode.UNKNOWN_COMMAND);
        String quoteId = optionalQuoteId == null || optionalQuoteId.isBlank()
                ? null
                : Checks.text(optionalQuoteId, "CHECKOUT_QUOTE_ID", 100);

        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            preCheckAuthority(tx, actor, entry);

            String receiptId = runtime.security().hash(
                    actor.userId() + "\n" + entry.internalCommand() + "\n" + idempotencyKey);
            Instant serverNow = runtime.now();
            var priorOpt = tx.find(CommandReceipt.class, receiptId);

            if (priorOpt.isEmpty()) {
                String quoteStatus = resolveQuoteStatus(tx, actor, command, quoteId, serverNow);
                return buildResponse("NOT_FOUND", command, idempotencyKey, null, null, null, null, serverNow,
                        quoteStatus);
            }

            CommandReceipt prior = priorOpt.get();
            require(prior.ownerId().equals(actor.userId()), CommonErrorCode.FORBIDDEN);
            String expectedTypeCode = Aggregate.typeCode(entry.resultType());
            if (!expectedTypeCode.equals(prior.resultType())) {
                throw new BusinessException(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
            }

            Aggregate committed = runtime.codec().decodeReceipt(prior.resultJson(), entry.resultType());
            verifyCommittedAuthority(tx, actor, entry, committed);

            String state = committed.state();
            return buildResponse(
                    "COMMITTED",
                    command,
                    idempotencyKey,
                    committed.id(),
                    prior.resultType(),
                    state == null || state.isBlank() ? null : state,
                    prior.createdAt(),
                    serverNow,
                    null);
        });
    }

    private void preCheckAuthority(ReadRepository tx, Actor actor, Entry entry) {
        switch (entry.authMode()) {
            case SELF, OWNER_OR_MERCHANT_ANY, EVIDENCE -> {
                // Active authenticated account may query own receipts; committed record re-checks exact scope.
            }
            case PLATFORM_ADMIN -> authorization.role(tx, actor, "ADMIN");
            case PLATFORM_ANY -> authorization.platformAny(tx, actor, entry.platformPermissions());
            case MERCHANT_ANY ->
                require(hasAnyMerchantPermission(tx, actor, entry.merchantPermissions()), CommonErrorCode.FORBIDDEN);
            case SUPPLIER_MEMBER ->
                require(!authorization.activeSupplierIds(tx, actor).isEmpty(), CommonErrorCode.FORBIDDEN);
            case MERCHANT_OR_PLATFORM -> {
                boolean allowed = authorization.hasPlatformAny(tx, actor, entry.platformPermissions())
                        || hasAnyMerchantPermission(tx, actor, entry.merchantPermissions());
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case MERCHANT_OR_SUPPLIER -> {
                boolean allowed = hasAnyMerchantPermission(tx, actor, entry.merchantPermissions())
                        || !authorization.activeSupplierIds(tx, actor).isEmpty();
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case ROLE_SCOPE -> {
                boolean allowed = authorization.platformRoles(tx, actor).contains("ADMIN")
                        || hasAnyMerchantPermission(tx, actor, Set.of(PermissionCatalog.MERCHANT_STAFF_MANAGE));
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case LISTING_REVIEW -> authorization.platformAny(tx, actor,
                    Set.of(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW, PermissionCatalog.PLATFORM_WHOLESALE_REVIEW));
            case LISTING_SUSPEND -> {
                boolean allowed = authorization.hasPlatformPermission(tx, actor,
                        PermissionCatalog.PLATFORM_CATALOG_MANAGE)
                        || hasAnyMerchantPermission(tx, actor,
                                Set.of(PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
                                        PermissionCatalog.MERCHANT_WHOLESALE_EDIT));
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case LISTING_RESUBMIT -> require(
                    hasAnyMerchantPermission(tx, actor,
                            Set.of(PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
                                    PermissionCatalog.MERCHANT_WHOLESALE_EDIT)),
                    CommonErrorCode.FORBIDDEN);
        }
    }

    private void verifyCommittedAuthority(ReadRepository tx, Actor actor, Entry entry, Aggregate committed) {
        switch (entry.authMode()) {
            case SELF -> {
                if (committed instanceof UserAccount ua) {
                    require(ua.id().equals(actor.userId()), CommonErrorCode.FORBIDDEN);
                } else if (!committed.ownerId().isBlank()) {
                    authorization.owner(actor, committed);
                }
            }
            case PLATFORM_ADMIN -> authorization.role(tx, actor, "ADMIN");
            case PLATFORM_ANY -> authorization.platformAny(tx, actor, entry.platformPermissions());
            case MERCHANT_ANY -> {
                String merchantId = committed.merchantId();
                require(!merchantId.isBlank(), CommonErrorCode.FORBIDDEN);
                authorization.merchantAny(tx, actor, merchantId, entry.merchantPermissions());
            }
            case SUPPLIER_MEMBER -> {
                if (committed instanceof Shipment sh && sh.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                        && sh.supplierId() != null && !sh.supplierId().isBlank()) {
                    require(authorization.isActiveSupplierMember(tx, actor, sh.supplierId()),
                            CommonErrorCode.FORBIDDEN);
                } else {
                    throw new BusinessException(CommonErrorCode.FORBIDDEN);
                }
            }
            case OWNER_OR_MERCHANT_ANY -> {
                if (committed.ownerId().equals(actor.userId())) {
                    return;
                }
                String merchantId = committed.merchantId();
                require(!merchantId.isBlank()
                        && authorization.hasMerchantAny(tx, actor, merchantId, entry.merchantPermissions()),
                        CommonErrorCode.FORBIDDEN);
            }
            case MERCHANT_OR_PLATFORM -> {
                boolean platformOk = authorization.hasPlatformAny(tx, actor, entry.platformPermissions());
                boolean merchantOk = !committed.merchantId().isBlank()
                        && authorization.hasMerchantAny(tx, actor, committed.merchantId(), entry.merchantPermissions());
                require(platformOk || merchantOk, CommonErrorCode.FORBIDDEN);
            }
            case MERCHANT_OR_SUPPLIER -> {
                if (committed instanceof Shipment sh) {
                    boolean merchantOk = !sh.merchantId().isBlank()
                            && authorization.hasMerchantAny(tx, actor, sh.merchantId(), entry.merchantPermissions());
                    boolean supplierOk = sh.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                            && sh.supplierId() != null && !sh.supplierId().isBlank()
                            && authorization.isActiveSupplierMember(tx, actor, sh.supplierId());
                    require(merchantOk || supplierOk, CommonErrorCode.FORBIDDEN);
                } else {
                    throw new BusinessException(CommonErrorCode.FORBIDDEN);
                }
            }
            case ROLE_SCOPE -> {
                if (committed.merchantId().isBlank()) {
                    authorization.role(tx, actor, "ADMIN");
                } else {
                    authorization.merchant(tx, actor, committed.merchantId(), PermissionCatalog.MERCHANT_STAFF_MANAGE);
                }
            }
            case LISTING_REVIEW -> {
                Listing listing = (Listing) committed;
                String perm = listing.sceneEnum() == MarketScene.CLEARANCE
                        ? PermissionCatalog.PLATFORM_CLEARANCE_REVIEW
                        : PermissionCatalog.PLATFORM_WHOLESALE_REVIEW;
                authorization.platform(tx, actor, perm);
            }
            case LISTING_SUSPEND -> {
                Listing listing = (Listing) committed;
                String merchantPerm = listing.sceneEnum() == MarketScene.CLEARANCE
                        ? PermissionCatalog.MERCHANT_CLEARANCE_EDIT
                        : PermissionCatalog.MERCHANT_WHOLESALE_EDIT;
                boolean allowed = authorization.hasPlatformPermission(tx, actor,
                        PermissionCatalog.PLATFORM_CATALOG_MANAGE)
                        || authorization.hasMerchantPermission(tx, actor, listing.merchantId(), merchantPerm);
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case LISTING_RESUBMIT -> {
                Listing listing = (Listing) committed;
                String merchantPerm = listing.sceneEnum() == MarketScene.CLEARANCE
                        ? PermissionCatalog.MERCHANT_CLEARANCE_EDIT
                        : PermissionCatalog.MERCHANT_WHOLESALE_EDIT;
                authorization.merchant(tx, actor, listing.merchantId(), merchantPerm);
            }
            case EVIDENCE -> {
                Evidence evidence = (Evidence) committed;
                authorization.owner(actor, evidence);
                if (evidence.purposeEnum() == EvidencePurpose.WAREHOUSE_RECEIPT) {
                    authorization.platform(tx, actor, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
                } else if (evidence.purposeEnum() == EvidencePurpose.INVOICE) {
                    authorization.platformAny(tx, actor,
                            Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY,
                                    PermissionCatalog.PLATFORM_RECONCILIATION_READ));
                }
            }
        }
    }

    private boolean hasAnyMerchantPermission(ReadRepository tx, Actor actor, Set<String> required) {
        var ctx = authorization.accessContext(tx, actor);
        for (var scope : ctx.merchants().values()) {
            for (var perm : required) {
                if (scope.permissions().contains(perm)) {
                    return true;
                }
            }
        }
        return false;
    }

    private String resolveQuoteStatus(
            ReadRepository tx, Actor actor, String command, String quoteId, Instant serverNow) {
        if (!"order.place".equals(command) || quoteId == null) {
            return null;
        }
        var quoteOpt = tx.find(CheckoutQuote.class, quoteId);
        if (quoteOpt.isEmpty() || !quoteOpt.get().ownerId().equals(actor.userId())) {
            return "UNKNOWN";
        }
        CheckoutQuote quote = quoteOpt.get();
        if (tx.claimOwner("checkoutQuote", quote.id()).isPresent()) {
            return "CLAIMED";
        }
        if (!serverNow.isBefore(quote.expiresAt())) {
            return "EXPIRED_UNCLAIMED";
        }
        return "ACTIVE";
    }

    private static Map<String, Object> buildResponse(
            String status,
            String command,
            String idempotencyKey,
            String resultId,
            String resultType,
            String resultState,
            Instant committedAt,
            Instant serverNow,
            String quoteStatus) {
        var out = new LinkedHashMap<String, Object>();
        out.put("status", status);
        out.put("command", command);
        out.put("idempotencyKey", idempotencyKey);
        out.put("resultId", resultId);
        out.put("resultType", resultType);
        out.put("resultState", resultState);
        out.put("committedAt", committedAt);
        out.put("serverNow", serverNow);
        out.put("quoteStatus", quoteStatus);
        return out;
    }

    private static void register(Map<String, Entry> map, CommandId cmd, Entry entry) {
        if (!cmd.receiptAction().equals(entry.internalCommand())) {
            throw new IllegalStateException("CommandId mismatch for " + cmd);
        }
        map.put(cmd.requireHttpName(), entry);
    }

    private static Map<String, Entry> buildRegistry() {
        var map = new LinkedHashMap<String, Entry>();
        // Commerce
        register(map, CommandId.CART_CHANGE, Entry.self(CommandId.CART_CHANGE.receiptAction(), Cart.class));
        register(map, CommandId.CART_BATCH_CHANGE, Entry.self(CommandId.CART_BATCH_CHANGE.receiptAction(), Cart.class));
        register(map, CommandId.QUOTATION_REQUEST,
                Entry.self(CommandId.QUOTATION_REQUEST.receiptAction(), Quotation.class));
        register(map, CommandId.QUOTATION_ISSUE, Entry.merchant(CommandId.QUOTATION_ISSUE.receiptAction(),
                Quotation.class, PermissionCatalog.MERCHANT_QUOTE_REPLY));
        register(map, CommandId.QUOTATION_ACCEPT,
                Entry.self(CommandId.QUOTATION_ACCEPT.receiptAction(), Quotation.class));
        register(map, CommandId.QUOTATION_WITHDRAW, Entry.ownerOrMerchant(CommandId.QUOTATION_WITHDRAW.receiptAction(),
                Quotation.class, PermissionCatalog.MERCHANT_QUOTE_REPLY));
        register(map, CommandId.APPOINTMENT_REQUEST,
                Entry.self(CommandId.APPOINTMENT_REQUEST.receiptAction(), Appointment.class));
        register(map, CommandId.APPOINTMENT_REPLY,
                Entry.merchant(CommandId.APPOINTMENT_REPLY.receiptAction(), Appointment.class,
                        PermissionCatalog.MERCHANT_QUOTE_REPLY, PermissionCatalog.MERCHANT_CLEARANCE_EDIT));
        register(map, CommandId.APPOINTMENT_CANCEL,
                Entry.ownerOrMerchant(CommandId.APPOINTMENT_CANCEL.receiptAction(), Appointment.class,
                        PermissionCatalog.MERCHANT_QUOTE_REPLY, PermissionCatalog.MERCHANT_CLEARANCE_EDIT));
        register(map, CommandId.CHECKOUT_PREVIEW,
                Entry.self(CommandId.CHECKOUT_PREVIEW.receiptAction(), CheckoutQuote.class));
        register(map, CommandId.ORDER_PLACE, Entry.self(CommandId.ORDER_PLACE.receiptAction(), TradeOrder.class));

        // Payment & order cancellation
        register(map, CommandId.ORDER_CANCEL, Entry.self(CommandId.ORDER_CANCEL.receiptAction(), TradeOrder.class));
        register(map, CommandId.PAYMENT_CREATE,
                Entry.self(CommandId.PAYMENT_CREATE.receiptAction(), PaymentOrder.class));
        register(map, CommandId.PAYMENT_VOUCHER,
                Entry.self(CommandId.PAYMENT_VOUCHER.receiptAction(), PaymentVoucher.class));
        register(map, CommandId.PAYMENT_VERIFY_BANK, Entry.platform(CommandId.PAYMENT_VERIFY_BANK.receiptAction(),
                PaymentVoucher.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
        register(map, CommandId.PAYMENT_CLAIM_BANK, Entry.platform(CommandId.PAYMENT_CLAIM_BANK.receiptAction(),
                PaymentOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
        register(map, CommandId.PAYMENT_TEST_CONFIRM, Entry.platform(CommandId.PAYMENT_TEST_CONFIRM.receiptAction(),
                PaymentOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
        register(map, CommandId.PAYMENT_CLOSE_UNPAID, Entry.platform(CommandId.PAYMENT_CLOSE_UNPAID.receiptAction(),
                TradeOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
        register(map, CommandId.PAYMENT_REVERSE_LATE, Entry.platform(CommandId.PAYMENT_REVERSE_LATE.receiptAction(),
                RefundOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
        register(map, CommandId.WECHAT_REFUND_ABNORMAL_RESOLVE,
                Entry.platform(CommandId.WECHAT_REFUND_ABNORMAL_RESOLVE.receiptAction(), RefundOrder.class,
                        PermissionCatalog.PLATFORM_PAYMENT_VERIFY));

        // Fulfillment
        register(map, CommandId.SHIPMENT_CREATE, Entry.merchant(CommandId.SHIPMENT_CREATE.receiptAction(),
                Shipment.class, PermissionCatalog.MERCHANT_ORDER_SHIP));
        register(map, CommandId.SHIPMENT_RECEIVE,
                Entry.self(CommandId.SHIPMENT_RECEIVE.receiptAction(), Shipment.class));
        register(map, CommandId.SHIPMENT_ATTRIBUTE_HISTORICAL_REFUND,
                Entry.platform(CommandId.SHIPMENT_ATTRIBUTE_HISTORICAL_REFUND.receiptAction(), Shipment.class,
                        PermissionCatalog.PLATFORM_AFTERSALES_DECIDE));
        register(map, CommandId.SHIPMENT_PICKUP, Entry.merchant(CommandId.SHIPMENT_PICKUP.receiptAction(),
                Shipment.class, PermissionCatalog.MERCHANT_PICKUP_VERIFY));
        register(map, CommandId.SHIPMENT_EXTEND_PICKUP, Entry.merchant(CommandId.SHIPMENT_EXTEND_PICKUP.receiptAction(),
                Shipment.class, PermissionCatalog.MERCHANT_ORDER_SHIP));
        register(map, CommandId.SHIPMENT_CORRECT_TRACKING,
                new Entry(CommandId.SHIPMENT_CORRECT_TRACKING.receiptAction(), Shipment.class,
                        AuthMode.MERCHANT_OR_SUPPLIER, Set.of(), Set.of(PermissionCatalog.MERCHANT_ORDER_SHIP)));
        register(map, CommandId.DISPATCH_SHIP, new Entry(CommandId.DISPATCH_SHIP.receiptAction(), Shipment.class,
                AuthMode.SUPPLIER_MEMBER, Set.of(), Set.of()));
        register(map, CommandId.WECHAT_SHIPPING_RETRY, Entry.platform(CommandId.WECHAT_SHIPPING_RETRY.receiptAction(),
                WechatShippingSync.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));

        // After-sales & refund
        register(map, CommandId.AFTERSALES_OPEN,
                Entry.self(CommandId.AFTERSALES_OPEN.receiptAction(), AfterSalesCase.class));
        register(map, CommandId.AFTERSALES_REVIEW,
                Entry.merchantOrPlatform(CommandId.AFTERSALES_REVIEW.receiptAction(), AfterSalesCase.class,
                        Set.of(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE),
                        Set.of(PermissionCatalog.MERCHANT_AFTERSALES_REVIEW)));
        register(map, CommandId.AFTERSALES_ATTRIBUTE_REFUND_SOURCE,
                Entry.platform(CommandId.AFTERSALES_ATTRIBUTE_REFUND_SOURCE.receiptAction(), AfterSalesCase.class,
                        PermissionCatalog.PLATFORM_AFTERSALES_DECIDE));
        register(map, CommandId.AFTERSALES_DISPUTE,
                Entry.self(CommandId.AFTERSALES_DISPUTE.receiptAction(), AfterSalesCase.class));
        register(map, CommandId.AFTERSALES_WITHDRAW,
                Entry.self(CommandId.AFTERSALES_WITHDRAW.receiptAction(), AfterSalesCase.class));
        register(map, CommandId.AFTERSALES_RETURN,
                Entry.self(CommandId.AFTERSALES_RETURN.receiptAction(), AfterSalesCase.class));
        register(map, CommandId.AFTERSALES_INSPECT, Entry.merchant(CommandId.AFTERSALES_INSPECT.receiptAction(),
                AfterSalesCase.class, PermissionCatalog.MERCHANT_AFTERSALES_REVIEW));
        register(map, CommandId.REFUND_REQUEST,
                Entry.merchantOrPlatform(CommandId.REFUND_REQUEST.receiptAction(), RefundOrder.class,
                        Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                        Set.of(PermissionCatalog.MERCHANT_REFUND_REQUEST)));
        register(map, CommandId.REFUND_CONFIRM, Entry.platform(CommandId.REFUND_CONFIRM.receiptAction(),
                RefundOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
        register(map, CommandId.REFUND_CANCEL, Entry.platform(CommandId.REFUND_CANCEL.receiptAction(),
                RefundOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));

        // Invoices
        register(map, CommandId.INVOICE_PROFILE_SAVE,
                Entry.self(CommandId.INVOICE_PROFILE_SAVE.receiptAction(), InvoiceProfile.class));
        register(map, CommandId.INVOICE_PROFILE_DELETE,
                Entry.self(CommandId.INVOICE_PROFILE_DELETE.receiptAction(), InvoiceProfile.class));
        register(map, CommandId.INVOICE_REQUEST,
                Entry.self(CommandId.INVOICE_REQUEST.receiptAction(), InvoiceRequest.class));
        register(map, CommandId.INVOICE_ISSUE, Entry.platform(CommandId.INVOICE_ISSUE.receiptAction(),
                InvoiceRequest.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
        register(map, CommandId.INVOICE_REJECT, Entry.platform(CommandId.INVOICE_REJECT.receiptAction(),
                InvoiceRequest.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
        register(map, CommandId.INVOICE_MARK_RED_FLUSHED,
                Entry.platform(CommandId.INVOICE_MARK_RED_FLUSHED.receiptAction(), InvoiceRequest.class,
                        PermissionCatalog.PLATFORM_PAYMENT_VERIFY));

        // Listings & inventory
        register(map, CommandId.CLEARANCE_CREATE, Entry.merchant(CommandId.CLEARANCE_CREATE.receiptAction(),
                ClearanceLot.class, PermissionCatalog.MERCHANT_CLEARANCE_CREATE));
        register(map, CommandId.CLEARANCE_REVISE, Entry.merchant(CommandId.CLEARANCE_REVISE.receiptAction(),
                ClearanceLot.class, PermissionCatalog.MERCHANT_CLEARANCE_EDIT));
        register(map, CommandId.WHOLESALE_CREATE, Entry.merchant(CommandId.WHOLESALE_CREATE.receiptAction(),
                WholesaleOffer.class, PermissionCatalog.MERCHANT_WHOLESALE_CREATE));
        register(map, CommandId.WHOLESALE_REVISE, Entry.merchant(CommandId.WHOLESALE_REVISE.receiptAction(),
                WholesaleOffer.class, PermissionCatalog.MERCHANT_WHOLESALE_EDIT));
        register(map, CommandId.WHOLESALE_MIXED, Entry.merchant(CommandId.WHOLESALE_MIXED.receiptAction(),
                MixedBatchPolicy.class, PermissionCatalog.MERCHANT_WHOLESALE_CREATE));
        register(map, CommandId.WHOLESALE_REPRICE, Entry.merchant(CommandId.WHOLESALE_REPRICE.receiptAction(),
                WholesaleOffer.class, PermissionCatalog.MERCHANT_WHOLESALE_EDIT));
        register(map, CommandId.LISTING_REVIEW, new Entry(CommandId.LISTING_REVIEW.receiptAction(), Listing.class,
                AuthMode.LISTING_REVIEW, Set.of(), Set.of()));
        register(map, CommandId.LISTING_SUSPEND, new Entry(CommandId.LISTING_SUSPEND.receiptAction(), Listing.class,
                AuthMode.LISTING_SUSPEND, Set.of(), Set.of()));
        register(map, CommandId.LISTING_RESUBMIT, new Entry(CommandId.LISTING_RESUBMIT.receiptAction(), Listing.class,
                AuthMode.LISTING_RESUBMIT, Set.of(), Set.of()));
        register(map, CommandId.INVENTORY_VERIFY_LEGACY_RESTOCK_UNIT,
                Entry.platform(CommandId.INVENTORY_VERIFY_LEGACY_RESTOCK_UNIT.receiptAction(), InventoryItem.class,
                        PermissionCatalog.PLATFORM_AFTERSALES_DECIDE));
        register(map, CommandId.INVENTORY_RECORD_LEGACY_STOCKTAKE,
                Entry.platform(CommandId.INVENTORY_RECORD_LEGACY_STOCKTAKE.receiptAction(), InventoryItem.class,
                        PermissionCatalog.PLATFORM_AFTERSALES_DECIDE));
        register(map, CommandId.INVENTORY_VERIFY_LEGACY_FULFILLMENT,
                Entry.platform(CommandId.INVENTORY_VERIFY_LEGACY_FULFILLMENT.receiptAction(), InventoryItem.class,
                        PermissionCatalog.PLATFORM_AFTERSALES_DECIDE));
        register(map, CommandId.INVENTORY_ADJUST, Entry.merchant(CommandId.INVENTORY_ADJUST.receiptAction(),
                InventoryItem.class, PermissionCatalog.MERCHANT_INVENTORY_ADJUST));

        // Merchant & category
        register(map, CommandId.MERCHANT_APPLY, Entry.self(CommandId.MERCHANT_APPLY.receiptAction(), Merchant.class));
        register(map, CommandId.MERCHANT_REVIEW, Entry.platform(CommandId.MERCHANT_REVIEW.receiptAction(),
                Merchant.class, PermissionCatalog.PLATFORM_MERCHANT_REVIEW));
        register(map, CommandId.MERCHANT_SELLER_TYPE, Entry.platform(CommandId.MERCHANT_SELLER_TYPE.receiptAction(),
                Merchant.class, PermissionCatalog.PLATFORM_MERCHANT_REVIEW));
        register(map, CommandId.MERCHANT_RESUBMIT,
                Entry.self(CommandId.MERCHANT_RESUBMIT.receiptAction(), Merchant.class));
        register(map, CommandId.MERCHANT_SUSPEND, Entry.platform(CommandId.MERCHANT_SUSPEND.receiptAction(),
                Merchant.class, PermissionCatalog.PLATFORM_MERCHANT_REVIEW));
        register(map, CommandId.MERCHANT_RESTORE, Entry.platform(CommandId.MERCHANT_RESTORE.receiptAction(),
                Merchant.class, PermissionCatalog.PLATFORM_MERCHANT_REVIEW));
        register(map, CommandId.MERCHANT_STOREFRONT, Entry.merchant(CommandId.MERCHANT_STOREFRONT.receiptAction(),
                Storefront.class, PermissionCatalog.MERCHANT_SHOP_EDIT));
        register(map, CommandId.MERCHANT_PICKUP_POINT_CREATE,
                Entry.merchant(CommandId.MERCHANT_PICKUP_POINT_CREATE.receiptAction(), PickupPoint.class,
                        PermissionCatalog.MERCHANT_SHOP_EDIT, PermissionCatalog.MERCHANT_ORDER_SHIP,
                        PermissionCatalog.MERCHANT_PICKUP_VERIFY));
        register(map, CommandId.MERCHANT_PICKUP_POINT_UPDATE,
                Entry.merchant(CommandId.MERCHANT_PICKUP_POINT_UPDATE.receiptAction(), PickupPoint.class,
                        PermissionCatalog.MERCHANT_SHOP_EDIT, PermissionCatalog.MERCHANT_ORDER_SHIP,
                        PermissionCatalog.MERCHANT_PICKUP_VERIFY));
        register(map, CommandId.MERCHANT_MEMBER, Entry.merchant(CommandId.MERCHANT_MEMBER.receiptAction(),
                Merchant.class, PermissionCatalog.MERCHANT_STAFF_MANAGE));
        register(map, CommandId.CATEGORY_SAVE, Entry.platform(CommandId.CATEGORY_SAVE.receiptAction(), Category.class,
                PermissionCatalog.PLATFORM_CATALOG_MANAGE));

        // Suppliers
        register(map, CommandId.SUPPLIER_CREATE, Entry.merchant(CommandId.SUPPLIER_CREATE.receiptAction(),
                Supplier.class, PermissionCatalog.MERCHANT_STAFF_MANAGE));
        register(map, CommandId.SUPPLIER_UPDATE, Entry.merchant(CommandId.SUPPLIER_UPDATE.receiptAction(),
                Supplier.class, PermissionCatalog.MERCHANT_STAFF_MANAGE));
        register(map, CommandId.SUPPLIER_SET_STATE, Entry.merchant(CommandId.SUPPLIER_SET_STATE.receiptAction(),
                Supplier.class, PermissionCatalog.MERCHANT_STAFF_MANAGE));
        register(map, CommandId.SUPPLIER_SET_MEMBERS, Entry.merchant(CommandId.SUPPLIER_SET_MEMBERS.receiptAction(),
                Supplier.class, PermissionCatalog.MERCHANT_STAFF_MANAGE));
        register(map, CommandId.SUPPLIER_REVOKE_API_KEY,
                Entry.merchant(CommandId.SUPPLIER_REVOKE_API_KEY.receiptAction(), Supplier.class,
                        PermissionCatalog.MERCHANT_STAFF_MANAGE));

        // Governance
        register(map, CommandId.EVIDENCE_UPLOAD, new Entry(CommandId.EVIDENCE_UPLOAD.receiptAction(), Evidence.class,
                AuthMode.EVIDENCE, Set.of(), Set.of()));
        register(map, CommandId.FINANCE_RECONCILE, Entry.platform(CommandId.FINANCE_RECONCILE.receiptAction(),
                Reconciliation.class, PermissionCatalog.PLATFORM_RECONCILIATION_READ));
        register(map, CommandId.PLATFORM_ROLES,
                Entry.admin(CommandId.PLATFORM_ROLES.receiptAction(), UserAccount.class));
        register(map, CommandId.PLATFORM_USER_STATUS,
                Entry.admin(CommandId.PLATFORM_USER_STATUS.receiptAction(), UserAccount.class));
        register(map, CommandId.IDENTITY_DELETE_ACCOUNT,
                Entry.self(CommandId.IDENTITY_DELETE_ACCOUNT.receiptAction(), UserAccount.class));
        register(map, CommandId.ROLE_CREATE, new Entry(CommandId.ROLE_CREATE.receiptAction(), RoleDefinition.class,
                AuthMode.ROLE_SCOPE, Set.of(), Set.of()));
        register(map, CommandId.ROLE_UPDATE, new Entry(CommandId.ROLE_UPDATE.receiptAction(), RoleDefinition.class,
                AuthMode.ROLE_SCOPE, Set.of(), Set.of()));
        register(map, CommandId.ROLE_BINDING, new Entry(CommandId.ROLE_BINDING.receiptAction(), RoleBinding.class,
                AuthMode.ROLE_SCOPE, Set.of(), Set.of()));

        return Collections.unmodifiableMap(map);
    }
}
