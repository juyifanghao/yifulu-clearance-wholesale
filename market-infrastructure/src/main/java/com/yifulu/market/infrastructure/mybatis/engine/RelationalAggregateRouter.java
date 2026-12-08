package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.adapter.repository.ListingCatalogIndex;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisCategoryRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisClearanceLotRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisInventoryItemRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisListingRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisMixedBatchPolicyRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisStockReservationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisWholesaleOfferRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisAfterSalesCaseRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisFulfillmentDispatchRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisInvoiceProfileRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisInvoiceRequestRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisShipmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.fulfillment.MyBatisWechatShippingSyncRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisRbacRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisSessionRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserAccountRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.identity.PermissionRevisionRow;
import com.yifulu.market.infrastructure.mybatis.identity.RbacMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantMapper;
import com.yifulu.market.infrastructure.mybatis.merchant.MerchantRow;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisPickupPointRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisStorefrontRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.merchant.MyBatisSupplierRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisAuditLogRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisCommandReceiptRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisEvidenceRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisInboxEntryRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisOutboxEventRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisReconciliationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisReviewRecordRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisSchedulerLeaseRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentVoucherRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisRefundOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisUniqueClaimRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.CartItemRow;
import com.yifulu.market.infrastructure.mybatis.trade.CartMapper;
import com.yifulu.market.infrastructure.mybatis.trade.CartRow;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisAppointmentRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisCheckoutQuoteRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisQuotationRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisTradeOrderRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.trade.TradeTransactionManager;
import com.yifulu.market.infrastructure.persistence.PersistenceErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import com.yifulu.market.domain.identity.adapter.repository.RelationalAccessContext;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointEntityRow;
import com.yifulu.market.infrastructure.mybatis.merchant.PickupPointMapper;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSession;

/**
 * 全 38 个领域聚合的统一 MyBatis 关系型路由分发器。
 *
 * <p>复用了阶段 2 已封板的 7 个业务域 MyBatis 仓储适配器，并在统一事务会话内精确对齐
 * {@code Repository.save(aggregate, expectedVersion)}、{@code find} 与 {@code findForUpdate} 语义。
 */
final class RelationalAggregateRouter {
    private static final String TABLE_MERCHANT = "merchant";
    private static final String COL_LEGAL_NAME = "legal_name_enc";
    private static final String COL_QUALIFICATION = "qualification_ref_enc";
    private static final String COL_PAYEE_REF = "payee_ref_enc";

    private final FieldCryptoSupport cryptoSupport;
    private final Clock clock;
    private final MyBatisUserAccountRelationalRepository users;
    private final MyBatisSessionRelationalRepository sessions;
    private final MyBatisRbacRelationalRepository rbac;
    private final MyBatisStorefrontRelationalRepository storefronts;
    private final MyBatisPickupPointRelationalRepository pickupPoints;
    private final MyBatisSupplierRelationalRepository suppliers;
    private final MyBatisQuotationRelationalRepository quotations;
    private final MyBatisCheckoutQuoteRelationalRepository checkoutQuotes;
    private final MyBatisTradeOrderRelationalRepository tradeOrders;
    private final MyBatisAppointmentRelationalRepository appointments;
    private final MyBatisPaymentOrderRelationalRepository paymentOrders;
    private final MyBatisPaymentVoucherRelationalRepository paymentVouchers;
    private final MyBatisRefundOrderRelationalRepository refundOrders;
    private final MyBatisUniqueClaimRelationalRepository uniqueClaims;
    private final MyBatisFulfillmentDispatchRelationalRepository dispatches;
    private final MyBatisShipmentRelationalRepository shipments;
    private final MyBatisWechatShippingSyncRelationalRepository wechatShippingSyncs;
    private final MyBatisAfterSalesCaseRelationalRepository afterSalesCases;
    private final MyBatisInvoiceProfileRelationalRepository invoiceProfiles;
    private final MyBatisInvoiceRequestRelationalRepository invoiceRequests;
    private final MyBatisEvidenceRelationalRepository evidences;
    private final MyBatisReviewRecordRelationalRepository reviewRecords;
    private final MyBatisReconciliationRelationalRepository reconciliations;
    private final MyBatisCommandReceiptRelationalRepository commandReceipts;
    private final MyBatisOutboxEventRelationalRepository outboxEvents;
    private final MyBatisInboxEntryRelationalRepository inboxEntries;
    private final MyBatisAuditLogRelationalRepository auditLogs;
    private final MyBatisSchedulerLeaseRelationalRepository schedulerLeases;
    private final RelationalBatchHydrator batchHydrator;

