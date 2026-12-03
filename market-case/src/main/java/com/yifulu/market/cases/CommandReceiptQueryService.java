package com.yifulu.market.cases;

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
import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.*;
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
                        || hasAnyMerchantPermission(tx, actor, Set.of("merchant.staff.manage"));
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case LISTING_REVIEW -> authorization.platformAny(tx, actor,
                    Set.of("platform.clearance.review", "platform.wholesale.review"));
            case LISTING_SUSPEND -> {
                boolean allowed = authorization.hasPlatformPermission(tx, actor, "platform.catalog.manage")
                        || hasAnyMerchantPermission(tx, actor,
                                Set.of("merchant.clearance.edit", "merchant.wholesale.edit"));
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case LISTING_RESUBMIT -> require(
                    hasAnyMerchantPermission(tx, actor, Set.of("merchant.clearance.edit", "merchant.wholesale.edit")),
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
                    authorization.merchant(tx, actor, committed.merchantId(), "merchant.staff.manage");
                }
            }
            case LISTING_REVIEW -> {
                Listing listing = (Listing) committed;
                String perm = listing.scene().equals("CLEARANCE")
                        ? "platform.clearance.review"
                        : "platform.wholesale.review";
                authorization.platform(tx, actor, perm);
            }
            case LISTING_SUSPEND -> {
                Listing listing = (Listing) committed;
                String merchantPerm = listing.scene().equals("CLEARANCE")
                        ? "merchant.clearance.edit"
                        : "merchant.wholesale.edit";
                boolean allowed = authorization.hasPlatformPermission(tx, actor, "platform.catalog.manage")
                        || authorization.hasMerchantPermission(tx, actor, listing.merchantId(), merchantPerm);
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case LISTING_RESUBMIT -> {
                Listing listing = (Listing) committed;
                String merchantPerm = listing.scene().equals("CLEARANCE")
                        ? "merchant.clearance.edit"
                        : "merchant.wholesale.edit";
                authorization.merchant(tx, actor, listing.merchantId(), merchantPerm);
            }
            case EVIDENCE -> {
                Evidence evidence = (Evidence) committed;
                authorization.owner(actor, evidence);
                if ("WAREHOUSE_RECEIPT".equals(evidence.purpose())) {
                    authorization.platform(tx, actor, "platform.aftersales.decide");
                } else if ("INVOICE".equals(evidence.purpose())) {
                    authorization.platformAny(tx, actor,
                            Set.of("platform.payment.verify", "platform.reconciliation.read"));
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

    private static Map<String, Entry> buildRegistry() {
        var map = new LinkedHashMap<String, Entry>();
        // Commerce
        map.put("cart.change", Entry.self("ChangeCart", Cart.class));
        map.put("cart.batchChange", Entry.self("BatchChangeCart", Cart.class));
        map.put("quotation.request", Entry.self("RequestClearanceQuote", Quotation.class));
        map.put("quotation.issue", Entry.merchant("IssueClearanceQuote", Quotation.class, "merchant.quote.reply"));
        map.put("quotation.accept", Entry.self("AcceptClearanceQuote", Quotation.class));
        map.put("quotation.withdraw",
                Entry.ownerOrMerchant("WithdrawClearanceQuote", Quotation.class, "merchant.quote.reply"));
        map.put("appointment.request", Entry.self("RequestViewingAppointment", Appointment.class));
        map.put("appointment.reply", Entry.merchant("ReplyViewingAppointment", Appointment.class,
                "merchant.quote.reply", "merchant.clearance.edit"));
        map.put("appointment.cancel", Entry.ownerOrMerchant("CancelViewingAppointment", Appointment.class,
                "merchant.quote.reply", "merchant.clearance.edit"));
        map.put("checkout.preview", Entry.self("PreviewCheckout", CheckoutQuote.class));
        map.put("order.place", Entry.self("PlaceTradeOrder", TradeOrder.class));

        // Payment & order cancellation
        map.put("order.cancel", Entry.self("CancelTradeOrder", TradeOrder.class));
        map.put("payment.create", Entry.self("CreatePaymentOrder", PaymentOrder.class));
        map.put("payment.voucher", Entry.self("SubmitPaymentVoucher", PaymentVoucher.class));
        map.put("payment.verifyBank",
                Entry.platform("VerifyBankReceipt", PaymentVoucher.class, "platform.payment.verify"));
        map.put("payment.claimBank", Entry.platform("ClaimBankPayment", PaymentOrder.class, "platform.payment.verify"));
        map.put("payment.testConfirm",
                Entry.platform("ConfirmTestPayment", PaymentOrder.class, "platform.payment.verify"));
        map.put("payment.closeUnpaid",
                Entry.platform("ConfirmUnpaidAndClose", TradeOrder.class, "platform.payment.verify"));
        map.put("payment.reverseLate",
                Entry.platform("ReverseLatePayment", RefundOrder.class, "platform.payment.verify"));
        map.put("wechat.refundAbnormalResolve",
                Entry.platform("WechatAbnormalRefundResolvedOffline", RefundOrder.class, "platform.payment.verify"));

        // Fulfillment
        map.put("shipment.create", Entry.merchant("CreateShipment", Shipment.class, "merchant.order.ship"));
        map.put("shipment.receive", Entry.self("ConfirmGoodsReceipt", Shipment.class));
        map.put("shipment.attributeHistoricalRefund",
                Entry.platform("AttributeHistoricalRefund", Shipment.class, "platform.aftersales.decide"));
        map.put("shipment.pickup", Entry.merchant("VerifyPickupCode", Shipment.class, "merchant.pickup.verify"));
        map.put("shipment.extendPickup", Entry.merchant("ExtendPickup", Shipment.class, "merchant.order.ship"));
        map.put("shipment.correctTracking", new Entry("CorrectShipmentTracking", Shipment.class,
                AuthMode.MERCHANT_OR_SUPPLIER, Set.of(), Set.of("merchant.order.ship")));
        map.put("dispatch.ship", new Entry("SupplierPortalShip", Shipment.class,
                AuthMode.SUPPLIER_MEMBER, Set.of(), Set.of()));
        map.put("wechatShipping.retry",
                Entry.platform("RetryWechatShippingSync", WechatShippingSync.class, "platform.payment.verify"));

        // After-sales & refund
        map.put("aftersales.open", Entry.self("OpenAfterSalesCase", AfterSalesCase.class));
        map.put("aftersales.review", Entry.merchantOrPlatform("ReviewAfterSales", AfterSalesCase.class,
                Set.of("platform.aftersales.decide"), Set.of("merchant.aftersales.review")));
        map.put("aftersales.attributeRefundSource",
                Entry.platform("AttributeRefundSource", AfterSalesCase.class, "platform.aftersales.decide"));
        map.put("aftersales.dispute", Entry.self("DisputeAfterSales", AfterSalesCase.class));
        map.put("aftersales.withdraw", Entry.self("WithdrawAfterSales", AfterSalesCase.class));
        map.put("aftersales.return", Entry.self("SubmitReturnShipment", AfterSalesCase.class));
        map.put("aftersales.inspect",
                Entry.merchant("InspectReturnedGoods", AfterSalesCase.class, "merchant.aftersales.review"));
        map.put("refund.request", Entry.merchantOrPlatform("RequestRefund", RefundOrder.class,
                Set.of("platform.payment.verify"), Set.of("merchant.refund.request")));
        map.put("refund.confirm", Entry.platform("ConfirmRefundFact", RefundOrder.class, "platform.payment.verify"));
        map.put("refund.cancel", Entry.platform("CancelRefundOrder", RefundOrder.class, "platform.payment.verify"));

        // Invoices
        map.put("invoice.profileSave", Entry.self("SaveInvoiceProfile", InvoiceProfile.class));
        map.put("invoice.profileDelete", Entry.self("DeleteInvoiceProfile", InvoiceProfile.class));
        map.put("invoice.request", Entry.self("RequestInvoice", InvoiceRequest.class));
        map.put("invoice.issue", Entry.platform("IssueInvoice", InvoiceRequest.class, "platform.payment.verify"));
        map.put("invoice.reject", Entry.platform("RejectInvoice", InvoiceRequest.class, "platform.payment.verify"));
        map.put("invoice.markRedFlushed",
                Entry.platform("MarkInvoiceRedFlushed", InvoiceRequest.class, "platform.payment.verify"));

        // Listings & inventory
        map.put("clearance.create",
                Entry.merchant("CreateClearanceLot", ClearanceLot.class, "merchant.clearance.create"));
        map.put("clearance.revise", Entry.merchant("ReviseClearance", ClearanceLot.class, "merchant.clearance.edit"));
        map.put("wholesale.create",
                Entry.merchant("CreateWholesaleOffer", WholesaleOffer.class, "merchant.wholesale.create"));
        map.put("wholesale.revise", Entry.merchant("ReviseWholesale", WholesaleOffer.class, "merchant.wholesale.edit"));
        map.put("wholesale.mixed",
                Entry.merchant("CreateMixedBatchPolicy", MixedBatchPolicy.class, "merchant.wholesale.create"));
        map.put("wholesale.reprice",
                Entry.merchant("RepriceWholesaleOffer", WholesaleOffer.class, "merchant.wholesale.edit"));
        map.put("listing.review",
                new Entry("ReviewListing", Listing.class, AuthMode.LISTING_REVIEW, Set.of(), Set.of()));
        map.put("listing.suspend",
                new Entry("SuspendListing", Listing.class, AuthMode.LISTING_SUSPEND, Set.of(), Set.of()));
        map.put("listing.resubmit",
                new Entry("ResubmitListing", Listing.class, AuthMode.LISTING_RESUBMIT, Set.of(), Set.of()));
        map.put("inventory.verifyLegacyRestockUnit",
                Entry.platform("VerifyLegacyRestockUnit", InventoryItem.class, "platform.aftersales.decide"));
        map.put("inventory.recordLegacyStocktake",
                Entry.platform("RecordLegacyStocktake", InventoryItem.class, "platform.aftersales.decide"));
        map.put("inventory.verifyLegacyFulfillment",
                Entry.platform("VerifyLegacyFulfillment", InventoryItem.class, "platform.aftersales.decide"));
        map.put("inventory.adjust", Entry.merchant("AdjustStock", InventoryItem.class, "merchant.inventory.adjust"));

        // Merchant & category
        map.put("merchant.apply", Entry.self("ApplyMerchant", Merchant.class));
        map.put("merchant.review", Entry.platform("ReviewMerchant", Merchant.class, "platform.merchant.review"));
        map.put("merchant.sellerType",
                Entry.platform("ChangeMerchantSellerType", Merchant.class, "platform.merchant.review"));
        map.put("merchant.resubmit", Entry.self("ResubmitMerchant", Merchant.class));
        map.put("merchant.suspend", Entry.platform("SuspendMerchant", Merchant.class, "platform.merchant.review"));
        map.put("merchant.restore", Entry.platform("RestoreMerchant", Merchant.class, "platform.merchant.review"));
        map.put("merchant.storefront", Entry.merchant("SaveStorefront", Storefront.class, "merchant.shop.edit"));
        map.put("merchant.pickupPointCreate", Entry.merchant("CreatePickupPoint", PickupPoint.class,
                "merchant.shop.edit", "merchant.order.ship", "merchant.pickup.verify"));
        map.put("merchant.pickupPointUpdate", Entry.merchant("UpdatePickupPoint", PickupPoint.class,
                "merchant.shop.edit", "merchant.order.ship", "merchant.pickup.verify"));
        map.put("merchant.member", Entry.merchant("ChangeMerchantMember", Merchant.class, "merchant.staff.manage"));
        map.put("category.save", Entry.platform("SaveCategory", Category.class, "platform.catalog.manage"));

        // Suppliers
        map.put("supplier.create", Entry.merchant("CreateSupplier", Supplier.class, "merchant.staff.manage"));
        map.put("supplier.update", Entry.merchant("UpdateSupplier", Supplier.class, "merchant.staff.manage"));
        map.put("supplier.setState", Entry.merchant("ChangeSupplierState", Supplier.class, "merchant.staff.manage"));
        map.put("supplier.setMembers", Entry.merchant("SetSupplierMembers", Supplier.class, "merchant.staff.manage"));
        map.put("supplier.revokeApiKey",
                Entry.merchant("RevokeSupplierApiKey", Supplier.class, "merchant.staff.manage"));

        // Governance
        map.put("evidence.upload", new Entry("UploadEvidence", Evidence.class, AuthMode.EVIDENCE, Set.of(), Set.of()));
        map.put("finance.reconcile",
                Entry.platform("ReconcilePaymentStatement", Reconciliation.class, "platform.reconciliation.read"));
        map.put("platform.roles", Entry.admin("GrantRoles", UserAccount.class));
        map.put("platform.userStatus", Entry.admin("ChangeUserStatus", UserAccount.class));
        map.put("identity.deleteAccount", Entry.self("DeleteAccount", UserAccount.class));
        map.put("role.create", new Entry("CreateRole", RoleDefinition.class, AuthMode.ROLE_SCOPE, Set.of(), Set.of()));
        map.put("role.update", new Entry("UpdateRole", RoleDefinition.class, AuthMode.ROLE_SCOPE, Set.of(), Set.of()));
        map.put("role.binding",
                new Entry("ChangeRoleBinding", RoleBinding.class, AuthMode.ROLE_SCOPE, Set.of(), Set.of()));

        return Collections.unmodifiableMap(map);
    }
}
