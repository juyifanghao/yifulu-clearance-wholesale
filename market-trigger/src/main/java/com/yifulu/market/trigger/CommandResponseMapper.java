package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.aftersales.AfterSalesCaseResponseDTO;
import com.yifulu.market.api.dto.aftersales.AllocationResponseDTO;
import com.yifulu.market.api.dto.aftersales.DamagedAssetClaimDTO;
import com.yifulu.market.api.dto.aftersales.TimelineEntryResponseDTO;
import com.yifulu.market.api.dto.cart.CartItemResponseDTO;
import com.yifulu.market.api.dto.cart.CartResponseDTO;
import com.yifulu.market.api.dto.catalog.AssetLineResponseDTO;
import com.yifulu.market.api.dto.catalog.CategoryResponseDTO;
import com.yifulu.market.api.dto.catalog.ClearanceLotResponseDTO;
import com.yifulu.market.api.dto.catalog.DisclosureResponseDTO;
import com.yifulu.market.api.dto.catalog.ListingResponseDTO;
import com.yifulu.market.api.dto.catalog.MixedBatchPolicyResponseDTO;
import com.yifulu.market.api.dto.catalog.TierResponseDTO;
import com.yifulu.market.api.dto.catalog.WholesaleOfferResponseDTO;
import com.yifulu.market.api.dto.fulfillment.ShipmentResponseDTO;
import com.yifulu.market.api.dto.fulfillment.WechatShippingSyncResponseDTO;
import com.yifulu.market.api.dto.identity.RoleBindingResponseDTO;
import com.yifulu.market.api.dto.identity.RoleDefinitionResponseDTO;
import com.yifulu.market.api.dto.identity.UserAccountResponseDTO;
import com.yifulu.market.api.dto.inventory.InventoryItemResponseDTO;
import com.yifulu.market.api.dto.merchant.MerchantResponseDTO;
import com.yifulu.market.api.dto.merchant.MerchantTaxPolicyDTO;
import com.yifulu.market.api.dto.merchant.PickupPointResponseDTO;
import com.yifulu.market.api.dto.merchant.StorefrontResponseDTO;
import com.yifulu.market.api.dto.merchant.SupplierResponseDTO;
import com.yifulu.market.api.dto.operations.EvidenceResponseDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileResponseDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentOrderResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentVoucherResponseDTO;
import com.yifulu.market.api.dto.payment.ReconciliationResponseDTO;
import com.yifulu.market.api.dto.payment.RefundOrderResponseDTO;
import com.yifulu.market.api.dto.trade.AppointmentResponseDTO;
import com.yifulu.market.api.dto.trade.QuotationResponseDTO;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.TimelineEntry;
import com.yifulu.market.domain.aftersales.model.valobj.DamagedAssetClaim;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.cart.model.aggregate.Cart.Item;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.AssetLine;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.StaticRoleView;
import com.yifulu.market.domain.identity.model.valobj.UserRoleBinding;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.cases.merchant.MerchantReadinessEvaluator;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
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

    public static AfterSalesCaseResponseDTO from(AfterSalesCase value) {
        return CommerceResponseMapper.from(value);
    }
    public static TimelineEntryResponseDTO from(TimelineEntry value) {
        return CommerceResponseMapper.from(value);
    }
    public static AllocationResponseDTO from(Allocation value) {
        return CommerceResponseMapper.from(value);
    }
    public static DamagedAssetClaimDTO from(DamagedAssetClaim value) {
        return CommerceResponseMapper.from(value);
    }
    public static CartResponseDTO from(Cart value) {
        return CommerceResponseMapper.from(value);
    }
    public static CartItemResponseDTO from(Item value) {
        return CommerceResponseMapper.from(value);
    }
    public static QuotationResponseDTO from(Quotation value) {
        return CommerceResponseMapper.from(value);
    }

    public static CategoryResponseDTO from(Category value) {
        return CatalogResponseMapper.from(value);
    }
    public static ClearanceLotResponseDTO from(ClearanceLot value) {
        return CatalogResponseMapper.from(value);
    }
    public static AssetLineResponseDTO from(AssetLine value) {
        return CatalogResponseMapper.from(value);
    }
    public static DisclosureResponseDTO from(Disclosure value) {
        return CatalogResponseMapper.from(value);
    }
    public static ListingResponseDTO from(Listing value) {
        return CatalogResponseMapper.from(value);
    }
    public static InventoryItemResponseDTO from(InventoryItem value) {
        return CatalogResponseMapper.from(value);
    }
    public static MixedBatchPolicyResponseDTO from(MixedBatchPolicy value) {
        return CatalogResponseMapper.from(value);
    }
    public static WholesaleOfferResponseDTO from(WholesaleOffer value) {
        return CatalogResponseMapper.from(value);
    }
    public static TierResponseDTO from(Tier value) {
        return CatalogResponseMapper.from(value);
    }

    public static ShipmentResponseDTO from(Shipment value) {
        return FulfillmentResponseMapper.from(value);
    }
    public static WechatShippingSyncResponseDTO from(WechatShippingSync value) {
        return FulfillmentResponseMapper.from(value);
    }

    public static InvoiceProfileResponseDTO from(InvoiceProfile value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }
    public static InvoiceRequestResponseDTO from(InvoiceRequest value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }
    public static PaymentOrderResponseDTO from(PaymentOrder value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }
    public static PaymentVoucherResponseDTO from(PaymentVoucher value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }
    public static RefundOrderResponseDTO from(RefundOrder value) {
        return PaymentAndInvoiceResponseMapper.from(value);
    }

    public static RoleBindingResponseDTO from(UserRoleBinding value) {
        return GovernanceResponseMapper.from(value);
    }
    public static RoleDefinitionResponseDTO from(StaticRoleView value) {
        return GovernanceResponseMapper.from(value);
    }
    public static UserAccountResponseDTO from(UserAccount value) {
        return GovernanceResponseMapper.from(value);
    }
    public static MerchantTaxPolicyDTO from(MerchantTaxPolicy value) {
        return GovernanceResponseMapper.from(value);
    }
    public static MerchantResponseDTO from(Merchant value) {
        return GovernanceResponseMapper.from(value);
    }
    public static MerchantResponseDTO from(Merchant value, MerchantReadinessEvaluator.Result readiness) {
        return GovernanceResponseMapper.from(value, readiness);
    }
    public static PickupPointResponseDTO from(PickupPoint value) {
        return GovernanceResponseMapper.from(value);
    }
    public static StorefrontResponseDTO from(Storefront value) {
        return GovernanceResponseMapper.from(value);
    }
    public static SupplierResponseDTO from(Supplier value) {
        return GovernanceResponseMapper.from(value);
    }
    public static EvidenceResponseDTO from(Evidence value) {
        return GovernanceResponseMapper.from(value);
    }
    public static EvidenceResponseDTO from(Evidence value, String publicUrl) {
        return GovernanceResponseMapper.from(value, publicUrl);
    }
    public static AppointmentResponseDTO from(Appointment value) {
        return GovernanceResponseMapper.from(value);
    }
    public static ReconciliationResponseDTO from(Reconciliation value) {
        return GovernanceResponseMapper.from(value);
    }
}
