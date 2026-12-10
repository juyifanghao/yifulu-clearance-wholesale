package com.yifulu.market.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class CommandResponses {
    private CommandResponses() {
    }

    public record AfterSalesCase(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String orderId,
            String type,
            Allocation allocation,
            String reason,
            List<String> evidenceIds,
            String state,
            String decisionReason,
            String returnCarrier,
            String returnTracking,
            Instant createdAt,
            Instant reviewDeadline,
            List<TimelineEntry> timeline) implements HttpData {}

    public record TimelineEntry(
            Instant occurredAt,
            String actorId,
            String actorRole,
            String action,
            String targetState,
            String note) implements HttpData {}

    public record Allocation(
            Map<String, Integer> quantities,
            Map<String, Long> cents,
            long freightCents) implements HttpData {}

    public record Cart(
            String id,
            long version,
            String ownerId,
            List<Item> items) implements HttpData {}

    public record Item(
            String listingId,
            String merchantId,
            int quantity,
            long seenVersion,
            Boolean selected) implements HttpData {}

    public record Category(
            String id,
            long version,
            String code,
            String name,
            String parentCode,
            Set<String> scenes,
            int sortOrder,
            boolean enabled) implements HttpData {}

    public record ClearanceLot(
            String id,
            long version,
            String merchantId,
            String title,
            String category,
            String saleMode,
            List<AssetLine> assets,
            long unitOrLotPriceCents,
            boolean negotiable,
            Disclosure disclosure,
            Set<String> deliveryMethods,
            long deliveryFeeCents,
            Instant expiresAt,
            String fulfillmentMode,
            String supplierId,
            String supplierSkuCode,
            Long supplierCostCents,
            String state,
            String reviewReason,
            Instant publishedAt,
            String stockId) implements HttpData {}

    public record AssetLine(
            String assetRef,
            String name,
            int quantity,
            String unit) implements HttpData {}

    public record Disclosure(
            String condition,
            String defects,
            Integer manufactureYear,
            String publicLocation,
            List<String> images,
            String handoverTerms,
            String afterSalesTerms,
            String policyVersion,
            String ownershipDeclaration) implements HttpData {}

    public record Listing(
            String id,
            long version,
            String merchantId,
            String scene,
            String targetId,
            long contentVersion,
            String state,
            String reviewReason,
            Instant publishedAt,
            String stockId) implements HttpData {}

    public record Shipment(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String orderId,
            String method,
            Map<String, Integer> quantities,
            Map<String, Integer> received,
            String carrier,
            String trackingNo,
            String pickupLocation,
            Instant pickupExpiresAt,
            String state,
            String fulfillmentMode,
            String supplierId,
            String dispatchId,
            String trackingSource,
            String carrierCode,
            String externalShipmentNo,
            Integer trackingCorrectionCount,
            String previousCarrier,
            String previousTrackingNo, Map<String, Integer> inTransitRefunded) implements HttpData {}

    public record WechatShippingSync(
            String id,
            long version,
            String buyerUserId,
            String merchantId,
            String orderId,
            String shipmentId,
            String paymentId,
            String transactionId,
            int logisticsType,
            String expressCompany,
            String trackingNo,
            String state,
            int attempts,
            String lastError,
            String providerTraceId,
            Instant nextAttemptAt,
            Instant syncedAt,
            Instant updatedAt) implements HttpData {}

    public record RoleBinding(
            String id,
            long version,
            String ownerId,
            String scopeType,
            String scopeId,
            String roleId,
            boolean enabled) implements HttpData {}

    public record RoleDefinition(
            String id,
            long version,
            String scopeType,
            String scopeId,
            String code,
            String name,
            Set<String> permissions,
            boolean enabled) implements HttpData {}

    public record UserAccount(
            String id,
            long version,
            String login,
            Set<String> platformRoles,
            boolean enabled) implements HttpData {}

    public record InventoryItem(
            String id,
            long version,
            String merchantId,
            int onHand,
            int reserved,
            int sold,
            boolean replenishable,
            int refundRestockQuota) implements HttpData {}

    public record InvoiceProfile(
            String id,
            long version,
            String ownerId,
            String invoiceType,
            String buyerKind,
            String title,
            String taxId,
            String email,
            String bankName,
            String bankAccount,
            String registerAddress,
            String registerPhone,
            String state,
            Instant updatedAt) implements HttpData {}

    public record InvoiceRequest(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String orderId,
            long amountCents,
            String invoiceType,
            String buyerKind,
            String title,
            String taxId,
            String email,
            String bankName,
            String bankAccount,
            String registerAddress,
            String registerPhone,
            String state,
            String invoiceNo,
            String evidenceId,
            String issuedBy,
            Instant issuedAt,
            String rejectReason,
            String redFlushReason,
            String redFlushInvoiceNo,
            String redFlushEvidenceId,
            String redFlushedBy,
            Instant redFlushedAt,
            Instant createdAt,
            Instant updatedAt) implements HttpData {}

    public record Merchant(
            String id,
            long version,
            String ownerId,
            String legalName,
            String qualificationRef,
            Set<String> categories,
            Map<String, Set<String>> members,
            String state,
            String reason,
            String payeeRef,
            boolean selfOperated,
            String sellerType) implements HttpData {}

    public record PickupPoint(
            String id,
            long version,
            String merchantId,
            String name,
            String address,
            String contactPhone,
            String businessHours,
            boolean enabled,
            Instant updatedAt) implements HttpData {}

    public record Storefront(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String shopName,
            String logoRef,
            String intro,
            String servicePhone,
            String pickupAddress,
            Instant updatedAt) implements HttpData {}

    public record Supplier(
            String id,
            long version,
            String merchantId,
            String name,
            String contactName,
            String contactPhone,
            String state,
            Set<String> memberUserIds,
            String apiKeyPrefix,
            String note) implements HttpData {}

    public record Evidence(
            String id,
            long version,
            String ownerId,
            String mediaType,
            String sha256,
            long sizeBytes,
            String purpose,
            Instant createdAt,
            String publicUrl) implements HttpData {}

    public record Appointment(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String lotId,
            Instant requestedAt,
            String message,
            String state,
            String reply) implements HttpData {}

    public record Reconciliation(
            String id,
            long version,
            String ownerId,
            String merchantId,
            Instant createdAt,
            String sourceReference,
            List<String> mismatches,
            int comparedRows,
            Instant periodStart,
            Instant periodEnd,
            String channel,
            String payeeRef,
            int comparedPayments,
            int comparedRefunds,
            String status) implements HttpData {}

    public record PaymentOrder(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String orderId,
            String channel,
            String payeeRef,
            long amountCents,
            String state,
            String providerTradeNo,
            Instant paidAt,
            long refundedCents,
            Instant voucherDeadlineAt,
            Instant verificationDeadlineAt,
            Instant prepayRequestedAt) implements HttpData {}

    public record PaymentVoucher(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String paymentId,
            List<String> evidenceIds,
            String payerNote,
            String state,
            String reviewedBy,
            String bankReference,
            Instant submittedAt) implements HttpData {}

    public record RefundOrder(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String orderId,
            String paymentId,
            String afterSalesId,
            long amountCents,
            String state,
            String providerRefundNo,
            Instant confirmedAt,
            String requestedBy,
            String authorizedBy,
            Instant authorizedAt,
            Instant providerRefundedAt,
            String settlementChannel,
            String providerStatus) implements HttpData {}

    public record Quotation(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String lotId,
            long lotVersion,
            String saleMode,
            int quantity,
            long goodsTotalCents,
            String message,
            String state,
            Instant expiresAt,
            String orderId) implements HttpData {}

    public record MixedBatchPolicy(
            String id,
            long version,
            String merchantId,
            String thresholdType,
            long minimum,
            boolean waiveSkuMinimum,
            String quantityUnit,
            boolean enabled) implements HttpData {}

    public record WholesaleOffer(
            String id,
            long version,
            String merchantId,
            String spuId,
            String skuCode,
            String title,
            String category,
            String unit,
            int minOrderQty,
            int purchaseStep,
            List<Tier> tiers,
            String mixedGroupId,
            Set<String> deliveryMethods,
            long deliveryFeeCents,
            String description,
            List<String> images,
            Map<String, String> specs,
            String fulfillmentMode,
            String supplierId,
            String supplierSkuCode,
            Long supplierCostCents,
            String state,
            String reviewReason,
            Instant publishedAt,
            String stockId) implements HttpData {}

    public record Tier(
            int threshold,
            long unitPriceCents) implements HttpData {}
}
