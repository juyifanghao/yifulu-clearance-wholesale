package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.aftersales.AfterSalesCaseResponseDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesPoolsResponseDTO;
import com.yifulu.market.api.dto.aftersales.AllocationResponseDTO;
import com.yifulu.market.api.dto.aftersales.DamagedAssetClaimDTO;
import com.yifulu.market.api.dto.aftersales.TimelineEntryResponseDTO;
import com.yifulu.market.api.dto.cart.CartItemResponseDTO;
import com.yifulu.market.api.dto.catalog.AssetLineResponseDTO;
import com.yifulu.market.api.dto.catalog.CategoryResponseDTO;
import com.yifulu.market.api.dto.catalog.ClearanceLotResponseDTO;
import com.yifulu.market.api.dto.catalog.DisclosureResponseDTO;
import com.yifulu.market.api.dto.catalog.ListingResponseDTO;
import com.yifulu.market.api.dto.catalog.MixedBatchPolicyResponseDTO;
import com.yifulu.market.api.dto.catalog.TierResponseDTO;
import com.yifulu.market.api.dto.catalog.WholesaleOfferResponseDTO;
import com.yifulu.market.api.dto.fulfillment.FulfillmentDispatchResponseDTO;
import com.yifulu.market.api.dto.fulfillment.ShipmentResponseDTO;
import com.yifulu.market.api.dto.fulfillment.TrackingResultResponseDTO;
import com.yifulu.market.api.dto.fulfillment.WaybillResultResponseDTO;
import com.yifulu.market.api.dto.fulfillment.WechatShippingSyncResponseDTO;
import com.yifulu.market.api.dto.identity.LoginResultResponseDTO;
import com.yifulu.market.api.dto.identity.RoleBindingResponseDTO;
import com.yifulu.market.api.dto.identity.RoleDefinitionResponseDTO;
import com.yifulu.market.api.dto.inventory.InventoryItemResponseDTO;
import com.yifulu.market.api.dto.merchant.MerchantResponseDTO;
import com.yifulu.market.api.dto.merchant.MerchantTaxPolicyDTO;
import com.yifulu.market.api.dto.merchant.PickupPointResponseDTO;
import com.yifulu.market.api.dto.merchant.StorefrontResponseDTO;
import com.yifulu.market.api.dto.merchant.SupplierResponseDTO;
import com.yifulu.market.api.dto.operations.AuditEntryResponseDTO;
import com.yifulu.market.api.dto.operations.InboxEntryResponseDTO;
import com.yifulu.market.api.dto.operations.ReviewRecordResponseDTO;
import com.yifulu.market.api.dto.payment.InvoiceDocumentResponseDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileResponseDTO;
import com.yifulu.market.api.dto.payment.InvoiceResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentOrderResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentVoucherResponseDTO;
import com.yifulu.market.api.dto.payment.PrepayResponseDTO;
import com.yifulu.market.api.dto.payment.ReconciliationResponseDTO;
import com.yifulu.market.api.dto.payment.RefundOrderResponseDTO;
import com.yifulu.market.api.dto.trade.AppointmentResponseDTO;
import com.yifulu.market.api.dto.trade.QuotationResponseDTO;
import com.yifulu.market.api.dto.trade.FinanceOrderResponseDTO;
import com.yifulu.market.api.dto.trade.TradeOrderResponseDTO;
import com.yifulu.market.cases.operations.ReadView;
import com.yifulu.market.types.Codec;
import static com.yifulu.market.trigger.ResponseShape.ENUM;
import static com.yifulu.market.trigger.ResponseShape.FLAG;
import static com.yifulu.market.trigger.ResponseShape.INTEGER;
import static com.yifulu.market.trigger.ResponseShape.TEXT;
import static com.yifulu.market.trigger.ResponseShape.TIME;
import static com.yifulu.market.trigger.ResponseShape.alternatives;
import static com.yifulu.market.trigger.ResponseShape.dictionary;
import static com.yifulu.market.trigger.ResponseShape.fields;
import static com.yifulu.market.trigger.ResponseShape.list;
import static com.yifulu.market.trigger.ResponseShape.model;
import com.yifulu.market.cases.identity.IdentityCases.LoginResult;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.TimelineEntry;
import com.yifulu.market.domain.aftersales.model.valobj.DamagedAssetClaim;
import com.yifulu.market.domain.cart.model.aggregate.Cart.Item;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot.AssetLine;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.cases.fulfillment.SupplierDispatchView;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort.TrackingResult;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort.WaybillResult;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.valobj.StaticRoleView;
import com.yifulu.market.domain.identity.model.valobj.UserRoleBinding;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.cases.merchant.MerchantReadinessEvaluator;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort.Prepay;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget.Allocation;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer.Tier;

