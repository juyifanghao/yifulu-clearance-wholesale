package com.yifulu.market.cases;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import java.util.Arrays;
import java.util.Map;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;

/** 通用资源查询的单一类型注册表。 */
public enum ReadView {
    ORDERS("orders", TradeOrder.class), MERCHANTS("merchants", Merchant.class), STOREFRONTS("storefronts",
            Storefront.class), PICKUP_POINTS("pickupPoints", PickupPoint.class), SUPPLIERS("suppliers",
                    Supplier.class), CATEGORIES("categories", Category.class), REVIEWS("reviews",
                            ReviewRecord.class), ROLES("roles", RoleDefinition.class), ROLE_BINDINGS("roleBindings",
                                    RoleBinding.class), LISTINGS("listings", Listing.class), LOTS("lots",
                                            ClearanceLot.class), OFFERS("offers", WholesaleOffer.class), MIXED("mixed",
                                                    MixedBatchPolicy.class), INVENTORY("inventory",
                                                            InventoryItem.class), QUOTES("quotes",
                                                                    Quotation.class), APPOINTMENTS("appointments",
                                                                            Appointment.class), PAYMENTS("payments",
                                                                                    PaymentOrder.class), VOUCHERS(
                                                                                            "vouchers",
                                                                                            PaymentVoucher.class), REFUNDS(
                                                                                                    "refunds",
                                                                                                    RefundOrder.class), SHIPMENTS(
                                                                                                            "shipments",
                                                                                                            Shipment.class), DISPATCHES(
                                                                                                                    "dispatches",
                                                                                                                    FulfillmentDispatch.class), WECHAT_SHIPPING(
                                                                                                                            "wechatShipping",
                                                                                                                            WechatShippingSync.class), AFTER_SALES(
                                                                                                                                    "aftersales",
                                                                                                                                    AfterSalesCase.class), INVOICE_PROFILES(
                                                                                                                                            "invoiceProfiles",
                                                                                                                                            InvoiceProfile.class), INVOICES(
                                                                                                                                                    "invoices",
                                                                                                                                                    InvoiceRequest.class), RECONCILIATION(
                                                                                                                                                            "reconciliation",
                                                                                                                                                            Reconciliation.class), INBOX(
                                                                                                                                                                    "inbox",
                                                                                                                                                                    InboxEntry.class), AUDIT(
                                                                                                                                                                            "audit",
                                                                                                                                                                            AuditEntry.class), OUTBOX(
                                                                                                                                                                                    "outbox",
                                                                                                                                                                                    OutboxEvent.class);

    private static final Map<String, ReadView> BY_NAME = Arrays.stream(values())
            .collect(java.util.stream.Collectors.toUnmodifiableMap(ReadView::view, x -> x));
    private final String view;
    private final Class<?> type;

    ReadView(String view, Class<?> type) {
        this.view = view;
        this.type = type;
    }

    public String view() {
        return view;
    }

    public Class<?> type() {
        return type;
    }

    @SuppressWarnings("unchecked")
    public Class<? extends Aggregate> aggregateType() {
        if (!Aggregate.class.isAssignableFrom(type)) {
            throw new IllegalStateException("ReadView " + view + " is not backed by an Aggregate: " + type.getName());
        }
        return (Class<? extends Aggregate>) type;
    }

    public static ReadView of(String value) {
        var result = BY_NAME.get(value);
        if (result == null) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        return result;
    }
}
