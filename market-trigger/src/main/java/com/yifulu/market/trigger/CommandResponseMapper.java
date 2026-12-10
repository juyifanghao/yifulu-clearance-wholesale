package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.TimelineEntry;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.cart.model.aggregate.Cart.Item;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.AssetLine;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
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
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget.Allocation;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer.Tier;

/** 统一命令与读契约响应映射门面，按业务域委托给专用映射器。 */
public final class CommandResponseMapper {
    private CommandResponseMapper() {
    }

    public static CommandResponses.AfterSalesCase from(AfterSalesCase value) {
        return CommerceResponseMapper.from(value);
    }
    public static CommandResponses.TimelineEntry from(TimelineEntry value) {
        return CommerceResponseMapper.from(value);
    }
    public static CommandResponses.Allocation from(Allocation value) {
        return CommerceResponseMapper.from(value);
    }
    public static CommandResponses.Cart from(Cart value) {
        return CommerceResponseMapper.from(value);
    }
    public static CommandResponses.Item from(Item value) {
        return CommerceResponseMapper.from(value);
    }
    public static CommandResponses.Quotation from(Quotation value) {
        return CommerceResponseMapper.from(value);
    }

    public static CommandResponses.Category from(Category value) {
        return CatalogResponseMapper.from(value);
    }
    public static CommandResponses.ClearanceLot from(ClearanceLot value) {
        return CatalogResponseMapper.from(value);
    }
    public static CommandResponses.AssetLine from(AssetLine value) {
        return CatalogResponseMapper.from(value);
    }
    public static CommandResponses.Disclosure from(Disclosure value) {
        return CatalogResponseMapper.from(value);
    }
    public static CommandResponses.Listing from(Listing value) {
        return CatalogResponseMapper.from(value);
    }
    public static CommandResponses.InventoryItem from(InventoryItem value) {
        return CatalogResponseMapper.from(value);
    }
    public static CommandResponses.MixedBatchPolicy from(MixedBatchPolicy value) {
        return CatalogResponseMapper.from(value);
    }
    public static CommandResponses.WholesaleOffer from(WholesaleOffer value) {
        return CatalogResponseMapper.from(value);
    }
    public static CommandResponses.Tier from(Tier value) {
        return CatalogResponseMapper.from(value);
    }

    public static CommandResponses.Shipment from(Shipment value) {
        return FulfillmentResponseMapper.from(value);
    }
    public static CommandResponses.WechatShippingSync from(WechatShippingSync value) {
        return FulfillmentResponseMapper.from(value);
    }

    public static CommandResponses.InvoiceProfile from(InvoiceProfile value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }
    public static CommandResponses.InvoiceRequest from(InvoiceRequest value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }
    public static CommandResponses.PaymentOrder from(PaymentOrder value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }
    public static CommandResponses.PaymentVoucher from(PaymentVoucher value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }
    public static CommandResponses.RefundOrder from(RefundOrder value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }

    public static CommandResponses.RoleBinding from(RoleBinding value) {
        return GovernanceResponseMapper.from(value);
    }
    public static CommandResponses.RoleDefinition from(RoleDefinition value) {
        return GovernanceResponseMapper.from(value);
    }
    public static CommandResponses.UserAccount from(UserAccount value) {
        return GovernanceResponseMapper.from(value);
    }
    public static CommandResponses.Merchant from(Merchant value) {
        return GovernanceResponseMapper.from(value);
    }
    public static CommandResponses.PickupPoint from(PickupPoint value) {
        return GovernanceResponseMapper.from(value);
    }
    public static CommandResponses.Storefront from(Storefront value) {
        return GovernanceResponseMapper.from(value);
    }
    public static CommandResponses.Supplier from(Supplier value) {
        return GovernanceResponseMapper.from(value);
    }
    public static CommandResponses.Evidence from(Evidence value) {
        return GovernanceResponseMapper.from(value);
    }
    public static CommandResponses.Evidence from(Evidence value, String publicUrl) {
        return GovernanceResponseMapper.from(value, publicUrl);
    }
    public static CommandResponses.Appointment from(Appointment value) {
        return GovernanceResponseMapper.from(value);
    }
    public static CommandResponses.Reconciliation from(Reconciliation value) {
        return GovernanceResponseMapper.from(value);
    }
}