/** Projections are applied to the already-authorized, possibly masked case result. */
public final class ReadContracts {
    final TradeResponseMapper trade;
    private final ResponseShape buyerOrder;
    private final ResponseShape visibleOrder;
    private final ResponseShape reviewRecord;
    private final ResponseShape merchant;

    public ReadContracts(Codec codec) {
        this(codec, m -> MerchantReadinessEvaluator.evaluate(m, null, null));
    }

    public ReadContracts(
            Codec codec, java.util.function.Function<Merchant, MerchantReadinessEvaluator.Result> readinessEvaluator) {
        trade = new TradeResponseMapper(codec);
        buyerOrder = model(TradeOrder.class, TradeOrderResponseDTO.class, trade::from);
        visibleOrder = model(TradeOrder.class, FinanceOrderResponseDTO.class, trade::forFinance);
        reviewRecord = model(ReviewRecord.class, ReviewRecordResponseDTO.class,
                review -> ReadModelMapper.from(review, codec));
        var evaluator = readinessEvaluator != null
                ? readinessEvaluator
                : (java.util.function.Function<Merchant, MerchantReadinessEvaluator.Result>) m -> MerchantReadinessEvaluator
                        .evaluate(m, null, null);
        merchant = model(Merchant.class, MerchantResponseDTO.class,
                m -> CommandResponseMapper.from(m, evaluator.apply(m)));
    }

    public TradeResponseMapper trade() {
        return trade;
    }

    public com.yifulu.market.api.dto.common.HttpData projectResource(ReadView view, boolean buyer, Object aggregate) {
        return (com.yifulu.market.api.dto.common.HttpData) resource(view, buyer).apply(aggregate);
    }

    public java.util.List<Object> projectPageItems(
            ReadView view, boolean buyer, boolean enrich, java.util.List<?> items) {
        if (view == ReadView.ORDERS && buyer && enrich) {
            return items.stream().map(this::projectEnrichedBuyerOrder).toList();
        }
        var shape = row(view, buyer, enrich);
        return items.stream().map(shape::apply).toList();
    }

    @SuppressWarnings("unchecked")
    private Object projectEnrichedBuyerOrder(Object raw) {
        var source = (java.util.Map<String, Object>) raw;
        var baseDto = trade.from((TradeOrder) source.get("_sourceOrder"));
        var out = new java.util.LinkedHashMap<String, Object>();
        try {
            for (var component : baseDto.getClass().getRecordComponents()) {
                out.put(component.getName(), component.getAccessor().invoke(baseDto));
            }
        } catch (ReflectiveOperationException ex) {
            throw new IllegalStateException(ex);
        }
        var extras = (java.util.Map<String, Object>) ENRICHED_BUYER_ORDER_EXTRAS.apply(source);
        out.putAll(extras);
        return out;
    }

