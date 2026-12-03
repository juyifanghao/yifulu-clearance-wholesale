package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.shared.Aggregate;
import java.util.List;
import java.util.Map;
import com.yifulu.market.domain.identity.model.aggregate.PermissionRevision;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
public final class AggregateTypes {
    public static final int PAYLOAD_SCHEMA_VERSION = 2;
    public static final List<Class<? extends Aggregate>> ALL = List.of(UserAccount.class, Session.class,
            RoleDefinition.class, RoleBinding.class, PermissionRevision.class, Merchant.class, Storefront.class,
            PickupPoint.class, Supplier.class, Category.class, ClearanceLot.class, Listing.class, WholesaleOffer.class,
            MixedBatchPolicy.class, InventoryItem.class, StockReservation.class, Cart.class, Quotation.class,
            TradeOrder.class, CheckoutQuote.class, PaymentOrder.class, PaymentVoucher.class, RefundOrder.class,
            Shipment.class, FulfillmentDispatch.class, WechatShippingSync.class, AfterSalesCase.class,
            CommandReceipt.class, AuditEntry.class, OutboxEvent.class, InboxEntry.class, Evidence.class,
            Appointment.class, Reconciliation.class, ReviewRecord.class, SchedulerLease.class, InvoiceProfile.class,
            InvoiceRequest.class);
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
