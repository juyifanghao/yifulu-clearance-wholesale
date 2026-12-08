package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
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
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * 全 38 个领域聚合与 V1–V4 关系型主表列映射白名单。
 *
 * <p>所有表名与列名均为编译期受控常量，供 {@link RelationalEngineSqlProvider} 生成安全参数化 SQL，
 * 杜绝任意动态标识符拼接风险。
 */
public enum RelationalAggregateTable {
    USER_ACCOUNT(UserAccount.class, "user_account", "id", "id", null, "enabled", StateMode.ENABLED_FLAG, "updated_at",
            false), SESSION(Session.class, "user_session", "id", "user_id", null, null, StateMode.NONE, "updated_at",
                    false), ROLE_DEFINITION(RoleDefinition.class, "role_definition", "id", null, "scope_id", "enabled",
                            StateMode.ENABLED_FLAG, "updated_at", true), ROLE_BINDING(RoleBinding.class, "role_binding",
                                    "id", "user_id", "scope_id", "enabled", StateMode.ENABLED_FLAG, "updated_at",
                                    true), PERMISSION_REVISION(PermissionRevision.class, "permission_revision", "id",
                                            null, "scope_id", null, StateMode.NONE, "updated_at",
                                            true), MERCHANT(Merchant.class, "merchant", "id", "owner_id", "id", "state",
                                                    StateMode.TEXT_COLUMN, "updated_at",
                                                    false), STOREFRONT(Storefront.class, "storefront", "merchant_id",
                                                            "owner_id", "merchant_id", null, StateMode.NONE,
                                                            "updated_at", false), PICKUP_POINT(PickupPoint.class,
                                                                    "pickup_point", "id", null, "merchant_id",
                                                                    "enabled", StateMode.ENABLED_FLAG, "updated_at",
                                                                    false), SUPPLIER(Supplier.class, "supplier", "id",
                                                                            null, "merchant_id", "state",
                                                                            StateMode.TEXT_COLUMN, "updated_at",
                                                                            false), CATEGORY(Category.class, "category",
                                                                                    "code", null, null, "enabled",
                                                                                    StateMode.ENABLED_FLAG,
                                                                                    "updated_at",
                                                                                    false), INVENTORY_ITEM(
                                                                                            InventoryItem.class,
                                                                                            "inventory_item", "id",
                                                                                            null, "merchant_id", null,
                                                                                            StateMode.NONE,
                                                                                            "updated_at",
                                                                                            false), LISTING(
                                                                                                    Listing.class,
                                                                                                    "listing", "id",
                                                                                                    null, "merchant_id",
                                                                                                    "state",
                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                    "updated_at",
                                                                                                    false), CLEARANCE_LOT(
                                                                                                            ClearanceLot.class,
                                                                                                            "clearance_lot",
                                                                                                            "id", null,
                                                                                                            "merchant_id",
                                                                                                            null,
                                                                                                            StateMode.NONE,
                                                                                                            "updated_at",
                                                                                                            false), MIXED_BATCH_POLICY(
                                                                                                                    MixedBatchPolicy.class,
                                                                                                                    "mixed_batch_policy",
                                                                                                                    "id",
                                                                                                                    null,
                                                                                                                    "merchant_id",
                                                                                                                    null,
                                                                                                                    StateMode.NONE,
                                                                                                                    "updated_at",
                                                                                                                    false), WHOLESALE_OFFER(
                                                                                                                            WholesaleOffer.class,
                                                                                                                            "wholesale_offer",
                                                                                                                            "id",
                                                                                                                            null,
                                                                                                                            "merchant_id",
                                                                                                                            null,
                                                                                                                            StateMode.NONE,
                                                                                                                            "updated_at",
                                                                                                                            false), STOCK_RESERVATION(
                                                                                                                                    StockReservation.class,
                                                                                                                                    "stock_reservation",
                                                                                                                                    "id",
                                                                                                                                    "owner_id",
                                                                                                                                    "merchant_id",
                                                                                                                                    "state",
                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                    "updated_at",
                                                                                                                                    false), CART(
                                                                                                                                            Cart.class,
                                                                                                                                            "cart",
                                                                                                                                            "id",
                                                                                                                                            "owner_id",
                                                                                                                                            null,
                                                                                                                                            null,
                                                                                                                                            StateMode.NONE,
                                                                                                                                            "updated_at",
                                                                                                                                            false), QUOTATION(
                                                                                                                                                    Quotation.class,
                                                                                                                                                    "quotation",
                                                                                                                                                    "id",
                                                                                                                                                    "owner_id",
                                                                                                                                                    "merchant_id",
                                                                                                                                                    "state",
                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                    "updated_at",
                                                                                                                                                    false), CHECKOUT_QUOTE(
                                                                                                                                                            CheckoutQuote.class,
                                                                                                                                                            "checkout_quote",
                                                                                                                                                            "id",
                                                                                                                                                            "owner_id",
                                                                                                                                                            "merchant_id",
                                                                                                                                                            null,
                                                                                                                                                            StateMode.NONE,
                                                                                                                                                            "created_at",
                                                                                                                                                            false), TRADE_ORDER(
                                                                                                                                                                    TradeOrder.class,
                                                                                                                                                                    "trade_order",
                                                                                                                                                                    "id",
                                                                                                                                                                    "owner_id",
                                                                                                                                                                    "merchant_id",
                                                                                                                                                                    "state",
                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                    "updated_at",
                                                                                                                                                                    false), PAYMENT_ORDER(
                                                                                                                                                                            PaymentOrder.class,
                                                                                                                                                                            "payment_order",
                                                                                                                                                                            "id",
                                                                                                                                                                            "owner_id",
                                                                                                                                                                            "merchant_id",
                                                                                                                                                                            "state",
                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                            "updated_at",
                                                                                                                                                                            false), PAYMENT_VOUCHER(
                                                                                                                                                                                    PaymentVoucher.class,
                                                                                                                                                                                    "payment_voucher",
                                                                                                                                                                                    "id",
                                                                                                                                                                                    "owner_id",
                                                                                                                                                                                    "merchant_id",
                                                                                                                                                                                    "state",
                                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                                    "updated_at",
                                                                                                                                                                                    false), REFUND_ORDER(
                                                                                                                                                                                            RefundOrder.class,
                                                                                                                                                                                            "refund_order",
                                                                                                                                                                                            "id",
                                                                                                                                                                                            "owner_id",
                                                                                                                                                                                            "merchant_id",
                                                                                                                                                                                            "state",
                                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                                            "updated_at",
                                                                                                                                                                                            false), FULFILLMENT_DISPATCH(
                                                                                                                                                                                                    FulfillmentDispatch.class,
                                                                                                                                                                                                    "fulfillment_dispatch",
                                                                                                                                                                                                    "id",
                                                                                                                                                                                                    "supplier_id",
                                                                                                                                                                                                    "merchant_id",
                                                                                                                                                                                                    "state",
                                                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                                                    "updated_at",
                                                                                                                                                                                                    false), SHIPMENT(
                                                                                                                                                                                                            Shipment.class,
                                                                                                                                                                                                            "shipment",
                                                                                                                                                                                                            "id",
                                                                                                                                                                                                            "owner_id",
                                                                                                                                                                                                            "merchant_id",
                                                                                                                                                                                                            "state",
                                                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                                                            "updated_at",
                                                                                                                                                                                                            false), WECHAT_SHIPPING_SYNC(
                                                                                                                                                                                                                    WechatShippingSync.class,
                                                                                                                                                                                                                    "wechat_shipping_sync",
                                                                                                                                                                                                                    "id",
                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                    "merchant_id",
                                                                                                                                                                                                                    "state",
                                                                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                                                                    "updated_at",
                                                                                                                                                                                                                    false), AFTER_SALES_CASE(
                                                                                                                                                                                                                            AfterSalesCase.class,
                                                                                                                                                                                                                            "after_sales_case",
                                                                                                                                                                                                                            "id",
                                                                                                                                                                                                                            "owner_id",
                                                                                                                                                                                                                            "merchant_id",
                                                                                                                                                                                                                            "state",
                                                                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                                                                            "updated_at",
                                                                                                                                                                                                                            false), INVOICE_PROFILE(
                                                                                                                                                                                                                                    InvoiceProfile.class,
                                                                                                                                                                                                                                    "invoice_profile",
                                                                                                                                                                                                                                    "id",
                                                                                                                                                                                                                                    "owner_id",
                                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                                    "state",
                                                                                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                                                                                    "updated_at",
                                                                                                                                                                                                                                    false), INVOICE_REQUEST(
                                                                                                                                                                                                                                            InvoiceRequest.class,
                                                                                                                                                                                                                                            "invoice_request",
                                                                                                                                                                                                                                            "id",
                                                                                                                                                                                                                                            "owner_id",
                                                                                                                                                                                                                                            "merchant_id",
                                                                                                                                                                                                                                            "state",
                                                                                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                                                                                            "updated_at",
                                                                                                                                                                                                                                            false), APPOINTMENT(
                                                                                                                                                                                                                                                    Appointment.class,
                                                                                                                                                                                                                                                    "appointment",
                                                                                                                                                                                                                                                    "id",
                                                                                                                                                                                                                                                    "owner_id",
                                                                                                                                                                                                                                                    "merchant_id",
                                                                                                                                                                                                                                                    "state",
                                                                                                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                                                                                                    "updated_at",
                                                                                                                                                                                                                                                    false), EVIDENCE(
                                                                                                                                                                                                                                                            Evidence.class,
                                                                                                                                                                                                                                                            "evidence",
                                                                                                                                                                                                                                                            "id",
                                                                                                                                                                                                                                                            "owner_id",
                                                                                                                                                                                                                                                            null,
                                                                                                                                                                                                                                                            null,
                                                                                                                                                                                                                                                            StateMode.NONE,
                                                                                                                                                                                                                                                            "created_at",
                                                                                                                                                                                                                                                            false), REVIEW_RECORD(
                                                                                                                                                                                                                                                                    ReviewRecord.class,
                                                                                                                                                                                                                                                                    "review_record",
                                                                                                                                                                                                                                                                    "id",
                                                                                                                                                                                                                                                                    "owner_id",
                                                                                                                                                                                                                                                                    "merchant_id",
                                                                                                                                                                                                                                                                    "decision",
                                                                                                                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                                                                                                                    "reviewed_at",
                                                                                                                                                                                                                                                                    false), RECONCILIATION(
                                                                                                                                                                                                                                                                            Reconciliation.class,
                                                                                                                                                                                                                                                                            "reconciliation",
                                                                                                                                                                                                                                                                            "id",
                                                                                                                                                                                                                                                                            "owner_id",
                                                                                                                                                                                                                                                                            "merchant_id",
                                                                                                                                                                                                                                                                            "status",
                                                                                                                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                                                                                                                            "created_at",
                                                                                                                                                                                                                                                                            false), COMMAND_RECEIPT(
                                                                                                                                                                                                                                                                                    CommandReceipt.class,
                                                                                                                                                                                                                                                                                    "command_receipt",
                                                                                                                                                                                                                                                                                    "id",
                                                                                                                                                                                                                                                                                    "owner_id",
                                                                                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                                                                                    StateMode.NONE,
                                                                                                                                                                                                                                                                                    "created_at",
                                                                                                                                                                                                                                                                                    false), OUTBOX_EVENT(
                                                                                                                                                                                                                                                                                            OutboxEvent.class,
                                                                                                                                                                                                                                                                                            "outbox_event",
                                                                                                                                                                                                                                                                                            "id",
                                                                                                                                                                                                                                                                                            null,
                                                                                                                                                                                                                                                                                            "merchant_id",
                                                                                                                                                                                                                                                                                            "state",
                                                                                                                                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                                                                                                                                            "updated_at",
                                                                                                                                                                                                                                                                                            false), INBOX_ENTRY(
                                                                                                                                                                                                                                                                                                    InboxEntry.class,
                                                                                                                                                                                                                                                                                                    "inbox_entry",
                                                                                                                                                                                                                                                                                                    "id",
                                                                                                                                                                                                                                                                                                    "owner_id",
                                                                                                                                                                                                                                                                                                    "merchant_id",
                                                                                                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                                                                                                    StateMode.NONE,
                                                                                                                                                                                                                                                                                                    "occurred_at",
                                                                                                                                                                                                                                                                                                    false), AUDIT_ENTRY(
                                                                                                                                                                                                                                                                                                            AuditEntry.class,
                                                                                                                                                                                                                                                                                                            "audit_log",
                                                                                                                                                                                                                                                                                                            "id",
                                                                                                                                                                                                                                                                                                            "owner_id",
                                                                                                                                                                                                                                                                                                            "merchant_id",
                                                                                                                                                                                                                                                                                                            null,
                                                                                                                                                                                                                                                                                                            StateMode.NONE,
                                                                                                                                                                                                                                                                                                            "occurred_at",
                                                                                                                                                                                                                                                                                                            false), SCHEDULER_LEASE(
                                                                                                                                                                                                                                                                                                                    SchedulerLease.class,
                                                                                                                                                                                                                                                                                                                    "scheduler_lease",
                                                                                                                                                                                                                                                                                                                    "id",
                                                                                                                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                                                                                                                    StateMode.LEASE_EXPR,
                                                                                                                                                                                                                                                                                                                    "updated_at",
                                                                                                                                                                                                                                                                                                                    false);

