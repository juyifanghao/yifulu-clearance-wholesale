package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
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
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * 现役 27 个领域聚合与 V1 透明基线关系型主表列映射白名单。
 *
 * <p>所有表名与列名均为编译期受控常量，供 {@link AggregateCursorQueryMapper} 与读侧查询 XML 映射安全生成参数化 SQL，
 * 杜绝任意动态标识符拼接风险。
 */
public enum RelationalAggregateTable {
    USER_ACCOUNT(UserAccount.class, "user_account", "id", "id", null, "enabled", StateMode.ENABLED_FLAG,
            "updated_at"), MERCHANT(Merchant.class, "merchant", "id", "owner_id", "id", "state", StateMode.TEXT_COLUMN,
                    "updated_at"), STOREFRONT(Storefront.class, "storefront", "merchant_id", "owner_id", "merchant_id",
                            null, StateMode.NONE,
                            "updated_at"), PICKUP_POINT(PickupPoint.class, "pickup_point", "id", null, "merchant_id",
                                    "enabled", StateMode.ENABLED_FLAG,
                                    "updated_at"), SUPPLIER(Supplier.class, "supplier", "id", null, "merchant_id",
                                            "state", StateMode.TEXT_COLUMN, "updated_at"), CATEGORY(Category.class,
                                                    "category", "code", null, null, "enabled", StateMode.ENABLED_FLAG,
                                                    "updated_at"), INVENTORY_ITEM(InventoryItem.class, "inventory_item",
                                                            "id", null, "merchant_id", null, StateMode.NONE,
                                                            "updated_at"), CLEARANCE_LOT(ClearanceLot.class,
                                                                    "clearance_lot", "id", null, "merchant_id", "state",
                                                                    StateMode.TEXT_COLUMN,
                                                                    "updated_at"), MIXED_BATCH_POLICY(
                                                                            MixedBatchPolicy.class,
                                                                            "mixed_batch_policy", "id", null,
                                                                            "merchant_id", null, StateMode.NONE,
                                                                            "updated_at"), WHOLESALE_OFFER(
                                                                                    WholesaleOffer.class,
                                                                                    "wholesale_offer", "id", null,
                                                                                    "merchant_id", "state",
                                                                                    StateMode.TEXT_COLUMN,
                                                                                    "updated_at"), STOCK_RESERVATION(
                                                                                            StockReservation.class,
                                                                                            "stock_reservation", "id",
                                                                                            "owner_id", "merchant_id",
                                                                                            "state",
                                                                                            StateMode.TEXT_COLUMN,
                                                                                            "updated_at"), CART(
                                                                                                    Cart.class, "cart",
                                                                                                    "id", "owner_id",
                                                                                                    null, null,
                                                                                                    StateMode.NONE,
                                                                                                    "updated_at"), QUOTATION(
                                                                                                            Quotation.class,
                                                                                                            "quotation",
                                                                                                            "id",
                                                                                                            "owner_id",
                                                                                                            "merchant_id",
                                                                                                            "state",
                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                            "updated_at"), TRADE_ORDER(
                                                                                                                    TradeOrder.class,
                                                                                                                    "trade_order",
                                                                                                                    "id",
                                                                                                                    "owner_id",
                                                                                                                    "merchant_id",
                                                                                                                    "state",
                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                    "updated_at"), PAYMENT_ORDER(
                                                                                                                            PaymentOrder.class,
                                                                                                                            "payment_order",
                                                                                                                            "id",
                                                                                                                            "owner_id",
                                                                                                                            "merchant_id",
                                                                                                                            "state",
                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                            "updated_at"), PAYMENT_VOUCHER(
                                                                                                                                    PaymentVoucher.class,
                                                                                                                                    "payment_voucher",
                                                                                                                                    "id",
                                                                                                                                    "owner_id",
                                                                                                                                    "merchant_id",
                                                                                                                                    "state",
                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                    "updated_at"), REFUND_ORDER(
                                                                                                                                            RefundOrder.class,
                                                                                                                                            "refund_order",
                                                                                                                                            "id",
                                                                                                                                            "owner_id",
                                                                                                                                            "merchant_id",
                                                                                                                                            "state",
                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                            "updated_at"), FULFILLMENT_DISPATCH(
                                                                                                                                                    FulfillmentDispatch.class,
                                                                                                                                                    "fulfillment_dispatch",
                                                                                                                                                    "id",
                                                                                                                                                    "supplier_id",
                                                                                                                                                    "merchant_id",
                                                                                                                                                    "state",
                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                    "updated_at"), SHIPMENT(
                                                                                                                                                            Shipment.class,
                                                                                                                                                            "shipment",
                                                                                                                                                            "id",
                                                                                                                                                            "owner_id",
                                                                                                                                                            "merchant_id",
                                                                                                                                                            "state",
                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                            "updated_at"), WECHAT_SHIPPING_SYNC(
                                                                                                                                                                    WechatShippingSync.class,
                                                                                                                                                                    "wechat_shipping_sync",
                                                                                                                                                                    "id",
                                                                                                                                                                    null,
                                                                                                                                                                    "merchant_id",
                                                                                                                                                                    "state",
                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                    "updated_at"), AFTER_SALES_CASE(
                                                                                                                                                                            AfterSalesCase.class,
                                                                                                                                                                            "after_sales_case",
                                                                                                                                                                            "id",
                                                                                                                                                                            "owner_id",
                                                                                                                                                                            "merchant_id",
                                                                                                                                                                            "state",
                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                            "updated_at"), INVOICE_PROFILE(
                                                                                                                                                                                    InvoiceProfile.class,
                                                                                                                                                                                    "invoice_profile",
                                                                                                                                                                                    "id",
                                                                                                                                                                                    "owner_id",
                                                                                                                                                                                    null,
                                                                                                                                                                                    "state",
                                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                                    "updated_at"), INVOICE_REQUEST(
                                                                                                                                                                                            InvoiceRequest.class,
                                                                                                                                                                                            "invoice_request",
                                                                                                                                                                                            "id",
                                                                                                                                                                                            "owner_id",
                                                                                                                                                                                            "merchant_id",
                                                                                                                                                                                            "state",
                                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                                            "updated_at"), APPOINTMENT(
                                                                                                                                                                                                    Appointment.class,
                                                                                                                                                                                                    "appointment",
                                                                                                                                                                                                    "id",
                                                                                                                                                                                                    "owner_id",
                                                                                                                                                                                                    "merchant_id",
                                                                                                                                                                                                    "state",
                                                                                                                                                                                                    StateMode.TEXT_COLUMN,
                                                                                                                                                                                                    "updated_at"), RECONCILIATION(
                                                                                                                                                                                                            Reconciliation.class,
                                                                                                                                                                                                            "reconciliation",
                                                                                                                                                                                                            "id",
                                                                                                                                                                                                            "owner_id",
                                                                                                                                                                                                            "merchant_id",
                                                                                                                                                                                                            "status",
                                                                                                                                                                                                            StateMode.TEXT_COLUMN,
                                                                                                                                                                                                            "created_at"), COMMAND_RECEIPT(
                                                                                                                                                                                                                    CommandReceipt.class,
                                                                                                                                                                                                                    "command_receipt",
                                                                                                                                                                                                                    "id",
                                                                                                                                                                                                                    "owner_id",
                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                    null,
                                                                                                                                                                                                                    StateMode.NONE,
                                                                                                                                                                                                                    "created_at"), SCHEDULER_LEASE(
                                                                                                                                                                                                                            SchedulerLease.class,
                                                                                                                                                                                                                            "scheduler_lease",
                                                                                                                                                                                                                            "id",
                                                                                                                                                                                                                            null,
                                                                                                                                                                                                                            null,
                                                                                                                                                                                                                            null,
                                                                                                                                                                                                                            StateMode.LEASE_EXPR,
                                                                                                                                                                                                                            "updated_at");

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

    RelationalAggregateTable(
            Class<? extends Aggregate> aggregateClass,
            String tableName,
            String pkColumn,
            String ownerColumn,
            String merchantColumn,
            String stateColumn,
            StateMode stateMode,
            String sortTimeColumn) {
        this.aggregateClass = aggregateClass;
        this.tableName = tableName;
        this.pkColumn = pkColumn;
        this.ownerColumn = ownerColumn;
        this.merchantColumn = merchantColumn;
        this.stateColumn = stateColumn;
        this.stateMode = stateMode;
        this.sortTimeColumn = sortTimeColumn;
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
            case MERCHANT, CLEARANCE_LOT, WHOLESALE_OFFER, STOCK_RESERVATION, TRADE_ORDER, PAYMENT_ORDER,
                    PAYMENT_VOUCHER, REFUND_ORDER, AFTER_SALES_CASE, INVOICE_REQUEST, RECONCILIATION,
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
