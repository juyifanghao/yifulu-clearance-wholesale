package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.identity.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.wholesale.*;
import com.yifulu.market.domain.inventory.*;
import com.yifulu.market.domain.cart.*;
import com.yifulu.market.domain.quotation.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.domain.payment.*;
import com.yifulu.market.domain.fulfillment.*;
import com.yifulu.market.domain.aftersales.*;
import com.yifulu.market.domain.invoice.*;
import com.yifulu.market.domain.operations.Records.*;
import java.util.*;
public final class AggregateTypes {
    public static final int PAYLOAD_SCHEMA_VERSION = 2;
    public static final List<Class<? extends Aggregate>> ALL = List.of(UserAccount.class, Session.class,
            RoleDefinition.class, RoleBinding.class, PermissionRevision.class, Merchant.class, Storefront.class,
            PickupPoint.class, Supplier.class, Category.class, ClearanceLot.class, Listing.class, WholesaleOffer.class,
            MixedBatchPolicy.class, InventoryItem.class, StockReservation.class, Cart.class, Quotation.class,
            TradeOrder.class, CheckoutQuote.class, PaymentOrder.class, PaymentVoucher.class, RefundOrder.class,
            Shipment.class, FulfillmentDispatch.class, WechatShippingSync.class, AfterSalesCase.class,
            CommandReceipt.class, AuditEntry.class, OutboxEvent.class, InboxEntry.class, Evidence.class,
            Appointment.class, Reconciliation.class, ReviewRecord.class, InvoiceProfile.class, InvoiceRequest.class);
    private static final Map<String, Class<? extends Aggregate>> BY_CODE = ALL.stream().collect(
            java.util.stream.Collectors.toUnmodifiableMap(Aggregate::typeCode, type -> type));

    public static String name(Class<?> type) {
        if (ALL.stream().noneMatch(x -> x == type))
            throw new IllegalArgumentException("Unregistered aggregate");
        return Aggregate.typeCode(type);
    }
    public static Class<? extends Aggregate> type(String name) {
        var type = name == null ? null : BY_CODE.get(name);
        if (type == null)
            throw new IllegalArgumentException("Unregistered aggregate");
        return type;
    }
    private AggregateTypes() {
    }
}