    /** 聚合状态列映射到领域 {@code Aggregate.state()} 的模式。 */
    public enum StateMode {
        NONE, TEXT_COLUMN, ENABLED_FLAG, LEASE_EXPR
    }

    private static final Map<Class<? extends Aggregate>, RelationalAggregateTable> BY_CLASS = buildIndex();

    private final Class<? extends Aggregate> aggregateClass;
    private final String tableName;
    private final String pkColumn;
    private final String ownerColumn;
    private final String merchantColumn;
    private final String stateColumn;
    private final StateMode stateMode;
    private final String sortTimeColumn;
    private final boolean scopedMerchantColumn;

    RelationalAggregateTable(
            Class<? extends Aggregate> aggregateClass,
            String tableName,
            String pkColumn,
            String ownerColumn,
            String merchantColumn,
            String stateColumn,
            StateMode stateMode,
            String sortTimeColumn,
            boolean scopedMerchantColumn) {
        this.aggregateClass = aggregateClass;
        this.tableName = tableName;
        this.pkColumn = pkColumn;
        this.ownerColumn = ownerColumn;
        this.merchantColumn = merchantColumn;
        this.stateColumn = stateColumn;
        this.stateMode = stateMode;
        this.sortTimeColumn = sortTimeColumn;
        this.scopedMerchantColumn = scopedMerchantColumn;
    }

