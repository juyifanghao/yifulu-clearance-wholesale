package com.yifulu.market.cases;

import com.yifulu.market.domain.aftersales.AfterSalesCase;
import com.yifulu.market.domain.invoice.*;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.fulfillment.*;
import com.yifulu.market.domain.identity.*;
import com.yifulu.market.domain.inventory.InventoryItem;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.operations.Records.*;
import com.yifulu.market.domain.payment.*;
import com.yifulu.market.domain.quotation.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.trade.TradeOrder;
import com.yifulu.market.domain.wholesale.*;
import com.yifulu.market.types.BusinessException;
import java.util.*;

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
    private final Class<? extends Aggregate> type;

    ReadView(String view, Class<? extends Aggregate> type) {
        this.view = view;
        this.type = type;
    }

    public String view() {
        return view;
    }

    public Class<? extends Aggregate> type() {
        return type;
    }

    public static ReadView of(String value) {
        var result = BY_NAME.get(value);
        if (result == null) {
            throw new BusinessException("NOT_FOUND");
        }
        return result;
    }
}
