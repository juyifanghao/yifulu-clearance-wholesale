package com.yifulu.market.cases.operations;

import com.yifulu.market.cases.catalog.BulkCatalogImportCases;
import com.yifulu.market.cases.commerce.BuyerPreferenceCases;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.model.valobj.UserRoleBinding;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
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
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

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
@Service
@Transactional(readOnly = true)
public class CommandReceiptQueryService {

    public record CommandReceiptView(
            String status,
            String command,
            String idempotencyKey,
            String resultId,
            String resultType,
            String resultState,
            Instant committedAt,
            Instant serverNow,
            String quoteStatus) {}

    public enum ReceiptStatus {
        COMMITTED, NOT_FOUND
    }

    public enum QuoteStatus {
        ACTIVE, CLAIMED, EXPIRED_UNCLAIMED, UNKNOWN
    }

    private enum AuthMode {
        SELF, PLATFORM_ADMIN, PLATFORM_ANY, MERCHANT_ANY, SUPPLIER_MEMBER, OWNER_OR_MERCHANT_ANY, OWNER_MERCHANT_OR_PLATFORM, MERCHANT_OR_PLATFORM, MERCHANT_OR_SUPPLIER, ROLE_SCOPE, LISTING_REVIEW, LISTING_SUSPEND, LISTING_RESUBMIT, EVIDENCE
    }

    private record Entry(
            String internalCommand,
            Class<?> resultType,
            AuthMode authMode,
            Set<String> platformPermissions,
            Set<String> merchantPermissions) {}

    private static final Map<String, Entry> REGISTRY = buildRegistry();

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public CommandReceiptQueryService(CaseSupport support) {
        this(support, support);
    }

    @Autowired
    public CommandReceiptQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public CommandReceiptView query(Actor actor, String httpCommand, String key, String optionalQuoteId) {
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
                QuoteStatus quoteStatus = resolveQuoteStatus(tx, actor, command, quoteId, serverNow);
                return buildResponse(
                        ReceiptStatus.NOT_FOUND,
                        command,
                        idempotencyKey,
                        null,
                        null,
                        null,
                        null,
                        serverNow,
                        quoteStatus);
            }

            CommandReceipt prior = priorOpt.get();
            require(prior.ownerId().equals(actor.userId()), CommonErrorCode.FORBIDDEN);
            String expectedTypeCode = Aggregate.typeCode(entry.resultType());
            if (!expectedTypeCode.equals(prior.resultType())) {
                throw new BusinessException(CommonErrorCode.IDEMPOTENCY_TYPE_CONFLICT);
            }

            Object committed = runtime.codec().decodeReceipt(prior.resultJson(), entry.resultType());
            verifyCommittedAuthority(tx, actor, entry, committed);