    RelationalAggregateRouter(
            TransactionBoundSqlSessionFactory boundFactory,
            TradeTransactionManager tradeTxManager,
            FieldCryptoSupport cryptoSupport,
            Clock clock) {
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.users = new MyBatisUserAccountRelationalRepository(boundFactory, cryptoSupport, clock);
        this.sessions = new MyBatisSessionRelationalRepository(boundFactory, clock);
        this.rbac = new MyBatisRbacRelationalRepository(boundFactory, cryptoSupport, clock);
        this.storefronts = new MyBatisStorefrontRelationalRepository(boundFactory, cryptoSupport);
        this.pickupPoints = new MyBatisPickupPointRelationalRepository(boundFactory, cryptoSupport);
        this.suppliers = new MyBatisSupplierRelationalRepository(boundFactory, cryptoSupport);
        this.quotations = new MyBatisQuotationRelationalRepository(tradeTxManager, cryptoSupport, clock);
        this.checkoutQuotes = new MyBatisCheckoutQuoteRelationalRepository(tradeTxManager, cryptoSupport, clock);
        this.tradeOrders = new MyBatisTradeOrderRelationalRepository(tradeTxManager, cryptoSupport, clock);
        this.appointments = new MyBatisAppointmentRelationalRepository(tradeTxManager, cryptoSupport, clock);
        this.paymentOrders = new MyBatisPaymentOrderRelationalRepository(boundFactory, cryptoSupport);
        this.paymentVouchers = new MyBatisPaymentVoucherRelationalRepository(boundFactory, cryptoSupport);
        this.refundOrders = new MyBatisRefundOrderRelationalRepository(boundFactory, cryptoSupport);
        this.uniqueClaims = new MyBatisUniqueClaimRelationalRepository(boundFactory);
        this.dispatches = new MyBatisFulfillmentDispatchRelationalRepository(boundFactory, cryptoSupport);
        this.shipments = new MyBatisShipmentRelationalRepository(boundFactory, cryptoSupport);
        this.wechatShippingSyncs = new MyBatisWechatShippingSyncRelationalRepository(boundFactory, cryptoSupport);
        this.afterSalesCases = new MyBatisAfterSalesCaseRelationalRepository(boundFactory);
        this.invoiceProfiles = new MyBatisInvoiceProfileRelationalRepository(boundFactory, cryptoSupport);
        this.invoiceRequests = new MyBatisInvoiceRequestRelationalRepository(boundFactory, cryptoSupport);
        this.evidences = new MyBatisEvidenceRelationalRepository(boundFactory);
        this.reviewRecords = new MyBatisReviewRecordRelationalRepository(boundFactory, cryptoSupport);
        this.reconciliations = new MyBatisReconciliationRelationalRepository(boundFactory, cryptoSupport);
        this.commandReceipts = new MyBatisCommandReceiptRelationalRepository(boundFactory, cryptoSupport);
        this.outboxEvents = new MyBatisOutboxEventRelationalRepository(boundFactory);
        this.inboxEntries = new MyBatisInboxEntryRelationalRepository(boundFactory);
        this.auditLogs = new MyBatisAuditLogRelationalRepository(boundFactory);
        this.schedulerLeases = new MyBatisSchedulerLeaseRelationalRepository(boundFactory);
        this.batchHydrator = new RelationalBatchHydrator(cryptoSupport, this);
    }

    MyBatisUniqueClaimRelationalRepository uniqueClaims() {
        return uniqueClaims;
    }

    <T extends Aggregate> Map<String, T> findAllByIds(
            SqlSession session, Class<T> type, Collection<String> ids) {
        return batchHydrator.findAllByIds(session, type, ids);
    }

    List<Shipment> findDropshipShipmentsByOrderIds(
            SqlSession session, String merchantId, Collection<String> orderIds) {
        return batchHydrator.findDropshipShipmentsByOrderIds(session, merchantId, orderIds);
    }

    Optional<RelationalAccessContext> loadAccessContext(String userId) {
        return rbac.loadAccessContext(userId);
    }

    List<PickupPoint> listEnabledPickupPointsPage(
            SqlSession session, String merchantId, String afterId, int limit) {
        List<PickupPointEntityRow> rows = session.getMapper(PickupPointMapper.class)
                .selectEnabledByMerchantKeyset(merchantId, afterId, limit);
        if (rows.isEmpty()) {
            return List.of();
        }
        var result = new ArrayList<PickupPoint>(rows.size());
        for (PickupPointEntityRow row : rows) {
            result.add(RelationalBatchConverters.toPickupPoint(cryptoSupport, row));
        }
        return List.copyOf(result);
    }

    @SuppressWarnings("unchecked")
    <T extends Aggregate> Optional<T> find(SqlSession session, Class<T> type, String id) {
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        Optional<? extends Aggregate> found = switch (table) {
            case USER_ACCOUNT, SESSION, ROLE_DEFINITION, ROLE_BINDING, PERMISSION_REVISION,
                    MERCHANT, STOREFRONT, PICKUP_POINT, SUPPLIER ->
                findIdentityOrMerchant(session, table, id);
            case CATEGORY, INVENTORY_ITEM, LISTING, CLEARANCE_LOT, MIXED_BATCH_POLICY,
                    WHOLESALE_OFFER, STOCK_RESERVATION ->
                findCatalogOrInventory(session, table, id);
            case CART, QUOTATION, CHECKOUT_QUOTE, TRADE_ORDER, APPOINTMENT,
                    PAYMENT_ORDER, PAYMENT_VOUCHER, REFUND_ORDER ->
                findTradeOrPayment(session, table, id);
            case FULFILLMENT_DISPATCH, SHIPMENT, WECHAT_SHIPPING_SYNC, AFTER_SALES_CASE,
                    INVOICE_PROFILE, INVOICE_REQUEST ->
                findFulfillmentOrInvoice(table, id);
            case EVIDENCE, REVIEW_RECORD, RECONCILIATION, COMMAND_RECEIPT,
                    OUTBOX_EVENT, INBOX_ENTRY, AUDIT_ENTRY, SCHEDULER_LEASE ->
                findOperations(table, id);
        };
        return (Optional<T>) found;
    }

