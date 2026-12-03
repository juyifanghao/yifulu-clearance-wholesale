package com.yifulu.market.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class ReadResponses {
    private ReadResponses() {
    }

    public record InvoiceDocument(String number, String blueInvoiceNo, String evidenceId, Long amountCents,
            Instant registeredAt, Instant verifiedAt) implements HttpData {}

    public record Invoice(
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
            Instant updatedAt,
            boolean redAmountVerificationRequired,
            List<InvoiceDocument> history) implements HttpData {}

    public record FulfillmentDispatch(
            String id,
            long version,
            String merchantId,
            String orderId,
            String supplierId,
            String scene,
            List<DispatchLine> lines,
            String receiver,
            String phone,
            String address,
            Map<String, Integer> shipped,
            String state,
            Instant createdAt, Map<String, Integer> refunded, Map<String, Integer> pendingAttributionQty,
            Map<String, Integer> pendingUnshippedQty, Map<String, Integer> shippableQty) implements HttpData {}

    public record DispatchLine(
            String lineId,
            String listingId,
            String title,
            String supplierSkuCode,
            int quantity,
            Long supplierCostCents) implements HttpData {}

    public record ReviewRecord(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String targetType,
            String targetId,
            long targetVersion,
            String decision,
            String reason,
            String snapshotJson,
            Instant reviewedAt) implements HttpData {}

    public record AuditEntry(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String command,
            String targetType,
            String targetId,
            String requestKey,
            Instant occurredAt) implements HttpData {}

    public record InboxEntry(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String eventType,
            String targetId,
            Instant occurredAt) implements HttpData {}

    public record OutboxEvent(
            String id,
            long version,
            String merchantId,
            String eventType,
            String aggregateType,
            String aggregateId,
            long aggregateVersion,
            String actorId,
            Instant occurredAt,
            Map<String, String> payload,
            String state,
            int attempts,
            Instant nextAttemptAt) implements HttpData {}

    public record LoginResult(
            String token,
            String userId,
            Set<String> platformRoles) implements HttpData {}

    public record Prepay(
            String timeStamp,
            String nonceStr,
            String packageValue,
            String signType,
            String paySign) implements HttpData {}

    public record WaybillResult(
            String provider,
            String waybillId,
            String carrierCode,
            String trackingNo,
            String printPayload) implements HttpData {}

    public record TrackingResult(
            String provider,
            String carrierCode,
            String trackingNo,
            String state,
            List<TrackingEvent> events,
            Instant fetchedAt) implements HttpData {}

    public record TrackingEvent(
            Instant time,
            String status,
            String description,
            String location) implements HttpData {}

    public record AfterSalesPools(
            String orderId,
            Map<String, AfterSalesLinePool> lines) implements HttpData {}

    public record AfterSalesLinePool(
            int wholeRemaining,
            int received,
            int postReceiptAvailable,
            int postReceiptOccupied,
            int unshippedAvailable,
            Map<String, Integer> inTransitByShipment,
            int preReceiptAutoAvailable,
            boolean requiresPoolSelection,
            boolean requiresShipmentSelection,
            boolean preReceiptHistoricalBlocked,
            String blockedCode) implements HttpData {}
}