            String resultId = extractResultId(committed, prior.ownerId());
            String state = committed instanceof Aggregate agg
                    ? agg.state()
                    : (committed instanceof UserRoleBinding binding
                            ? AccountLifecycleState.fromEnabled(binding.enabled()).name()
                            : (committed instanceof BulkCatalogImportCases.BulkListingImportResult bulk
                                    ? (bulk.dryRun() ? "DRY_RUN" : "COMMITTED")
                                    : ""));
            return buildResponse(
                    ReceiptStatus.COMMITTED,
                    command,
                    idempotencyKey,
                    resultId,
                    prior.resultType(),
                    state == null || state.isBlank() ? null : state,
                    prior.createdAt(),
                    serverNow,
                    null);
        });
    }

    private void preCheckAuthority(ReadRepository tx, Actor actor, Entry entry) {
        switch (entry.authMode()) {
            case SELF, OWNER_OR_MERCHANT_ANY, OWNER_MERCHANT_OR_PLATFORM, EVIDENCE -> {
                // Active authenticated account may query own receipts; committed record re-checks exact scope.
            }
            case PLATFORM_ADMIN -> authorization.role(tx, actor, PermissionCatalog.ROLE_ADMIN);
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
                boolean allowed = authorization.platformRoles(tx, actor).contains(PermissionCatalog.ROLE_ADMIN)
                        || hasAnyMerchantPermission(tx, actor, Set.of(PermissionCatalog.MERCHANT_STAFF_MANAGE));
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case LISTING_REVIEW -> authorization.platformAny(
                    tx,
                    actor,
                    Set.of(
                            PermissionCatalog.PLATFORM_CLEARANCE_REVIEW,
                            PermissionCatalog.PLATFORM_WHOLESALE_REVIEW));
            case LISTING_SUSPEND -> {
                boolean allowed = authorization.hasPlatformPermission(
                        tx, actor, PermissionCatalog.PLATFORM_CATALOG_MANAGE)
                        || hasAnyMerchantPermission(
                                tx,
                                actor,
                                Set.of(
                                        PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
                                        PermissionCatalog.MERCHANT_WHOLESALE_EDIT));
                require(allowed, CommonErrorCode.FORBIDDEN);
            }
            case LISTING_RESUBMIT -> require(
                    hasAnyMerchantPermission(
                            tx,
                            actor,
                            Set.of(
                                    PermissionCatalog.MERCHANT_CLEARANCE_EDIT,
                                    PermissionCatalog.MERCHANT_WHOLESALE_EDIT)),
                    CommonErrorCode.FORBIDDEN);
        }
    }

    private void verifyCommittedAuthority(ReadRepository tx, Actor actor, Entry entry, Object committed) {
        if (entry.authMode() == AuthMode.EVIDENCE) {
            verifyEvidenceAuthority(tx, actor, committed);
            return;
        }
        if (entry.authMode() == AuthMode.ROLE_SCOPE) {
            verifyRoleScopeAuthority(tx, actor, committed);
            return;
        }
        if (committed instanceof BulkCatalogImportCases.BulkListingImportResult bulk) {
            String merchantId = bulk.merchantId();
            require(merchantId != null && !merchantId.isBlank(), CommonErrorCode.FORBIDDEN);
            authorization.merchantAny(tx, actor, merchantId, entry.merchantPermissions());
            return;
        }
        if (entry.authMode() == AuthMode.SELF && isBuyerPreferenceReceipt(committed)) {
            return;
        }
        if (!(committed instanceof Aggregate aggregate)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        switch (entry.authMode()) {
            case SELF -> verifySelfAuthority(actor, aggregate);
            case PLATFORM_ADMIN -> authorization.role(tx, actor, PermissionCatalog.ROLE_ADMIN);
            case PLATFORM_ANY -> authorization.platformAny(tx, actor, entry.platformPermissions());
            case MERCHANT_ANY -> verifyMerchantAnyAuthority(tx, actor, entry, aggregate);
            case SUPPLIER_MEMBER -> verifySupplierMemberAuthority(tx, actor, aggregate);
            case OWNER_OR_MERCHANT_ANY -> verifyOwnerOrMerchantAuthority(tx, actor, entry, aggregate);
            case OWNER_MERCHANT_OR_PLATFORM -> verifyOwnerMerchantOrPlatformAuthority(tx, actor, entry, aggregate);
            case MERCHANT_OR_PLATFORM -> verifyMerchantOrPlatformAuthority(tx, actor, entry, aggregate);
            case MERCHANT_OR_SUPPLIER -> verifyMerchantOrSupplierAuthority(tx, actor, entry, aggregate);
            case ROLE_SCOPE -> verifyRoleScopeAuthority(tx, actor, aggregate);
            case LISTING_REVIEW, LISTING_SUSPEND, LISTING_RESUBMIT ->
                verifyListingAuthority(tx, actor, entry.authMode(), aggregate);
            case EVIDENCE -> verifyEvidenceAuthority(tx, actor, committed);
        }
    }

    private static boolean isBuyerPreferenceReceipt(Object committed) {
        return committed instanceof BuyerPreferenceCases.BuyerAddressReceipt
                || committed instanceof BuyerPreferenceCases.BuyerAddressDeleteReceipt
                || committed instanceof BuyerPreferenceCases.BuyerFavoriteToggleReceipt
                || committed instanceof BuyerPreferenceCases.BuyerFavoriteClearStaleReceipt;
    }

    private static String extractResultId(Object committed, String ownerId) {
        if (committed instanceof Aggregate aggregate) {
            return aggregate.id();
        }
        if (committed instanceof Evidence evidence) {
            return evidence.id();
        }
        if (committed instanceof UserRoleBinding binding) {
            return binding.id();
        }
        if (committed instanceof BulkCatalogImportCases.BulkListingImportResult bulk) {
            return bulk.id();
        }
        if (committed instanceof BuyerPreferenceCases.BuyerAddressReceipt addr) {
            return addr.id();
        }
        if (committed instanceof BuyerPreferenceCases.BuyerAddressDeleteReceipt deleted) {
            return deleted.id();
        }
        if (committed instanceof BuyerPreferenceCases.BuyerFavoriteToggleReceipt fav) {
            return fav.listingId();
        }
        if (committed instanceof BuyerPreferenceCases.BuyerFavoriteClearStaleReceipt) {
            return ownerId;
        }
        throw new BusinessException(CommonErrorCode.FORBIDDEN);
    }

    private void verifySelfAuthority(Actor actor, Aggregate committed) {
        if (committed instanceof UserAccount account) {
            require(account.id().equals(actor.userId()), CommonErrorCode.FORBIDDEN);
        } else if (!committed.ownerId().isBlank()) {
            authorization.owner(actor, committed);
        }
    }

    private void verifyMerchantAnyAuthority(ReadRepository tx, Actor actor, Entry entry, Aggregate committed) {
        String merchantId = committed.merchantId();
        require(!merchantId.isBlank(), CommonErrorCode.FORBIDDEN);
        authorization.merchantAny(tx, actor, merchantId, entry.merchantPermissions());
    }

    private void verifySupplierMemberAuthority(ReadRepository tx, Actor actor, Aggregate committed) {
        if (!(committed instanceof Shipment shipment)
                || shipment.fulfillmentMode() != FulfillmentMode.SUPPLIER_DROPSHIP
                || shipment.supplierId() == null
                || shipment.supplierId().isBlank()) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        require(authorization.isActiveSupplierMember(tx, actor, shipment.supplierId()), CommonErrorCode.FORBIDDEN);
    }

    private void verifyOwnerOrMerchantAuthority(ReadRepository tx, Actor actor, Entry entry, Aggregate committed) {
        if (committed.ownerId().equals(actor.userId())) {
            return;
        }
        String merchantId = committed.merchantId();
        require(
                !merchantId.isBlank()
                        && authorization.hasMerchantAny(tx, actor, merchantId, entry.merchantPermissions()),
                CommonErrorCode.FORBIDDEN);
    }

    private void verifyOwnerMerchantOrPlatformAuthority(ReadRepository tx, Actor actor, Entry entry,
            Aggregate committed) {
        if (committed.ownerId().equals(actor.userId())) {
            return;
        }
        verifyMerchantOrPlatformAuthority(tx, actor, entry, committed);
    }

    private void verifyMerchantOrPlatformAuthority(ReadRepository tx, Actor actor, Entry entry, Aggregate committed) {
        boolean platformOk = authorization.hasPlatformAny(tx, actor, entry.platformPermissions());
        boolean merchantOk = !committed.merchantId().isBlank()
                && authorization.hasMerchantAny(tx, actor, committed.merchantId(), entry.merchantPermissions());
        require(platformOk || merchantOk, CommonErrorCode.FORBIDDEN);
    }

    private void verifyMerchantOrSupplierAuthority(ReadRepository tx, Actor actor, Entry entry, Aggregate committed) {
        if (!(committed instanceof Shipment shipment)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        boolean merchantOk = !shipment.merchantId().isBlank()
                && authorization.hasMerchantAny(tx, actor, shipment.merchantId(), entry.merchantPermissions());
        boolean supplierOk = shipment.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                && shipment.supplierId() != null
                && !shipment.supplierId().isBlank()
                && authorization.isActiveSupplierMember(tx, actor, shipment.supplierId());
        require(merchantOk || supplierOk, CommonErrorCode.FORBIDDEN);
    }

    private void verifyRoleScopeAuthority(ReadRepository tx, Actor actor, Object committed) {
        String merchantId = committed instanceof UserRoleBinding binding
                ? binding.merchantId()
                : (committed instanceof Aggregate aggregate ? aggregate.merchantId() : "");
        if (merchantId.isBlank()) {
            authorization.role(tx, actor, PermissionCatalog.ROLE_ADMIN);
        } else {
            authorization.merchant(tx, actor, merchantId, PermissionCatalog.MERCHANT_STAFF_MANAGE);
        }
    }

    private void verifyListingAuthority(ReadRepository tx, Actor actor, AuthMode mode, Aggregate committed) {
        if (!(committed instanceof Listing listing)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        boolean clearance = listing.sceneEnum() == MarketScene.CLEARANCE;
        if (mode == AuthMode.LISTING_REVIEW) {
            String perm = clearance
                    ? PermissionCatalog.PLATFORM_CLEARANCE_REVIEW
                    : PermissionCatalog.PLATFORM_WHOLESALE_REVIEW;
            authorization.platform(tx, actor, perm);
            return;
        }
        String merchantPerm = clearance
                ? PermissionCatalog.MERCHANT_CLEARANCE_EDIT
                : PermissionCatalog.MERCHANT_WHOLESALE_EDIT;
        if (mode == AuthMode.LISTING_SUSPEND) {
            boolean allowed = authorization.hasPlatformPermission(tx, actor, PermissionCatalog.PLATFORM_CATALOG_MANAGE)
                    || authorization.hasMerchantPermission(tx, actor, listing.merchantId(), merchantPerm);
            require(allowed, CommonErrorCode.FORBIDDEN);
            return;
        }
        authorization.merchant(tx, actor, listing.merchantId(), merchantPerm);
    }

    private void verifyEvidenceAuthority(ReadRepository tx, Actor actor, Object committed) {
        if (!(committed instanceof Evidence evidence)) {
            throw new BusinessException(CommonErrorCode.FORBIDDEN);
        }
        authorization.owner(actor, evidence.ownerId());
        if (evidence.purposeEnum() == EvidencePurpose.WAREHOUSE_RECEIPT) {
            authorization.platform(tx, actor, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
        } else if (evidence.purposeEnum() == EvidencePurpose.INVOICE) {
            boolean platformAllowed = authorization.hasPlatformAny(
                    tx,
                    actor,
                    Set.of(
                            PermissionCatalog.PLATFORM_PAYMENT_VERIFY,
                            PermissionCatalog.PLATFORM_RECONCILIATION_READ));
            require(platformAllowed || hasInvoicingEnabledMerchantAuthority(tx, actor), CommonErrorCode.FORBIDDEN);
        }
    }

    private boolean hasInvoicingEnabledMerchantAuthority(ReadRepository tx, Actor actor) {
        var ctx = authorization.accessContext(tx, actor);
        for (var entry : ctx.merchants().entrySet()) {
            String merchantId = entry.getKey();
            boolean hasPerm = entry.getValue().owner()
                    || com.yifulu.market.cases.identity.ReadAccessPolicy.MERCHANT_INVOICE_PERMISSIONS.stream()
                            .anyMatch(entry.getValue().permissions()::contains);
            if (!hasPerm) {
                continue;
            }
            var merchant = tx.find(Merchant.class, merchantId).orElse(null);
            if (merchant != null
                    && merchant.isActive()
                    && !merchant.selfOperated()
                    && merchant.taxPolicy().supportsOnlineInvoicing()) {
                return true;
            }
        }
        return false;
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

    private QuoteStatus resolveQuoteStatus(
            ReadRepository tx, Actor actor, String command, String quoteId, Instant serverNow) {
        if (!CommandId.ORDER_PLACE.requireHttpName().equals(command) || quoteId == null) {
            return null;
        }
        return QuoteStatus.UNKNOWN;
    }

    private static CommandReceiptView buildResponse(
            ReceiptStatus status,
            String command,
            String idempotencyKey,
            String resultId,
            String resultType,
            String resultState,
            Instant committedAt,
            Instant serverNow,
            QuoteStatus quoteStatus) {
        return new CommandReceiptView(
                status.name(),
                command,
                idempotencyKey,
                resultId,
                resultType,
                resultState,
                committedAt,
                serverNow,
                quoteStatus == null ? null : quoteStatus.name());
    }

    private static void register(Map<String, Entry> map, CommandId cmd, Entry entry) {
        if (!cmd.receiptAction().equals(entry.internalCommand())) {
            throw new IllegalStateException("CommandId mismatch for " + cmd);
        }
        if (map.putIfAbsent(cmd.requireHttpName(), entry) != null) {
            throw new IllegalStateException("Duplicate CommandReceipt registry entry for " + cmd);
        }
    }

    private static void registerSelf(Map<String, Entry> map, CommandId cmd, Class<?> type) {
        register(map, cmd, new Entry(cmd.receiptAction(), type, AuthMode.SELF, Set.of(), Set.of()));
    }

    private static void registerAdmin(Map<String, Entry> map, CommandId cmd, Class<? extends Aggregate> type) {
        register(map, cmd, new Entry(cmd.receiptAction(), type, AuthMode.PLATFORM_ADMIN, Set.of(), Set.of()));
    }

    private static void registerPlatform(
            Map<String, Entry> map, CommandId cmd, Class<? extends Aggregate> type, String... perms) {
        register(map, cmd, new Entry(cmd.receiptAction(), type, AuthMode.PLATFORM_ANY, Set.of(perms), Set.of()));
    }

    private static void registerMerchant(
            Map<String, Entry> map, CommandId cmd, Class<?> type, String... perms) {
        register(map, cmd, new Entry(cmd.receiptAction(), type, AuthMode.MERCHANT_ANY, Set.of(), Set.of(perms)));
    }

    private static void registerOwnerOrMerchant(
            Map<String, Entry> map, CommandId cmd, Class<? extends Aggregate> type, String... perms) {
        register(
                map,
                cmd,
                new Entry(cmd.receiptAction(), type, AuthMode.OWNER_OR_MERCHANT_ANY, Set.of(), Set.of(perms)));
    }

    private static void registerMerchantOrPlatform(
            Map<String, Entry> map,
            CommandId cmd,
            Class<? extends Aggregate> type,
            Set<String> platformPerms,
            Set<String> merchantPerms) {
        register(
                map,
                cmd,
                new Entry(cmd.receiptAction(), type, AuthMode.MERCHANT_OR_PLATFORM, platformPerms, merchantPerms));
    }

    private static void registerMode(
            Map<String, Entry> map,
            CommandId cmd,
            Class<?> type,
            AuthMode mode,
            Set<String> merchantPerms) {
        register(map, cmd, new Entry(cmd.receiptAction(), type, mode, Set.of(), merchantPerms));
    }

    private static Map<String, Entry> buildRegistry() {
        var map = new LinkedHashMap<String, Entry>();
        registerCommerceEntries(map);
        registerPaymentEntries(map);
        registerFulfillmentEntries(map);
        registerAfterSalesEntries(map);
        registerInvoiceEntries(map);
        registerCatalogAndInventoryEntries(map);
        registerMerchantAndSupplierEntries(map);
        registerGovernanceEntries(map);
        return Collections.unmodifiableMap(map);
    }

    private static void registerCommerceEntries(Map<String, Entry> map) {
        registerSelf(map, CommandId.CART_CHANGE, Cart.class);
        registerSelf(map, CommandId.CART_BATCH_CHANGE, Cart.class);
        registerSelf(map, CommandId.QUOTATION_REQUEST, Quotation.class);
        registerMerchant(map, CommandId.QUOTATION_ISSUE, Quotation.class, PermissionCatalog.MERCHANT_QUOTE_REPLY);
        registerSelf(map, CommandId.QUOTATION_ACCEPT, Quotation.class);
        registerOwnerOrMerchant(
                map, CommandId.QUOTATION_WITHDRAW, Quotation.class, PermissionCatalog.MERCHANT_QUOTE_REPLY);
        registerSelf(map, CommandId.APPOINTMENT_REQUEST, Appointment.class);
        registerMerchant(
                map,
                CommandId.APPOINTMENT_REPLY,
                Appointment.class,
                PermissionCatalog.MERCHANT_QUOTE_REPLY,
                PermissionCatalog.MERCHANT_CLEARANCE_EDIT);
        registerOwnerOrMerchant(
                map,
                CommandId.APPOINTMENT_CANCEL,
                Appointment.class,
                PermissionCatalog.MERCHANT_QUOTE_REPLY,
                PermissionCatalog.MERCHANT_CLEARANCE_EDIT);
        registerSelf(map, CommandId.CHECKOUT_PREVIEW, CheckoutQuote.class);
        registerSelf(map, CommandId.ORDER_PLACE, TradeOrder.class);
        registerMerchant(
                map,
                CommandId.ORDER_QUOTE_FREIGHT,
                TradeOrder.class,
                PermissionCatalog.MERCHANT_ORDER_SHIP,
                PermissionCatalog.MERCHANT_QUOTE_REPLY);
        registerSelf(map, CommandId.ORDER_CONFIRM_FREIGHT, TradeOrder.class);
        register(
                map,
                CommandId.ORDER_UPDATE_SHIPPING_ADDRESS,
                new Entry(
                        CommandId.ORDER_UPDATE_SHIPPING_ADDRESS.receiptAction(),
                        TradeOrder.class,
                        AuthMode.OWNER_MERCHANT_OR_PLATFORM,
                        Set.of(
                                PermissionCatalog.PLATFORM_ORDER_READ,
                                PermissionCatalog.PLATFORM_AFTERSALES_DECIDE,
                                PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                        Set.of(PermissionCatalog.MERCHANT_ORDER_SHIP, PermissionCatalog.MERCHANT_ORDER_READ)));
        registerMerchantOrPlatform(
                map,
                CommandId.ORDER_EXTEND_PAYMENT_DEADLINE,
                TradeOrder.class,
                Set.of(PermissionCatalog.PLATFORM_ORDER_READ, PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                Set.of(PermissionCatalog.MERCHANT_ORDER_SHIP, PermissionCatalog.MERCHANT_QUOTE_REPLY));
        registerSelf(map, CommandId.BUYER_ADDRESS_SAVE, BuyerPreferenceCases.BuyerAddressReceipt.class);
        registerSelf(map, CommandId.BUYER_ADDRESS_DELETE, BuyerPreferenceCases.BuyerAddressDeleteReceipt.class);
        registerSelf(map, CommandId.BUYER_FAVORITE_TOGGLE, BuyerPreferenceCases.BuyerFavoriteToggleReceipt.class);
        registerSelf(
                map, CommandId.BUYER_FAVORITE_CLEAR_STALE, BuyerPreferenceCases.BuyerFavoriteClearStaleReceipt.class);
    }

    private static void registerPaymentEntries(Map<String, Entry> map) {
        registerSelf(map, CommandId.ORDER_CANCEL, TradeOrder.class);
        registerSelf(map, CommandId.PAYMENT_CREATE, PaymentOrder.class);
        registerSelf(map, CommandId.PAYMENT_VOUCHER, PaymentVoucher.class);
        registerPlatform(
                map, CommandId.PAYMENT_VERIFY_BANK, PaymentVoucher.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
        registerPlatform(
                map, CommandId.PAYMENT_CLAIM_BANK, PaymentOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
        registerPlatform(
                map, CommandId.PAYMENT_TEST_CONFIRM, PaymentOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
        registerPlatform(
                map, CommandId.PAYMENT_CLOSE_UNPAID, TradeOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
        registerPlatform(
                map, CommandId.PAYMENT_REVERSE_LATE, RefundOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
        registerPlatform(
                map,
                CommandId.WECHAT_REFUND_ABNORMAL_RESOLVE,
                RefundOrder.class,
                PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
    }

    private static void registerFulfillmentEntries(Map<String, Entry> map) {
        registerMerchant(map, CommandId.SHIPMENT_CREATE, Shipment.class, PermissionCatalog.MERCHANT_ORDER_SHIP);
        registerSelf(map, CommandId.SHIPMENT_RECEIVE, Shipment.class);
        registerPlatform(
                map,
                CommandId.SHIPMENT_ATTRIBUTE_HISTORICAL_REFUND,
                Shipment.class,
                PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
        registerMerchant(map, CommandId.SHIPMENT_PICKUP, Shipment.class, PermissionCatalog.MERCHANT_PICKUP_VERIFY);
        registerMerchant(
                map, CommandId.SHIPMENT_EXTEND_PICKUP, Shipment.class, PermissionCatalog.MERCHANT_ORDER_SHIP);
        registerMode(
                map,
                CommandId.SHIPMENT_CORRECT_TRACKING,
                Shipment.class,
                AuthMode.MERCHANT_OR_SUPPLIER,
                Set.of(PermissionCatalog.MERCHANT_ORDER_SHIP));
        registerMode(map, CommandId.DISPATCH_SHIP, Shipment.class, AuthMode.SUPPLIER_MEMBER, Set.of());
        registerPlatform(
                map,
                CommandId.WECHAT_SHIPPING_RETRY,
                WechatShippingSync.class,
                PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
    }

    private static void registerAfterSalesEntries(Map<String, Entry> map) {
        registerSelf(map, CommandId.AFTERSALES_OPEN, AfterSalesCase.class);
        registerSelf(map, CommandId.AFTERSALES_CONFIRM_COUNTER, AfterSalesCase.class);
        registerMerchantOrPlatform(
                map,
                CommandId.AFTERSALES_REVIEW,
                AfterSalesCase.class,
                Set.of(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE),
                Set.of(PermissionCatalog.MERCHANT_AFTERSALES_REVIEW));
        registerPlatform(
                map,
                CommandId.AFTERSALES_ATTRIBUTE_REFUND_SOURCE,
                AfterSalesCase.class,
                PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
        registerSelf(map, CommandId.AFTERSALES_DISPUTE, AfterSalesCase.class);
        registerSelf(map, CommandId.AFTERSALES_WITHDRAW, AfterSalesCase.class);
        registerSelf(map, CommandId.AFTERSALES_RETURN, AfterSalesCase.class);
        registerMerchant(
                map, CommandId.AFTERSALES_INSPECT, AfterSalesCase.class, PermissionCatalog.MERCHANT_AFTERSALES_REVIEW);
        registerMerchantOrPlatform(
                map,
                CommandId.REFUND_REQUEST,
                RefundOrder.class,
                Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                Set.of(PermissionCatalog.MERCHANT_REFUND_REQUEST));
        registerPlatform(
                map, CommandId.REFUND_CONFIRM, RefundOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
        registerPlatform(map, CommandId.REFUND_CANCEL, RefundOrder.class, PermissionCatalog.PLATFORM_PAYMENT_VERIFY);
    }

    private static void registerInvoiceEntries(Map<String, Entry> map) {
        registerSelf(map, CommandId.INVOICE_PROFILE_SAVE, InvoiceProfile.class);
        registerSelf(map, CommandId.INVOICE_PROFILE_DELETE, InvoiceProfile.class);
        registerSelf(map, CommandId.INVOICE_REQUEST, InvoiceRequest.class);
        registerMerchantOrPlatform(
                map,
                CommandId.INVOICE_ISSUE,
                InvoiceRequest.class,
                Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                com.yifulu.market.cases.identity.ReadAccessPolicy.MERCHANT_INVOICE_PERMISSIONS);
        registerMerchantOrPlatform(
                map,
                CommandId.INVOICE_REJECT,
                InvoiceRequest.class,
                Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                com.yifulu.market.cases.identity.ReadAccessPolicy.MERCHANT_INVOICE_PERMISSIONS);
        registerMerchantOrPlatform(
                map,
                CommandId.INVOICE_MARK_RED_FLUSHED,
                InvoiceRequest.class,
                Set.of(PermissionCatalog.PLATFORM_PAYMENT_VERIFY),
                com.yifulu.market.cases.identity.ReadAccessPolicy.MERCHANT_INVOICE_PERMISSIONS);
    }

    private static void registerCatalogAndInventoryEntries(Map<String, Entry> map) {
        registerMerchant(
                map, CommandId.CLEARANCE_CREATE, ClearanceLot.class, PermissionCatalog.MERCHANT_CLEARANCE_CREATE);
        registerMerchant(
                map, CommandId.CLEARANCE_REVISE, ClearanceLot.class, PermissionCatalog.MERCHANT_CLEARANCE_EDIT);
        registerMerchant(
                map, CommandId.WHOLESALE_CREATE, WholesaleOffer.class, PermissionCatalog.MERCHANT_WHOLESALE_CREATE);
        registerMerchant(
                map, CommandId.WHOLESALE_REVISE, WholesaleOffer.class, PermissionCatalog.MERCHANT_WHOLESALE_EDIT);
        registerMerchant(
                map, CommandId.WHOLESALE_MIXED, MixedBatchPolicy.class, PermissionCatalog.MERCHANT_WHOLESALE_CREATE);
        registerMerchant(
                map, CommandId.WHOLESALE_REPRICE, WholesaleOffer.class, PermissionCatalog.MERCHANT_WHOLESALE_EDIT);
        registerMerchant(
                map,
                CommandId.LISTING_BATCH_IMPORT,
                BulkCatalogImportCases.BulkListingImportResult.class,
                PermissionCatalog.MERCHANT_WHOLESALE_CREATE,
                PermissionCatalog.MERCHANT_CLEARANCE_CREATE);
        registerMode(map, CommandId.LISTING_REVIEW, Listing.class, AuthMode.LISTING_REVIEW, Set.of());
        registerMode(map, CommandId.LISTING_SUSPEND, Listing.class, AuthMode.LISTING_SUSPEND, Set.of());
        registerMode(map, CommandId.LISTING_ARCHIVE, Listing.class, AuthMode.LISTING_SUSPEND, Set.of());
        registerMode(map, CommandId.LISTING_RESUBMIT, Listing.class, AuthMode.LISTING_RESUBMIT, Set.of());
        registerMerchant(
                map, CommandId.INVENTORY_ADJUST, InventoryItem.class, PermissionCatalog.MERCHANT_INVENTORY_ADJUST);
    }

    private static void registerMerchantAndSupplierEntries(Map<String, Entry> map) {
        registerSelf(map, CommandId.MERCHANT_APPLY, Merchant.class);
        registerPlatform(
                map, CommandId.MERCHANT_REVIEW, Merchant.class, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
        registerPlatform(
                map, CommandId.MERCHANT_SELLER_TYPE, Merchant.class, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
        registerSelf(map, CommandId.MERCHANT_RESUBMIT, Merchant.class);
        registerPlatform(
                map, CommandId.MERCHANT_SUSPEND, Merchant.class, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
        registerPlatform(
                map, CommandId.MERCHANT_RESTORE, Merchant.class, PermissionCatalog.PLATFORM_MERCHANT_REVIEW);
        registerMerchant(map, CommandId.MERCHANT_STOREFRONT, Storefront.class, PermissionCatalog.MERCHANT_SHOP_EDIT);
        registerMerchant(map, CommandId.MERCHANT_TAX_POLICY, Merchant.class, PermissionCatalog.MERCHANT_SHOP_EDIT);
        registerMerchant(
                map, CommandId.MERCHANT_FREIGHT_POLICY, Storefront.class, PermissionCatalog.MERCHANT_SHOP_EDIT);
        registerMerchant(
                map,
                CommandId.MERCHANT_PICKUP_POINT_CREATE,
                PickupPoint.class,
                PermissionCatalog.MERCHANT_SHOP_EDIT,
                PermissionCatalog.MERCHANT_ORDER_SHIP,
                PermissionCatalog.MERCHANT_PICKUP_VERIFY);
        registerMerchant(
                map,
                CommandId.MERCHANT_PICKUP_POINT_UPDATE,
                PickupPoint.class,
                PermissionCatalog.MERCHANT_SHOP_EDIT,
                PermissionCatalog.MERCHANT_ORDER_SHIP,
                PermissionCatalog.MERCHANT_PICKUP_VERIFY);
        registerMerchant(map, CommandId.MERCHANT_MEMBER, Merchant.class, PermissionCatalog.MERCHANT_STAFF_MANAGE);
        registerPlatform(map, CommandId.CATEGORY_SAVE, Category.class, PermissionCatalog.PLATFORM_CATALOG_MANAGE);
        registerMerchant(map, CommandId.SUPPLIER_CREATE, Supplier.class, PermissionCatalog.MERCHANT_STAFF_MANAGE);
        registerMerchant(map, CommandId.SUPPLIER_UPDATE, Supplier.class, PermissionCatalog.MERCHANT_STAFF_MANAGE);
        registerMerchant(map, CommandId.SUPPLIER_SET_STATE, Supplier.class, PermissionCatalog.MERCHANT_STAFF_MANAGE);
        registerMerchant(
                map, CommandId.SUPPLIER_SET_MEMBERS, Supplier.class, PermissionCatalog.MERCHANT_STAFF_MANAGE);
        registerMerchant(
                map, CommandId.SUPPLIER_REVOKE_API_KEY, Supplier.class, PermissionCatalog.MERCHANT_STAFF_MANAGE);
    }

    private static void registerGovernanceEntries(Map<String, Entry> map) {
        registerMode(map, CommandId.EVIDENCE_UPLOAD, Evidence.class, AuthMode.EVIDENCE, Set.of());
        registerPlatform(
                map,
                CommandId.FINANCE_RECONCILE,
                Reconciliation.class,
                PermissionCatalog.PLATFORM_RECONCILIATION_READ);
        registerAdmin(map, CommandId.PLATFORM_ROLES, UserAccount.class);
        registerAdmin(map, CommandId.PLATFORM_USER_STATUS, UserAccount.class);
        registerSelf(map, CommandId.IDENTITY_DELETE_ACCOUNT, UserAccount.class);
        registerMode(map, CommandId.ROLE_BINDING, UserRoleBinding.class, AuthMode.ROLE_SCOPE, Set.of());
    }
}