    @SuppressWarnings("unchecked")
    <T extends Aggregate> Optional<T> findForUpdate(SqlSession session, Class<T> type, String id) {
        if (id == null || id.isBlank()) {
            return Optional.empty();
        }
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        Optional<? extends Aggregate> nativeLocked = tryNativeFindForUpdate(session, table, id);
        if (nativeLocked != null) {
            return (Optional<T>) nativeLocked;
        }
        String lockedKey = session.getMapper(RelationalEngineWriteMapper.class).lockRowById(table, id);
        if (lockedKey == null) {
            return Optional.empty();
        }
        return find(session, type, id);
    }

    void save(SqlSession session, Aggregate aggregate, long expectedVersion) {
        Objects.requireNonNull(aggregate, "aggregate");
        BusinessException.require(
                expectedVersion == -1L ? aggregate.version() == 0L : aggregate.version() > expectedVersion,
                PersistenceErrorCode.INVALID_AGGREGATE_VERSION);
        RelationalAggregateTable table = RelationalAggregateTable.of(aggregate.getClass());
        switch (table) {
            case USER_ACCOUNT, SESSION, ROLE_DEFINITION, ROLE_BINDING, PERMISSION_REVISION,
                    MERCHANT, STOREFRONT, PICKUP_POINT, SUPPLIER ->
                saveIdentityOrMerchant(session, table, aggregate, expectedVersion);
            case CATEGORY, INVENTORY_ITEM, LISTING, CLEARANCE_LOT, MIXED_BATCH_POLICY,
                    WHOLESALE_OFFER, STOCK_RESERVATION ->
                saveCatalogOrInventory(session, table, aggregate, expectedVersion);
            case CART, QUOTATION, CHECKOUT_QUOTE, TRADE_ORDER, APPOINTMENT,
                    PAYMENT_ORDER, PAYMENT_VOUCHER, REFUND_ORDER ->
                saveTradeOrPayment(session, table, aggregate, expectedVersion);
            case FULFILLMENT_DISPATCH, SHIPMENT, WECHAT_SHIPPING_SYNC, AFTER_SALES_CASE,
                    INVOICE_PROFILE, INVOICE_REQUEST ->
                saveFulfillmentOrInvoice(table, aggregate, expectedVersion);
            case EVIDENCE, REVIEW_RECORD, RECONCILIATION, COMMAND_RECEIPT,
                    OUTBOX_EVENT, INBOX_ENTRY, AUDIT_ENTRY, SCHEDULER_LEASE ->
                saveOperations(session, table, aggregate, expectedVersion);
        }
    }

    private Optional<? extends Aggregate> tryNativeFindForUpdate(
            SqlSession session, RelationalAggregateTable table, String id) {
        return switch (table) {
            case INVENTORY_ITEM -> new MyBatisInventoryItemRelationalRepository(session).findByIdForUpdate(id);
            case STOCK_RESERVATION -> new MyBatisStockReservationRelationalRepository(session).findByIdForUpdate(id);
            case CHECKOUT_QUOTE -> checkoutQuotes.findByIdForUpdate(id);
            case TRADE_ORDER -> tradeOrders.findByIdForUpdate(id);
            case PAYMENT_ORDER -> paymentOrders.findByIdForUpdate(id);
            case PAYMENT_VOUCHER -> paymentVouchers.findByIdForUpdate(id);
            case REFUND_ORDER -> refundOrders.findByIdForUpdate(id);
            case FULFILLMENT_DISPATCH -> dispatches.findByIdForUpdate(id);
            case SHIPMENT -> shipments.findByIdForUpdate(id);
            case WECHAT_SHIPPING_SYNC -> wechatShippingSyncs.findByIdForUpdate(id);
            case AFTER_SALES_CASE -> afterSalesCases.findByIdForUpdate(id);
            case INVOICE_REQUEST -> invoiceRequests.findByIdForUpdate(id);
            case OUTBOX_EVENT -> outboxEvents.findByIdForUpdate(id);
            default -> null;
        };
    }

    private Optional<? extends Aggregate> findIdentityOrMerchant(
            SqlSession session, RelationalAggregateTable table, String id) {
        return switch (table) {
            case USER_ACCOUNT -> users.findById(id);
            case SESSION -> sessions.findById(id);
            case ROLE_DEFINITION -> rbac.findRoleDefinitionById(id);
            case ROLE_BINDING -> rbac.findRoleBindingById(id);
            case PERMISSION_REVISION -> findPermissionRevisionById(session, id);
            case MERCHANT -> findMerchantById(session, id);
            case STOREFRONT -> storefronts.findByMerchantId(id);
            case PICKUP_POINT -> pickupPoints.findById(id);
            case SUPPLIER -> suppliers.findById(id);
            default -> Optional.empty();
        };
    }

