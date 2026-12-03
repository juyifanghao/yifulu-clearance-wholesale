package com.yifulu.market.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Public request values shared with use cases that require no domain conversion. */
public final class ScalarRequests {
    private ScalarRequests() {
    }

    public record MerchantApply(String legalName, String qualificationRef, Set<String> categories) {}

    public record MerchantStatusReason(String merchantId, String reason) {}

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

    public record MemberChange(String merchantId, String userId, Set<String> roles) {}

    public record MerchantResubmit(String merchantId, String qualificationRef, Set<String> categories) {}

    public record MixedCreate(String merchantId, String thresholdType, long minimum, boolean waiveSkuMinimum,
            String quantityUnit) {}

    public record ListingReview(String listingId, long expectedContentVersion, boolean approve, String reason) {}

    public record ListingSuspend(String listingId, String reason) {}

    public record ListingResubmit(String listingId) {}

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

    public record AttributeHistoricalRefund(String shipmentId, String lineId, int quantity, String reason,
            String afterSalesId, String refundReceiptEvidenceId, String carrierEvidenceId) {
        public AttributeHistoricalRefund(String shipmentId, String lineId, int quantity, String reason) {
            this(shipmentId, lineId, quantity, reason, null, null, null);
        }
        /** 仅在可选扩展字段非空时写入有序 Map，保证新增可选字段前后的历史命令幂等哈希指纹完全兼容，不可改为固定组件 Record。 */
        public Object fingerprintFields() {
            var fields = new java.util.TreeMap<String, Object>();
            fields.put("shipmentId", shipmentId);
            fields.put("lineId", lineId);
            fields.put("quantity", quantity);
            fields.put("reason", reason);
            if (afterSalesId != null)
                fields.put("afterSalesId", afterSalesId);
            if (refundReceiptEvidenceId != null)
                fields.put("refundReceiptEvidenceId", refundReceiptEvidenceId);
            if (carrierEvidenceId != null)
                fields.put("carrierEvidenceId", carrierEvidenceId);
            return fields;
        }
    }
    public record AttributeRefundSource(String afterSalesId, String lineId, String source, int quantity,
            String evidenceId, String reason) {}

    public record Receive(String shipmentId, Map<String, Integer> cumulative) {}
    public record ExtendPickup(String shipmentId, Instant pickupExpiresAt, String reason) {}

    public record Pickup(String shipmentId, String code) {}

    public record WechatShippingRetry(String syncId) {}

    public record AfterSalesOpen(String orderId, String type, Map<String, Integer> quantities, boolean includeFreight,
            String reason, List<String> evidenceIds, String refundPool, String shipmentId) {
        public AfterSalesOpen(String orderId, String type, Map<String, Integer> quantities, boolean includeFreight,
                String reason, List<String> evidenceIds) {
            this(orderId, type, quantities, includeFreight, reason, evidenceIds, null, null);
        }
        /** 仅在可选扩展字段非空时写入有序 Map，保证新增可选字段前后的历史命令幂等哈希指纹完全兼容，不可改为固定组件 Record。 */
        public Object fingerprintFields() {
            var fields = new java.util.TreeMap<String, Object>();
            fields.put("orderId", orderId);
            fields.put("type", type);
            fields.put("quantities", quantities);
            fields.put("includeFreight", includeFreight);
            fields.put("reason", reason);
            fields.put("evidenceIds", evidenceIds);
            if (refundPool != null)
                fields.put("refundPool", refundPool);
            if (shipmentId != null)
                fields.put("shipmentId", shipmentId);
            return fields;
        }
    }

    public record AfterSalesReview(String afterSalesId, boolean approve, String reason, String returnDisposition) {
        public AfterSalesReview(String afterSalesId, boolean approve, String reason) {
            this(afterSalesId, approve, reason, null);
        }
        /** 仅在可选扩展字段非空时写入有序 Map，保证新增可选字段前后的历史命令幂等哈希指纹完全兼容，不可改为固定组件 Record。 */
        public Object fingerprintFields() {
            var fields = new java.util.TreeMap<String, Object>();
            fields.put("afterSalesId", afterSalesId);
            fields.put("approve", approve);
            fields.put("reason", reason);
            if (returnDisposition != null)
                fields.put("returnDisposition", returnDisposition);
            return fields;
        }
    }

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

    public record RefundCancel(String refundId, String reason) {}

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

    public record InvoiceMarkRedFlushed(String invoiceId, String redFlushInvoiceNo, String redFlushEvidenceId,
            Long actualRedAmountCents) {
        public InvoiceMarkRedFlushed(String invoiceId, String redFlushInvoiceNo, String redFlushEvidenceId) {
            this(invoiceId, redFlushInvoiceNo, redFlushEvidenceId, null);
        }
    }
}