    public static RelationalAggregateTable of(Class<? extends Aggregate> aggregateClass) {
        RelationalAggregateTable table = BY_CLASS.get(aggregateClass);
        if (table == null) {
            throw new IllegalArgumentException("未注册的关系型聚合类型: " + aggregateClass);
        }
        return table;
    }

    public Class<? extends Aggregate> aggregateClass() {
        return aggregateClass;
    }

    public String tableName() {
        return tableName;
    }

    public String pkColumn() {
        return pkColumn;
    }

    public String ownerColumn() {
        return ownerColumn;
    }

    public String merchantColumn() {
        return merchantColumn;
    }

    public String stateColumn() {
        return stateColumn;
    }

    public StateMode stateMode() {
        return stateMode;
    }

    public String sortTimeColumn() {
        return sortTimeColumn;
    }

    public boolean scopedMerchantColumn() {
        return scopedMerchantColumn;
    }

    /** 判定该表是否具备 order_id 列及其专用索引，可下推按订单 ID 筛选。 */
    public boolean supportsOrderIdPushdown() {
        return switch (this) {
            case PAYMENT_ORDER, SHIPMENT, REFUND_ORDER, AFTER_SALES_CASE, INVOICE_REQUEST, FULFILLMENT_DISPATCH ->
                true;
            default -> false;
        };
    }