    private Optional<? extends Aggregate> findCatalogOrInventory(
            SqlSession session, RelationalAggregateTable table, String id) {
        return switch (table) {
            case CATEGORY -> new MyBatisCategoryRelationalRepository(session).findByCode(id);
            case INVENTORY_ITEM -> new MyBatisInventoryItemRelationalRepository(session).findById(id);
            case LISTING -> new MyBatisListingRelationalRepository(session).findById(id);
            case CLEARANCE_LOT -> new MyBatisClearanceLotRelationalRepository(session).findById(id);
            case MIXED_BATCH_POLICY -> new MyBatisMixedBatchPolicyRelationalRepository(session).findById(id);
            case WHOLESALE_OFFER -> new MyBatisWholesaleOfferRelationalRepository(session).findById(id);
            case STOCK_RESERVATION -> new MyBatisStockReservationRelationalRepository(session).findById(id);
            default -> Optional.empty();
        };
    }

    private Optional<? extends Aggregate> findTradeOrPayment(
            SqlSession session, RelationalAggregateTable table, String id) {
        return switch (table) {
            case CART -> findCartById(session, id);
            case QUOTATION -> quotations.findById(id);
            case CHECKOUT_QUOTE -> checkoutQuotes.findById(id);
            case TRADE_ORDER -> tradeOrders.findById(id);
            case APPOINTMENT -> appointments.findById(id);
            case PAYMENT_ORDER -> paymentOrders.findById(id);
            case PAYMENT_VOUCHER -> paymentVouchers.findById(id);
            case REFUND_ORDER -> refundOrders.findById(id);
            default -> Optional.empty();
        };
    }

    private Optional<? extends Aggregate> findFulfillmentOrInvoice(RelationalAggregateTable table, String id) {
        return switch (table) {
            case FULFILLMENT_DISPATCH -> dispatches.findById(id);
            case SHIPMENT -> shipments.findById(id);
            case WECHAT_SHIPPING_SYNC -> wechatShippingSyncs.findById(id);
            case AFTER_SALES_CASE -> afterSalesCases.findById(id);
            case INVOICE_PROFILE -> invoiceProfiles.findById(id);
            case INVOICE_REQUEST -> invoiceRequests.findById(id);
            default -> Optional.empty();
        };
    }

    private Optional<? extends Aggregate> findOperations(RelationalAggregateTable table, String id) {
        return switch (table) {
            case EVIDENCE -> evidences.findById(id);
            case REVIEW_RECORD -> reviewRecords.findById(id);
            case RECONCILIATION -> reconciliations.findById(id);
            case COMMAND_RECEIPT -> commandReceipts.findById(id);
            case OUTBOX_EVENT -> outboxEvents.findById(id);
            case INBOX_ENTRY -> inboxEntries.findById(id);
            case AUDIT_ENTRY -> auditLogs.findById(id);
            case SCHEDULER_LEASE -> schedulerLeases.findById(id);
            default -> Optional.empty();
        };
    }

    private void saveIdentityOrMerchant(
            SqlSession session, RelationalAggregateTable table, Aggregate aggregate, long expectedVersion) {
        boolean isInsert = expectedVersion == -1L;
        switch (table) {
            case USER_ACCOUNT -> {
                UserAccount account = (UserAccount) aggregate;
                if (isInsert) {
                    users.insert(account);
                } else {
                    users.updateWithOptimisticLock(account, expectedVersion);
                }
            }
            case SESSION -> {
                Session userSession = (Session) aggregate;
                if (isInsert) {
                    sessions.insert(userSession);
                } else {
                    sessions.updateWithOptimisticLock(userSession, expectedVersion);
                }
            }
            case ROLE_DEFINITION -> {
                RoleDefinition role = (RoleDefinition) aggregate;
                if (isInsert) {
                    rbac.insertRoleDefinition(role);
                } else {
                    rbac.updateRoleDefinitionWithOptimisticLock(role, expectedVersion);
                }
            }
            case ROLE_BINDING -> {
                RoleBinding binding = (RoleBinding) aggregate;
                if (isInsert) {
                    rbac.insertRoleBinding(binding);
                } else {
                    rbac.updateRoleBindingWithOptimisticLock(binding, expectedVersion);
                }
            }
            case PERMISSION_REVISION ->
                savePermissionRevision(session, (PermissionRevision) aggregate, expectedVersion);
            case MERCHANT -> saveMerchant(session, (Merchant) aggregate, expectedVersion);
            case STOREFRONT -> storefronts.upsertWithOptimisticLock((Storefront) aggregate, expectedVersion);
            case PICKUP_POINT -> {
                PickupPoint point = (PickupPoint) aggregate;
                if (isInsert) {
                    pickupPoints.insert(point);
                } else {
                    pickupPoints.updateWithOptimisticLock(point, expectedVersion);
                }
            }
            case SUPPLIER -> {
                Supplier supplier = (Supplier) aggregate;
                if (isInsert) {
                    suppliers.insert(supplier);
                } else {
                    suppliers.updateWithOptimisticLock(supplier, expectedVersion);
                }
            }
            default -> throw new IllegalStateException("未处理的身份或商家聚合: " + table);
        }
    }