    static final ResponseShape MERCHANT_TAX_POLICY = model(MerchantTaxPolicy.class, MerchantTaxPolicyDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape MERCHANT = model(Merchant.class, MerchantResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape STOREFRONT = model(Storefront.class, StorefrontResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape PICKUP_POINT = model(PickupPoint.class, PickupPointResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape SUPPLIER = model(Supplier.class, SupplierResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape CATEGORY = model(Category.class, CategoryResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape ROLE_DEFINITION = model(StaticRoleView.class, RoleDefinitionResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape ROLE_BINDING = model(UserRoleBinding.class, RoleBindingResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape LISTING = model(Listing.class, ListingResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape CLEARANCE_LOT = model(ClearanceLot.class, ClearanceLotResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape WHOLESALE_OFFER = model(WholesaleOffer.class, WholesaleOfferResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape MIXED_BATCH_POLICY = model(MixedBatchPolicy.class,
            MixedBatchPolicyResponseDTO.class, CommandResponseMapper::from);
    static final ResponseShape INVENTORY_ITEM = model(InventoryItem.class, InventoryItemResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape QUOTATION = model(Quotation.class, QuotationResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape APPOINTMENT = model(Appointment.class, AppointmentResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape PAYMENT_ORDER = model(PaymentOrder.class, PaymentOrderResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape PAYMENT_VOUCHER = model(PaymentVoucher.class, PaymentVoucherResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape REFUND_ORDER = model(RefundOrder.class, RefundOrderResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape SHIPMENT = model(Shipment.class, ShipmentResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape FULFILLMENT_DISPATCH = model(SupplierDispatchView.class,
            FulfillmentDispatchResponseDTO.class, ReadModelMapper::from);
    static final ResponseShape WECHAT_SHIPPING_SYNC = model(WechatShippingSync.class,
            WechatShippingSyncResponseDTO.class, CommandResponseMapper::from);
    static final ResponseShape AFTER_SALES_CASE = model(AfterSalesCase.class, AfterSalesCaseResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape INVOICE_PROFILE = model(InvoiceProfile.class, InvoiceProfileResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape INVOICE_REQUEST = model(InvoiceRequest.class, InvoiceResponseDTO.class,
            ReadModelMapper::from);
    static final ResponseShape INVOICE_DOCUMENT = model(TaxInvoiceDocument.class, InvoiceDocumentResponseDTO.class,
            ReadModelMapper::from);
    static final ResponseShape RECONCILIATION = model(Reconciliation.class, ReconciliationResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape INBOX_ENTRY = model(InboxEntry.class, InboxEntryResponseDTO.class,
            ReadModelMapper::from);
    static final ResponseShape AUDIT_ENTRY = model(AuditEntry.class, AuditEntryResponseDTO.class,
            ReadModelMapper::from);
    static final ResponseShape ITEM = model(Item.class, CartItemResponseDTO.class, CommandResponseMapper::from);
    static final ResponseShape ASSET_LINE = model(AssetLine.class, AssetLineResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape TIER = model(Tier.class, TierResponseDTO.class, CommandResponseMapper::from);
    static final ResponseShape TIMELINE_ENTRY = model(TimelineEntry.class, TimelineEntryResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape ALLOCATION = model(Allocation.class, AllocationResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape DAMAGED_ASSET_CLAIM = model(DamagedAssetClaim.class, DamagedAssetClaimDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape DISCLOSURE = model(Disclosure.class, DisclosureResponseDTO.class,
            CommandResponseMapper::from);
    static final ResponseShape LOGIN_RESULT = model(LoginResult.class, LoginResultResponseDTO.class,
            ReadModelMapper::from);
    static final ResponseShape PREPAY = model(Prepay.class, PrepayResponseDTO.class, ReadModelMapper::from);
    static final ResponseShape TRACKING_RESULT = model(TrackingResult.class, TrackingResultResponseDTO.class,
            ReadModelMapper::from);
    static final ResponseShape WAYBILL_RESULT = model(WaybillResult.class, WaybillResultResponseDTO.class,
            ReadModelMapper::from);
    static final ResponseShape AFTER_SALES_POOLS = model(
            com.yifulu.market.domain.aftersales.model.valobj.RefundPoolAvailability.class,
            AfterSalesPoolsResponseDTO.class, ReadModelMapper::from);

    static final ResponseShape TEXTS = list(TEXT);
    static final ResponseShape PUBLIC_LOT = fields()
            .add(TEXT, "id merchantId title category saleMode")
            .add(INTEGER, "version unitOrLotPriceCents deliveryFeeCents")
            .add(list(ASSET_LINE), "assets").add(FLAG, "negotiable").add(DISCLOSURE, "disclosure")
            .add(list(ENUM), "deliveryMethods").add(TIME, "expiresAt").add(ENUM, "fulfillmentMode").build();

    private static final ResponseShape LISTING_DETAIL = alternatives(
            v -> v instanceof WholesaleOffer ? WHOLESALE_OFFER : CLEARANCE_LOT,
            WHOLESALE_OFFER, CLEARANCE_LOT);
    private static final ResponseShape ENRICHED_LISTING = fields()
            .add(TEXT, "id merchantId scene targetId state reviewReason stockId _merchantName _effectiveState")
            .add(TEXT.nullable(), "_sellerType")
            .add(INTEGER, "version contentVersion").add(TIME.nullable(), "publishedAt")
            .add(LISTING_DETAIL.nullable(), "_detail")
            .add(INVENTORY_ITEM.nullable(), "_inventory")
            .add(FLAG, "_merchantActive _expired _hasReserved _soldTakeAll").build();
    private static final ResponseShape ENRICHED_MERCHANT = fields()
            .add(TEXT,
                    "id ownerId legalName qualificationRef state reason payeeRef readinessState _shopName _servicePhone _pickupAddress _logoRef")
            .add(TEXT.nullable(), "_ownerLogin _ownerStatus")
            .add(INTEGER, "version _pickupPointCount").add(TEXTS, "categories readinessMissingItems")
            .add(dictionary(TEXTS), "members")
            .add(FLAG, "selfOperated").add(ENUM, "sellerType").add(MERCHANT_TAX_POLICY, "taxPolicy")
            .add(STOREFRONT.nullable(), "_storefront").build();
    private static final ResponseShape ENRICHED_PAYMENT = fields()
            .add(TEXT, "id ownerId merchantId orderId channel payeeRef state _merchantName")
            .add(TEXT.nullable(), "providerTradeNo _sellerType claimMakerBy claimMakerRef")
            .add(INTEGER, "version amountCents refundedCents")
            .add(TIME.nullable(),
                    "paidAt voucherDeadlineAt verificationDeadlineAt prepayRequestedAt claimMakerReceivedAt")
            .build();
    private static final ResponseShape ENRICHED_VOUCHER = fields()
            .add(TEXT, "id ownerId merchantId paymentId state _merchantName")
            .add(TEXT.nullable(), "payerNote reviewedBy bankReference _sellerType preVerifiedBy")
            .add(INTEGER, "version")
            .add(INTEGER.nullable(), "preVerifiedAmountCents")
            .add(TEXTS, "evidenceIds")
            .add(TIME, "submittedAt")
            .add(TIME.nullable(), "preVerifiedReceivedAt").build();
    private static final ResponseShape ENRICHED_REFUND = fields()
            .add(TEXT,
                    "id ownerId merchantId orderId paymentId state requestedBy settlementChannel providerStatus _merchantName")
            .add(TEXT.nullable(), "afterSalesId providerRefundNo authorizedBy _sellerType")
            .add(INTEGER, "version amountCents")
            .add(TIME.nullable(), "confirmedAt authorizedAt providerRefundedAt").build();
    private static final ResponseShape ENRICHED_RECONCILIATION = fields()
            .add(TEXT, "id ownerId merchantId sourceReference status _merchantName")
            .add(TEXT.nullable(), "channel payeeRef _sellerType")
            .add(INTEGER, "version comparedRows comparedPayments comparedRefunds")
            .add(TEXTS, "mismatches").add(TIME, "createdAt").add(TIME.nullable(), "periodStart periodEnd").build();
    private static final ResponseShape ENRICHED_INVOICE = fields()
            .add(TEXT,
                    "id ownerId merchantId orderId invoiceType buyerKind title taxId email bankName bankAccount registerAddress registerPhone state invoiceNo evidenceId issuedBy rejectReason redFlushReason redFlushInvoiceNo redFlushEvidenceId redFlushedBy issuerMode _merchantName")
            .add(TEXT.nullable(), "_sellerType")
            .add(INTEGER, "version amountCents").add(FLAG, "redAmountVerificationRequired")
            .add(list(INVOICE_DOCUMENT), "history")
            .add(TIME, "createdAt updatedAt").add(TIME.nullable(), "issuedAt redFlushedAt").build();
    private static final ResponseShape ENRICHED_ROLE_BINDING = fields()
            .add(TEXT, "id ownerId scopeType scopeId roleId")
            .add(TEXT.nullable(), "_ownerLogin _ownerStatus")
            .add(INTEGER, "version")
            .add(FLAG, "enabled").build();
    private static final ResponseShape BUYER_SHIPMENT_SUMMARY = fields()
            .add(TEXT,
                    "id orderId merchantId method state fulfillmentMode carrier trackingNo previousCarrier previousTrackingNo pickupLocation")
            .add(INTEGER, "trackingCorrectionCount")
            .add(dictionary(INTEGER), "quantities received inTransitRefunded")
            .add(TIME.nullable(), "pickupExpiresAt shippedAt")
            .build();
    private static final ResponseShape ENRICHED_BUYER_ORDER_EXTRAS = fields()
            .add(TEXT, "_shopName")
            .add(TEXT.nullable(), "_sellerType")
            .add(MERCHANT_TAX_POLICY.nullable(), "_taxPolicy")
            .add(dictionary(TEXT), "_lineImages")
            .add(list(BUYER_SHIPMENT_SUMMARY), "_shipments")
            .add(PAYMENT_ORDER.nullable(), "_latestPayment")
            .add(PAYMENT_VOUCHER.nullable(), "_latestVoucher")
            .add(TEXT.nullable(), "_invoiceState")
            .add(INVOICE_REQUEST.nullable(), "_latestInvoice")
            .add(TEXTS, "_allowedActions")
            .build();
    private static final ResponseShape ENRICHED_APPOINTMENT = fields()
            .add(TEXT, "id ownerId merchantId lotId message state contactPhone _lotTitle _effectiveState")
            .add(TEXT.nullable(), "reply _invalidReason")
            .add(INTEGER, "version")
            .add(TIME, "requestedAt")
            .add(FLAG, "_expired _actionable").build();
    private static final ResponseShape ENRICHED_BUYER_APPOINTMENT = fields()
            .add(TEXT,
                    "id ownerId merchantId lotId message state contactPhone _lotTitle _effectiveState _shopName _firstImage")
            .add(TEXT.nullable(), "reply _invalidReason _sellerType")
            .add(INTEGER, "version")
            .add(TIME, "requestedAt")
            .add(FLAG, "_expired _actionable").build();

    private ResponseShape enrichedBuyerInvoice() {
        return fields()
                .add(TEXT,
                        "id ownerId merchantId orderId invoiceType buyerKind title taxId email bankName bankAccount registerAddress registerPhone state invoiceNo evidenceId issuedBy rejectReason redFlushReason redFlushInvoiceNo redFlushEvidenceId redFlushedBy issuerMode _shopName")
                .add(TEXT.nullable(), "_sellerType")
                .add(MERCHANT_TAX_POLICY.nullable(), "_taxPolicy")
                .add(buyerOrder.nullable(), "_order")
                .add(INTEGER, "version amountCents").add(FLAG, "redAmountVerificationRequired")
                .add(list(INVOICE_DOCUMENT), "history")
                .add(TIME, "createdAt updatedAt").add(TIME.nullable(), "issuedAt redFlushedAt").build();
    }

    private static ResponseShape enrichedQuote(boolean buyer) {
        var b = fields()
                .add(TEXT, buyer
                        ? "id ownerId merchantId lotId saleMode message state _lotTitle _lotUnit _effectiveState _shopName _firstImage"
                        : "id ownerId merchantId lotId saleMode message state _lotTitle _lotUnit _effectiveState")
                .add(TEXT.nullable(), buyer ? "orderId _invalidReason _sellerType" : "orderId _invalidReason")
                .add(INTEGER, "version lotVersion quantity goodsTotalCents")
                .add(TIME, "createdAt")
                .add(TIME.nullable(), "expiresAt")
                .add(FLAG, "_expired _actionable")
                .require("expiresAt")
                .add((buyer ? PUBLIC_LOT : CLEARANCE_LOT).nullable(), "_lot");
        return b.build();
    }

    private ResponseShape enrichedAfterSales(boolean buyer) {
        var b = fields().add(TEXT, buyer
                ? "id ownerId merchantId orderId type reason state decisionReason resolutionMode _shopName"
                : "id ownerId merchantId orderId type reason state decisionReason resolutionMode")
                .add(TEXT.nullable(),
                        buyer ? "returnCarrier returnTracking _sellerType" : "returnCarrier returnTracking")
                .add(INTEGER, "version").add(ALLOCATION, "allocation")
                .add(dictionary(INTEGER), "counterLineAmountsCents")
                .add(list(DAMAGED_ASSET_CLAIM), "assetClaims")
                .add(TEXTS, "evidenceIds")
                .add(TIME, "createdAt reviewDeadline").add(list(TIMELINE_ENTRY), "timeline")
                .add((buyer ? buyerOrder : visibleOrder).nullable(), "_order").add(REFUND_ORDER.nullable(), "_refund");
        return b.build();
    }

    public ResponseShape resource(ReadView view, boolean buyer) {
        return switch (view) {
            case ORDERS -> buyer ? buyerOrder : visibleOrder;
            case MERCHANTS -> merchant;
            case STOREFRONTS -> STOREFRONT;
            case PICKUP_POINTS -> PICKUP_POINT;
            case SUPPLIERS -> SUPPLIER;
            case CATEGORIES -> CATEGORY;
            case REVIEWS -> reviewRecord;
            case ROLES -> ROLE_DEFINITION;
            case ROLE_BINDINGS -> ROLE_BINDING;
            case LISTINGS -> LISTING;
            case LOTS -> CLEARANCE_LOT;
            case OFFERS -> WHOLESALE_OFFER;
            case MIXED -> MIXED_BATCH_POLICY;
            case INVENTORY -> INVENTORY_ITEM;
            case QUOTES -> QUOTATION;
            case APPOINTMENTS -> APPOINTMENT;
            case PAYMENTS -> PAYMENT_ORDER;
            case VOUCHERS -> PAYMENT_VOUCHER;
            case REFUNDS -> REFUND_ORDER;
            case SHIPMENTS -> SHIPMENT;
            case DISPATCHES -> FULFILLMENT_DISPATCH;
            case WECHAT_SHIPPING -> WECHAT_SHIPPING_SYNC;
            case AFTER_SALES -> AFTER_SALES_CASE;
            case INVOICE_PROFILES -> INVOICE_PROFILE;
            case INVOICES -> INVOICE_REQUEST;
            case RECONCILIATION -> RECONCILIATION;
            case INBOX -> INBOX_ENTRY;
            case AUDIT -> AUDIT_ENTRY;
        };
    }

    public ResponseShape row(ReadView view, boolean buyer, boolean enrich) {
        if (!enrich)
            return resource(view, buyer);
        return switch (view) {
            case LISTINGS -> ENRICHED_LISTING;
            case MERCHANTS -> ENRICHED_MERCHANT;
            case QUOTES -> enrichedQuote(buyer);
            case APPOINTMENTS -> buyer ? ENRICHED_BUYER_APPOINTMENT : ENRICHED_APPOINTMENT;
            case AFTER_SALES -> enrichedAfterSales(buyer);
            case PAYMENTS -> buyer ? PAYMENT_ORDER : ENRICHED_PAYMENT;
            case VOUCHERS -> buyer ? PAYMENT_VOUCHER : ENRICHED_VOUCHER;
            case REFUNDS -> buyer ? REFUND_ORDER : ENRICHED_REFUND;
            case RECONCILIATION -> buyer ? RECONCILIATION : ENRICHED_RECONCILIATION;
            case INVOICES -> buyer ? enrichedBuyerInvoice() : ENRICHED_INVOICE;
            case ROLE_BINDINGS -> buyer ? ROLE_BINDING : ENRICHED_ROLE_BINDING;
            default -> resource(view, buyer);
        };
    }

    public static ResponseShape pageWith(ResponseShape rows) {
        return fields().add(list(rows), "items").add(TEXT.nullable(), "nextCursor").require("items nextCursor").build();
    }
}
