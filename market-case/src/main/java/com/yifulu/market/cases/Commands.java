package com.yifulu.market.cases;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.time.Instant;
import java.util.*;
/** 用例命令。actorId/tenantId 不由请求体携带。金额全部为分，数量为整数销售单位。 */
public final class Commands {
    private Commands() {
    }
    public record MerchantApply(String legalName, String qualificationRef, Set<String> categories) {}
    public record MerchantReview(String merchantId, boolean approve, String reason, String payeeRef,
            SellerType sellerType) {
        public MerchantReview(String merchantId, boolean approve, String reason, String payeeRef,
                String rawSellerType) {
            this(merchantId, approve, reason, payeeRef, SellerType.fromNullable(rawSellerType));
        }
        public MerchantReview(String merchantId, boolean approve, String reason, String payeeRef) {
            this(merchantId, approve, reason, payeeRef, (SellerType) null);
        }
    }
    public record MerchantSellerTypeChange(String merchantId, SellerType sellerType, String reason) {
        public MerchantSellerTypeChange(String merchantId, String rawSellerType, String reason) {
            this(merchantId, SellerType.parse(rawSellerType), reason);
        }
    }
    public record MerchantSuspend(String merchantId, String reason) {}
    public record MerchantRestore(String merchantId, String reason) {}
    public record StorefrontSave(String merchantId, String shopName, String logoRef, String intro, String servicePhone,
            String pickupAddress) {}
    public record PickupPointCreate(String merchantId, String name, String address, String contactPhone,
            String businessHours) {
        public PickupPointCreate(String merchantId, String name, String address, String contactPhone) {
            this(merchantId, name, address, contactPhone, "");
        }
    }
    public record PickupPointUpdate(String pickupPointId, String name, String address, String contactPhone,
            String businessHours, Boolean enabled) {
        public PickupPointUpdate(String pickupPointId, String name, String address, String contactPhone,
                String businessHours, boolean enabled) {
            this(pickupPointId, name, address, contactPhone, businessHours, Boolean.valueOf(enabled));
        }
    }
    public record CategorySave(String code, String name, String parentCode, Set<MarketScene> scenes, int sortOrder,
            boolean enabled) {}
    public record MemberChange(String merchantId, String userId, Set<String> roles) {}
    public record MerchantResubmit(String merchantId, String qualificationRef, Set<String> categories) {}
    public record ClearanceCreate(String merchantId, String title, String category, String saleMode,
            List<ClearanceLot.AssetLine> assets,
            long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
        public ClearanceCreate(String merchantId, String title, String category, String saleMode,
                List<ClearanceLot.AssetLine> assets,
                long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt,
                String rawFulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(merchantId, title, category, saleMode, assets, priceCents, negotiable, disclosure, deliveryMethods,
                    deliveryFeeCents, expiresAt, FulfillmentMode.fromNullable(rawFulfillmentMode), supplierId,
                    supplierSkuCode, supplierCostCents);
        }
        public ClearanceCreate(String merchantId, String title, String category, String saleMode,
                List<ClearanceLot.AssetLine> assets,
                long priceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt) {
            this(merchantId, title, category, saleMode, assets, priceCents, negotiable, disclosure, deliveryMethods,
                    deliveryFeeCents, expiresAt, (FulfillmentMode) null, null, null, null);
        }
    }
    public record WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
            String unit,
            int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
            Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
            int stock,
            Map<String, String> specs,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
        public WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
                String unit,
                int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
                int stock,
                Map<String, String> specs, String rawFulfillmentMode, String supplierId, String supplierSkuCode,
                Long supplierCostCents) {
            this(merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers, mixedGroupId,
                    deliveryMethods, deliveryFeeCents, description, images, stock, specs,
                    FulfillmentMode.fromNullable(rawFulfillmentMode), supplierId, supplierSkuCode, supplierCostCents);
        }
        public WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
                String unit,
                int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
                int stock,
                Map<String, String> specs) {
            this(merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers, mixedGroupId,
                    deliveryMethods, deliveryFeeCents, description, images, stock, specs, (FulfillmentMode) null, null,
                    null, null);
        }
        public WholesaleCreate(String merchantId, String spuId, String skuCode, String title, String category,
                String unit,
                int minOrderQty, int purchaseStep, List<WholesaleOffer.Tier> tiers, String mixedGroupId,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images,
                int stock) {
            this(merchantId, spuId, skuCode, title, category, unit, minOrderQty, purchaseStep, tiers, mixedGroupId,
                    deliveryMethods, deliveryFeeCents, description, images, stock, Map.of(), (FulfillmentMode) null,
                    null, null, null);
        }
    }
    public record MixedCreate(String merchantId, String thresholdType, long minimum, boolean waiveSkuMinimum,
            String quantityUnit) {}
    public record ListingReview(String listingId, long expectedContentVersion, boolean approve, String reason) {}
    public record ListingSuspend(String listingId, String reason) {}
    public record ListingResubmit(String listingId) {}
    public record Reprice(String offerId, long expectedVersion, int minOrderQty, int purchaseStep,
            List<WholesaleOffer.Tier> tiers) {}
    public record StockAdjust(String stockId, long expectedVersion, int delta, String reason) {}
    public record CartChange(String listingId, int quantity, long expectedVersion, Boolean selected) {
        public CartChange(String listingId, int quantity, long expectedVersion) {
            this(listingId, quantity, expectedVersion, null);
        }
    }
    public record CartItemMutation(String listingId, Integer quantity, Integer delta, Boolean selected) {
        public CartItemMutation(String listingId, Integer quantity, Integer delta) {
            this(listingId, quantity, delta, null);
        }
    }
    public record CartBatchChange(List<CartItemMutation> items, Long expectedVersion) {
        public CartBatchChange(List<CartItemMutation> items) {
            this(items, null);
        }
    }
    public record QuoteRequest(String lotId, int quantity, String message) {}
    public record QuoteIssue(String quotationId, long goodsCents, Instant expiresAt) {}
    public record QuoteId(String quotationId) {}
    public record AppointmentCreate(String lotId, Instant requestedAt, String message) {}
    public record AppointmentReply(String appointmentId, String reply, boolean accept) {}
    public record AppointmentId(String appointmentId) {}
    public record Selection(String listingId, int quantity, String quotationId) {}
    public record Preview(List<Selection> selections, Delivery delivery, String pickupPointId, Boolean fromCart) {
        public Preview(List<Selection> selections, Delivery delivery, String pickupPointId) {
            this(selections, delivery, pickupPointId, false);
        }
        public Preview(List<Selection> selections, Delivery delivery) {
            this(selections, delivery, null, false);
        }
    }
    public record PlaceOrder(String checkoutQuoteId) {}
    public record PickupLookup(String merchantId, String code) {}
    public record WaybillIssue(
            String merchantId,
            String orderId,
            String supplierId,
            String dispatchId,
            String carrierCode) {}
    public record OrderId(String orderId) {}
    public record PaymentCreate(String orderId, String channel) {}
    public record VoucherSubmit(String paymentId, List<String> evidenceIds, String payerNote) {}
    public record BankVerify(String voucherId, boolean approve, String bankReference, long amountCents, String payeeRef,
            Instant receivedAt, String note) {
        public BankVerify(String voucherId, boolean approve, String bankReference, long amountCents, String payeeRef,
                Instant receivedAt) {
            this(voucherId, approve, bankReference, amountCents, payeeRef, receivedAt, null);
        }
    }
    public record BankClaim(String orderId, String bankReference, long amountCents, String payeeRef, Instant receivedAt,
            String note) {
        public BankClaim(String orderId, String bankReference, long amountCents, String payeeRef, Instant receivedAt) {
            this(orderId, bankReference, amountCents, payeeRef, receivedAt, null);
        }
    }
    public record TestPayment(String paymentId, long amountCents, String payeeRef, String providerTradeNo) {}
    public record CloseUnpaid(String orderId, String paymentId, String bankCheckReference) {}
    public record Ship(String orderId, Map<String, Integer> quantities, String carrier, String trackingNo,
            String pickupLocation, Instant pickupExpiresAt, String carrierCode) {
        public Ship(String orderId, Map<String, Integer> quantities, String carrier, String trackingNo,
                String pickupLocation, Instant pickupExpiresAt) {
            this(orderId, quantities, carrier, trackingNo, pickupLocation, pickupExpiresAt, null);
        }
    }
    public record Receive(String shipmentId, Map<String, Integer> cumulative) {}
    public record Pickup(String shipmentId, String code) {}
    public record WechatShippingRetry(String syncId) {}
    public record AfterSalesOpen(String orderId, String type, Map<String, Integer> quantities, boolean includeFreight,
            String reason, List<String> evidenceIds) {}
    public record AfterSalesReview(String afterSalesId, boolean approve, String reason) {}
    public record AfterSalesDispute(String afterSalesId, String reason) {}
    public record AfterSalesId(String afterSalesId) {}
    public record ReturnGoods(String afterSalesId, String carrier, String trackingNo) {}
    public record ReturnInspect(String afterSalesId, Boolean approved, String note) {
        public ReturnInspect(String afterSalesId, String note) {
            this(afterSalesId, Boolean.TRUE, note);
        }
    }
    public record LatePaymentRefund(String orderId, String reason) {}
    public record RefundConfirm(String refundId, String externalReference, long amountCents, Instant refundedAt) {
        public RefundConfirm(String refundId, String externalReference, long amountCents) {
            this(refundId, externalReference, amountCents, null);
        }
    }
    public record EvidenceUpload(String mediaType, String base64, String purpose) {}
    public record StatementRow(
            String providerTradeNo,
            long paidCents,
            long refundedCents,
            String entryType,
            String channel,
            String payeeRef,
            String providerRefundNo,
            Instant occurredAt) {
        public StatementRow(String providerTradeNo, long paidCents, long refundedCents) {
            this(providerTradeNo, paidCents, refundedCents, null, null, null, null, null);
        }
    }
    public record Reconcile(
            String merchantId,
            String sourceReference,
            List<StatementRow> rows,
            Instant periodStart,
            Instant periodEnd,
            String channel,
            String payeeRef) {
        public Reconcile(String merchantId, String sourceReference, List<StatementRow> rows) {
            this(merchantId, sourceReference, rows, null, null, null, null);
        }
    }
    public record RoleChange(String userId, Set<String> roles) {}
    public record UserStatusChange(String userId, boolean enabled, String reason) {}
    public record AccountDelete(String confirmation) {}
    public record RoleCreate(String scopeType, String scopeId, String code, String name, Set<String> permissions) {}
    public record RoleUpdate(String roleId, String name, Set<String> permissions, boolean enabled) {}
    public record RoleBindingChange(String userId, String roleId, String scopeType, String scopeId, boolean enabled) {}
    /** 批次组成和销售模式不可在修订命令中变更。 */
    public record ClearanceRevise(String lotId, long expectedVersion, String title, long priceCents, boolean negotiable,
            com.yifulu.market.domain.catalog.model.valobj.Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
        public ClearanceRevise(String lotId, long expectedVersion, String title, long priceCents, boolean negotiable,
                com.yifulu.market.domain.catalog.model.valobj.Disclosure disclosure,
                Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt,
                String rawFulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(lotId, expectedVersion, title, priceCents, negotiable, disclosure, deliveryMethods, deliveryFeeCents,
                    expiresAt, FulfillmentMode.fromNullable(rawFulfillmentMode), supplierId, supplierSkuCode,
                    supplierCostCents);
        }
        public ClearanceRevise(String lotId, long expectedVersion, String title, long priceCents, boolean negotiable,
                com.yifulu.market.domain.catalog.model.valobj.Disclosure disclosure,
                Set<DeliveryMethod> deliveryMethods,
                long deliveryFeeCents, Instant expiresAt) {
            this(lotId, expectedVersion, title, priceCents, negotiable, disclosure, deliveryMethods, deliveryFeeCents,
                    expiresAt, (FulfillmentMode) null, null, null, null);
        }
    }
    public record WholesaleRevise(String offerId, long expectedVersion, String title, String description,
            List<String> images,
            Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Map<String, String> specs,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
        public WholesaleRevise(String offerId, long expectedVersion, String title, String description,
                List<String> images,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Map<String, String> specs,
                String rawFulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents) {
            this(offerId, expectedVersion, title, description, images, deliveryMethods, deliveryFeeCents, specs,
                    FulfillmentMode.fromNullable(rawFulfillmentMode), supplierId, supplierSkuCode, supplierCostCents);
        }
        public WholesaleRevise(String offerId, long expectedVersion, String title, String description,
                List<String> images,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Map<String, String> specs) {
            this(offerId, expectedVersion, title, description, images, deliveryMethods, deliveryFeeCents, specs,
                    (FulfillmentMode) null, null, null, null);
        }
        public WholesaleRevise(String offerId, long expectedVersion, String title, String description,
                List<String> images,
                Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents) {
            this(offerId, expectedVersion, title, description, images, deliveryMethods, deliveryFeeCents, null,
                    (FulfillmentMode) null, null, null, null);
        }
    }
    public record SupplierCreate(String merchantId, String name, String contactName, String contactPhone,
            String note) {}
    public record SupplierUpdate(String supplierId, String name, String contactName, String contactPhone,
            String note) {}
    public record SupplierStateChange(String supplierId, String state, String reason) {}
    public record SupplierMembersSet(String supplierId, Set<String> memberUserIds) {}
    public record SupplierId(String supplierId) {}
    public record DispatchShip(String dispatchId, Map<String, Integer> quantities, String carrier, String carrierCode,
            String trackingNo) {}
    public record SupplierApiShip(String dispatchId, String externalShipmentNo, Map<String, Integer> quantities,
            String carrier, String carrierCode, String trackingNo) {}
    public record CorrectTracking(String shipmentId, String carrier, String carrierCode, String trackingNo,
            String reason) {}
    public record InvoiceProfileSave(String profileId, String invoiceType, String buyerKind, String title, String taxId,
            String email, String bankName, String bankAccount, String registerAddress, String registerPhone) {}
    public record InvoiceProfileDelete(String profileId) {}
    public record InvoiceRequestCreate(String orderId, String profileId, String invoiceType, String buyerKind,
            String title,
            String taxId, String email, String bankName, String bankAccount, String registerAddress,
            String registerPhone) {
        public static InvoiceRequestCreate fromProfile(String orderId, String profileId) {
            return new InvoiceRequestCreate(orderId, profileId, null, null, null, null, null, null, null, null, null);
        }
    }
    public record InvoiceIssue(String invoiceId, String invoiceNo, String evidenceId) {}
    public record InvoiceReject(String invoiceId, String reason) {}
    public record InvoiceMarkRedFlushed(String invoiceId, String redFlushInvoiceNo, String redFlushEvidenceId) {}
}