    private void saveCatalogOrInventory(
            SqlSession session, RelationalAggregateTable table, Aggregate aggregate, long expectedVersion) {
        boolean isInsert = expectedVersion == -1L;
        switch (table) {
            case CATEGORY -> {
                long categoryExpected = isInsert ? 0L : expectedVersion;
                new MyBatisCategoryRelationalRepository(session)
                        .upsertWithOptimisticLock((Category) aggregate, categoryExpected);
            }
            case INVENTORY_ITEM -> {
                var repo = new MyBatisInventoryItemRelationalRepository(session);
                InventoryItem item = (InventoryItem) aggregate;
                if (isInsert) {
                    repo.insert(item);
                } else {
                    repo.updateWithOptimisticLock(item, expectedVersion);
                }
            }
            case LISTING -> saveListing(session, (Listing) aggregate, expectedVersion);
            case CLEARANCE_LOT -> saveClearanceLot(session, (ClearanceLot) aggregate, expectedVersion);
            case MIXED_BATCH_POLICY -> {
                var repo = new MyBatisMixedBatchPolicyRelationalRepository(session);
                MixedBatchPolicy policy = (MixedBatchPolicy) aggregate;
                if (isInsert) {
                    repo.insert(policy);
                } else {
                    repo.updateWithOptimisticLock(policy, expectedVersion);
                }
            }
            case WHOLESALE_OFFER -> saveWholesaleOffer(session, (WholesaleOffer) aggregate, expectedVersion);
            case STOCK_RESERVATION -> {
                var repo = new MyBatisStockReservationRelationalRepository(session);
                StockReservation reservation = (StockReservation) aggregate;
                if (isInsert) {
                    repo.insert(reservation);
                } else {
                    repo.updateWithOptimisticLock(reservation, expectedVersion);
                }
            }
            default -> throw new IllegalStateException("未处理的商品或库存聚合: " + table);
        }
    }