    /** 判定该表是否具备以状态列为前导列的二级覆盖索引（供无商家范围按状态分组统计免回表扫描）。 */
    public boolean hasLeadingStateIndex() {
        return switch (this) {
            case MERCHANT, LISTING, STOCK_RESERVATION, TRADE_ORDER, PAYMENT_ORDER, PAYMENT_VOUCHER,
                    REFUND_ORDER, AFTER_SALES_CASE, INVOICE_REQUEST, RECONCILIATION, OUTBOX_EVENT,
                    WECHAT_SHIPPING_SYNC ->
                true;
            default -> false;
        };
    }

    /** 判定给定的筛选条件是否必定命中空集（避免对常量空属性列发出无效 SQL）。 */
    public boolean isStaticallyEmptyFilter(String ownerId, String merchantId, String state) {
        if (ownerId != null && ownerColumn == null && !ownerId.isEmpty()) {
            return true;
        }
        if (merchantId != null && merchantColumn == null && !merchantId.isEmpty()) {
            return true;
        }
        if (state == null) {
            return false;
        }
        return switch (stateMode) {
            case NONE -> !state.isEmpty();
            case ENABLED_FLAG -> !"ACTIVE".equals(state) && !"DISABLED".equals(state);
            case LEASE_EXPR -> !"LEASED".equals(state) && !"IDLE".equals(state);
            case TEXT_COLUMN -> false;
        };
    }

    private static Map<Class<? extends Aggregate>, RelationalAggregateTable> buildIndex() {
        var map = new HashMap<Class<? extends Aggregate>, RelationalAggregateTable>();
        for (RelationalAggregateTable entry : values()) {
            map.put(entry.aggregateClass, entry);
        }
        return Collections.unmodifiableMap(map);
    }
}