    private void saveTradeOrPayment(
            SqlSession session, RelationalAggregateTable table, Aggregate aggregate, long expectedVersion) {
        boolean isInsert = expectedVersion == -1L;
        switch (table) {
            case CART -> saveCart(session, (Cart) aggregate, expectedVersion);
            case QUOTATION -> {
                Quotation quotation = (Quotation) aggregate;
                if (isInsert) {
                    quotations.insert(quotation);
                } else {
                    quotations.updateWithOptimisticLock(quotation, expectedVersion);
                }
            }
            case CHECKOUT_QUOTE -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                checkoutQuotes.insert((CheckoutQuote) aggregate);
            }
            case TRADE_ORDER -> {
                TradeOrder order = (TradeOrder) aggregate;
                if (isInsert) {
                    tradeOrders.insert(order);
                } else {
                    tradeOrders.updateWithOptimisticLock(order, expectedVersion);
                }
            }
            case APPOINTMENT -> {
                Appointment appointment = (Appointment) aggregate;
                if (isInsert) {
                    appointments.insert(appointment);
                } else {
                    appointments.updateWithOptimisticLock(appointment, expectedVersion);
                }
            }
            case PAYMENT_ORDER, PAYMENT_VOUCHER, REFUND_ORDER ->
                savePayment(table, aggregate, isInsert, expectedVersion);
            default -> throw new IllegalStateException("未处理的交易或支付聚合: " + table);
        }
    }

    private void savePayment(RelationalAggregateTable table, Aggregate aggregate, boolean isInsert,
            long expectedVersion) {
        switch (table) {
            case PAYMENT_ORDER -> {
                PaymentOrder payment = (PaymentOrder) aggregate;
                if (isInsert) {
                    paymentOrders.insert(payment, null);
                } else {
                    paymentOrders.updateWithOptimisticLock(payment, expectedVersion, null);
                }
            }
            case PAYMENT_VOUCHER -> {
                PaymentVoucher voucher = (PaymentVoucher) aggregate;
                if (isInsert) {
                    paymentVouchers.insert(voucher);
                } else {
                    paymentVouchers.updateWithOptimisticLock(voucher, expectedVersion);
                }
            }
            case REFUND_ORDER -> {
                RefundOrder refund = (RefundOrder) aggregate;
                if (isInsert) {
                    refundOrders.insert(refund, null, null);
                } else {
                    refundOrders.updateWithOptimisticLock(refund, expectedVersion, null, null);
                }
            }
            default -> throw new IllegalStateException("未处理的支付聚合: " + table);
        }
    }

    private void saveFulfillmentOrInvoice(RelationalAggregateTable table, Aggregate aggregate, long expectedVersion) {
        boolean isInsert = expectedVersion == -1L;
        switch (table) {
            case FULFILLMENT_DISPATCH -> {
                FulfillmentDispatch dispatch = (FulfillmentDispatch) aggregate;
                if (isInsert) {
                    dispatches.insert(dispatch);
                } else {
                    dispatches.updateWithOptimisticLock(dispatch, expectedVersion);
                }
            }
            case SHIPMENT -> {
                Shipment shipment = (Shipment) aggregate;
                if (isInsert) {
                    shipments.insert(shipment);
                } else {
                    shipments.updateWithOptimisticLock(shipment, expectedVersion);
                }
            }
            case WECHAT_SHIPPING_SYNC -> {
                WechatShippingSync sync = (WechatShippingSync) aggregate;
                if (isInsert) {
                    wechatShippingSyncs.insert(sync);
                } else {
                    wechatShippingSyncs.updateWithOptimisticLock(sync, expectedVersion);
                }
            }
            case AFTER_SALES_CASE -> {
                AfterSalesCase normalized = stripTransitionalAfterSalesFields((AfterSalesCase) aggregate);
                if (isInsert) {
                    afterSalesCases.insert(normalized);
                } else {
                    afterSalesCases.updateWithOptimisticLock(normalized, expectedVersion);
                }
            }
            case INVOICE_PROFILE -> {
                InvoiceProfile profile = (InvoiceProfile) aggregate;
                if (isInsert) {
                    invoiceProfiles.insert(profile);
                } else {
                    invoiceProfiles.updateWithOptimisticLock(profile, expectedVersion);
                }
            }
            case INVOICE_REQUEST -> {
                InvoiceRequest request = (InvoiceRequest) aggregate;
                if (isInsert) {
                    invoiceRequests.insert(request, Map.of());
                } else {
                    invoiceRequests.updateWithOptimisticLock(request, expectedVersion, Map.of());
                }
            }
            default -> throw new IllegalStateException("未处理的履约或发票聚合: " + table);
        }
    }

    private void saveOperations(
            SqlSession session, RelationalAggregateTable table, Aggregate aggregate, long expectedVersion) {
        boolean isInsert = expectedVersion == -1L;
        switch (table) {
            case EVIDENCE -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                evidences.insert((Evidence) aggregate);
            }
            case REVIEW_RECORD -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                reviewRecords.insert((ReviewRecord) aggregate);
            }
            case RECONCILIATION -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                reconciliations.insert((Reconciliation) aggregate);
            }
            case COMMAND_RECEIPT -> {
                CommandReceipt receipt = (CommandReceipt) aggregate;
                if (isInsert) {
                    boolean inserted = commandReceipts.insertIfAbsent(receipt);
                    BusinessException.require(inserted, CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT);
                } else {
                    commandReceipts.updateWithOptimisticLock(receipt, expectedVersion);
                }
            }
            case OUTBOX_EVENT -> {
                OutboxEvent event = (OutboxEvent) aggregate;
                if (isInsert) {
                    outboxEvents.insert(event);
                } else {
                    outboxEvents.updateWithOptimisticLock(event, expectedVersion);
                }
            }
            case INBOX_ENTRY -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                inboxEntries.insert((InboxEntry) aggregate);
            }
            case AUDIT_ENTRY -> {
                BusinessException.require(isInsert, CommonErrorCode.VERSION_CONFLICT);
                auditLogs.insert((AuditEntry) aggregate);
            }
            case SCHEDULER_LEASE -> saveSchedulerLease(session, (SchedulerLease) aggregate, expectedVersion);
            default -> throw new IllegalStateException("未处理的运维聚合: " + table);
        }
    }

    private Optional<PermissionRevision> findPermissionRevisionById(SqlSession session, String id) {
        PermissionRevisionRow row = session.getMapper(RbacMapper.class).selectPermissionRevisionById(id);
        if (row == null) {
            return Optional.empty();
        }
        Instant updatedAt = row.updatedAt().toInstant(ZoneOffset.UTC);
        return Optional.of(new PermissionRevision(
                row.id(), row.version(), row.scopeType(), row.scopeId(), row.revision(), updatedAt));
    }

    private void savePermissionRevision(
            SqlSession session, PermissionRevision revision, long expectedVersion) {
        RelationalEngineWriteMapper mapper = session.getMapper(RelationalEngineWriteMapper.class);
        LocalDateTime updatedAtUtc = toUtcDateTime(revision.updatedAt());
        if (expectedVersion == -1L) {
            mapper.insertPermissionRevision(
                    revision.id(),
                    revision.version(),
                    revision.scopeType(),
                    revision.scopeId(),
                    revision.revision(),
                    updatedAtUtc);
            return;
        }
        int updated = mapper.updatePermissionRevisionOptimistic(
                revision.id(), revision.version(), revision.revision(), updatedAtUtc, expectedVersion);
        BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
    }

    private void saveSchedulerLease(SqlSession session, SchedulerLease lease, long expectedVersion) {
        RelationalEngineWriteMapper mapper = session.getMapper(RelationalEngineWriteMapper.class);
        LocalDateTime leasedUntilUtc = toUtcDateTime(lease.leasedUntil());
        LocalDateTime updatedAtUtc = toUtcDateTime(lease.updatedAt());
        if (expectedVersion == -1L) {
            mapper.insertSchedulerLease(
                    lease.id(), lease.version(), lease.holderId(), leasedUntilUtc, updatedAtUtc);
            return;
        }
        int updated = mapper.updateSchedulerLeaseOptimistic(
                lease.id(), lease.version(), lease.holderId(), leasedUntilUtc, updatedAtUtc, expectedVersion);
        BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
    }

    private Optional<Merchant> findMerchantById(SqlSession session, String merchantId) {
        MerchantMapper mapper = session.getMapper(MerchantMapper.class);
        MerchantRow row = mapper.selectById(merchantId);
        if (row == null) {
            return Optional.empty();
        }
        List<String> codes = mapper.selectCategoriesByMerchantId(row.id());
        Set<String> categories = codes.isEmpty() ? Set.of() : Collections.unmodifiableSet(new LinkedHashSet<>(codes));
        String legalName = cryptoSupport.decryptField(TABLE_MERCHANT, row.id(), COL_LEGAL_NAME, row.legalNameEnc());
        String qualification = cryptoSupport.decryptField(
                TABLE_MERCHANT, row.id(), COL_QUALIFICATION, row.qualificationRefEnc());
        String payeeRef = row.payeeRefEnc() == null
                ? ""
                : cryptoSupport.decryptField(TABLE_MERCHANT, row.id(), COL_PAYEE_REF, row.payeeRefEnc());
        SellerType sellerType = SellerType.parse(row.sellerType());
        return Optional.of(new Merchant(
                row.id(),
                row.version(),
                row.ownerId(),
                legalName,
                qualification,
                categories,
                Map.of(),
                row.state(),
                row.reason() == null ? "" : row.reason(),
                payeeRef,
                sellerType == SellerType.SELF_OPERATED,
                sellerType));
    }

    private void saveMerchant(SqlSession session, Merchant merchant, long expectedVersion) {
        // 商家收款主体唯一占位由用例层 MerchantPayeeBindings 经 unique_claim 管理，此处不覆盖或删除用例层占位键。
        MerchantMapper mapper = session.getMapper(MerchantMapper.class);
        String id = merchant.id();
        String legalNameEnc = cryptoSupport.encryptField(TABLE_MERCHANT, id, COL_LEGAL_NAME, merchant.legalName());
        String qualificationEnc = cryptoSupport.encryptField(
                TABLE_MERCHANT, id, COL_QUALIFICATION, merchant.qualificationRef());
        String payeeEnc = null;
        String payeeBidx = null;
        if (merchant.payeeRef() != null && !merchant.payeeRef().isBlank()) {
            FieldCryptoSupport.EncryptedField encrypted = cryptoSupport.encryptWithBlindIndex(
                    TABLE_MERCHANT, id, COL_PAYEE_REF, BlindIndexScope.PAYEE_REF, merchant.payeeRef().strip());
            payeeEnc = encrypted.ciphertext();
            payeeBidx = encrypted.blindIndex();
        }
        String reason = merchant.reason() == null ? "" : merchant.reason();
        if (expectedVersion == -1L) {
            mapper.insertMerchant(
                    id, merchant.version(), merchant.ownerId(), legalNameEnc, qualificationEnc,
                    merchant.state(), reason, payeeEnc, payeeBidx, merchant.sellerType().name());
            writeMerchantCategories(mapper, id, merchant.categories(), false);
            return;
        }
        int updated = mapper.updateMerchantOptimistic(
                id, legalNameEnc, qualificationEnc, merchant.state(), reason,
                payeeEnc, payeeBidx, merchant.sellerType().name(), expectedVersion);
        BusinessException.require(updated == 1, CommonErrorCode.VERSION_CONFLICT);
        writeMerchantCategories(mapper, id, merchant.categories(), true);
    }

    private static void writeMerchantCategories(
            MerchantMapper mapper, String merchantId, Set<String> categories, boolean replaceExisting) {
        if (replaceExisting) {
            mapper.deleteCategoriesByMerchantId(merchantId);
        }
        for (String categoryCode : new TreeSet<>(categories)) {
            mapper.insertCategory(merchantId, categoryCode);
        }
    }

    private void saveListing(SqlSession session, Listing listing, long expectedVersion) {
        var repo = new MyBatisListingRelationalRepository(session);
        ListingCatalogIndex catalogIndex = resolveListingCatalogIndex(session, listing);
        if (expectedVersion == -1L) {
            repo.insert(listing, catalogIndex);
            return;
        }
        repo.updateWithOptimisticLock(listing, catalogIndex, expectedVersion);
    }

    private ListingCatalogIndex resolveListingCatalogIndex(SqlSession session, Listing listing) {
        if (MarketScene.CLEARANCE.name().equals(listing.scene())) {
            Optional<ClearanceLot> lot = new MyBatisClearanceLotRelationalRepository(session)
                    .findById(listing.targetId());
            if (lot.isPresent()) {
                return indexOfClearanceLot(lot.get());
            }
        } else if (MarketScene.WHOLESALE.name().equals(listing.scene())) {
            Optional<WholesaleOffer> offer = new MyBatisWholesaleOfferRelationalRepository(session)
                    .findById(listing.targetId());
            if (offer.isPresent()) {
                return indexOfWholesaleOffer(offer.get());
            }
        }
        return new ListingCatalogIndex("", "GENERAL", listing.id(), 0L);
    }

    private void saveClearanceLot(SqlSession session, ClearanceLot lot, long expectedVersion) {
        var repo = new MyBatisClearanceLotRelationalRepository(session);
        if (expectedVersion == -1L) {
            repo.insert(lot);
            return;
        }
        repo.updateWithOptimisticLock(lot, expectedVersion);
        ListingCatalogIndex index = indexOfClearanceLot(lot);
        session.getMapper(RelationalEngineWriteMapper.class).syncListingCatalogIndexByTarget(
                MarketScene.CLEARANCE.name(), lot.id(), index.spuId(), index.categoryCode(),
                index.title(), index.minPriceCents());
    }

    private void saveWholesaleOffer(SqlSession session, WholesaleOffer offer, long expectedVersion) {
        var repo = new MyBatisWholesaleOfferRelationalRepository(session);
        if (expectedVersion == -1L) {
            repo.insert(offer);
            return;
        }
        repo.updateWithOptimisticLock(offer, expectedVersion);
        ListingCatalogIndex index = indexOfWholesaleOffer(offer);
        session.getMapper(RelationalEngineWriteMapper.class).syncListingCatalogIndexByTarget(
                MarketScene.WHOLESALE.name(), offer.id(), index.spuId(), index.categoryCode(),
                index.title(), index.minPriceCents());
    }

    private static ListingCatalogIndex indexOfClearanceLot(ClearanceLot lot) {
        return new ListingCatalogIndex("", lot.category(), lot.title(), lot.unitOrLotPriceCents());
    }

    private static ListingCatalogIndex indexOfWholesaleOffer(WholesaleOffer offer) {
        long minPriceCents = offer.tiers().stream()
                .mapToLong(WholesaleOffer.Tier::unitPriceCents)
                .min()
                .orElse(0L);
        return new ListingCatalogIndex(offer.spuId(), offer.category(), offer.title(), minPriceCents);
    }

    /**
     * P2-9A 切流过渡兼容：剥离旧用例在内存中写入的过渡性 {@code parcelRefundFact}/{@code reviewedParcels}，
     * 保留规范化的 {@code refundTarget} 与 {@code settledUnshippedByLine} 落入 V3 关系表。
     */
    private static AfterSalesCase stripTransitionalAfterSalesFields(AfterSalesCase source) {
        if (source.parcelRefundFact() == null && source.reviewedParcels().isEmpty()) {
            return source;
        }
        return new AfterSalesCase(
                source.id(),
                source.version(),
                source.ownerId(),
                source.merchantId(),
                source.orderId(),
                source.type(),
                source.allocation(),
                source.reason(),
                source.evidenceIds(),
                source.state(),
                source.decisionReason(),
                source.returnCarrier(),
                source.returnTracking(),
                source.createdAt(),
                source.reviewDeadline(),
                source.timeline(),
                source.refundTarget(),
                source.legacyRestockSource(),
                null,
                Map.of(),
                source.settledUnshippedByLine());
    }

    /**
     * 按主键读取进货车并还原明细原始加购顺序（通过毫秒单调递增的 {@code cart_item.updated_at} 排序，
     * 避免随机 UUID 字典序打乱客户端展示及 W3 黄金场景语义）。
     */
    private static Optional<Cart> findCartById(SqlSession session, String id) {
        CartMapper mapper = session.getMapper(CartMapper.class);
        CartRow header = mapper.selectCartById(id);
        if (header == null) {
            return Optional.empty();
        }
        List<CartItemRow> itemRows = new ArrayList<>(mapper.selectItemsByCartId(header.id()));
        itemRows.sort(Comparator.comparing(CartItemRow::updatedAt).thenComparing(CartItemRow::listingId));
        var items = new ArrayList<Cart.Item>(itemRows.size());
        for (CartItemRow row : itemRows) {
            items.add(new Cart.Item(
                    row.listingId(), row.merchantId(), row.quantity(), row.seenVersion(), row.selected()));
        }
        return Optional.of(new Cart(header.id(), header.version(), header.ownerId(), items));
    }

    /** 保存进货车并为每条商品行分配毫秒级单调递增时间戳以保序。 */
    private void saveCart(SqlSession session, Cart cart, long expectedVersion) {
        CartMapper mapper = session.getMapper(CartMapper.class);
        LocalDateTime now = toUtcDateTime(clock.instant());
        if (expectedVersion == -1L) {
            mapper.insertCart(new CartRow(cart.id(), cart.version(), cart.ownerId(), now));
        } else {
            int affected = mapper.updateCartOptimistic(cart.id(), now, expectedVersion);
            if (affected == 0) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
            mapper.deleteItemsByCartId(cart.id());
        }
        if (cart.items().isEmpty()) {
            return;
        }
        var rows = new ArrayList<CartItemRow>(cart.items().size());
        for (int index = 0; index < cart.items().size(); index++) {
            Cart.Item item = cart.items().get(index);
            rows.add(new CartItemRow(
                    cart.id(),
                    item.listingId(),
                    item.merchantId(),
                    item.quantity(),
                    item.seenVersion(),
                    Boolean.TRUE.equals(item.selected()),
                    now.plus(index, ChronoUnit.MILLIS)));
        }
        mapper.insertItems(rows);
    }

    private static LocalDateTime toUtcDateTime(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    Clock clock() {
        return clock;
    }
}
