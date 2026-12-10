package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.ReadResponses;
import com.yifulu.market.types.Codec;
import java.util.Map;
import com.yifulu.market.cases.IdentityCases.LoginResult;
import com.yifulu.market.cases.SupplierDispatchView;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch.DispatchLine;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort.TrackingEvent;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort.TrackingResult;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort.WaybillResult;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort.Prepay;

public final class ReadModelMapper {
    private ReadModelMapper() {
    }

    public static ReadResponses.Invoice from(com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest value) {
        return new ReadResponses.Invoice(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.amountCents(),
                value.invoiceType(),
                value.buyerKind(),
                value.title(),
                value.taxId(),
                value.email(),
                value.bankName(),
                value.bankAccount(),
                value.registerAddress(),
                value.registerPhone(),
                value.state(),
                value.invoiceNo(),
                value.evidenceId(),
                value.issuedBy(),
                value.issuedAt(),
                value.rejectReason(),
                value.redFlushReason(),
                value.redFlushInvoiceNo(),
                value.redFlushEvidenceId(),
                value.redFlushedBy(),
                value.redFlushedAt(),
                value.createdAt(),
                value.updatedAt(),
                value.requiresRedAmountVerification(),
                value.history().stream().map(ReadModelMapper::from).toList());
    }

    public static ReadResponses.InvoiceDocument from(TaxInvoiceDocument doc) {
        return new ReadResponses.InvoiceDocument(doc.number(), doc.blueInvoiceNo(), doc.evidenceId(),
                doc.amountCents(), doc.registeredAt(), doc.verifiedAt());
    }

    public static ReadResponses.FulfillmentDispatch from(SupplierDispatchView view) {
        var value = view.dispatch();
        return new ReadResponses.FulfillmentDispatch(
                value.id(),
                value.version(),
                value.merchantId(),
                value.orderId(),
                value.supplierId(),
                value.scene(),
                value.lines().stream().map(ReadModelMapper::from).toList(),
                value.receiver(),
                value.phone(),
                value.address(),
                value.shipped(),
                value.state(),
                value.createdAt(), value.refunded(), view.pendingAttributionQty(), view.pendingUnshippedQty(),
                view.shippableQty());
    }

    public static ReadResponses.DispatchLine from(DispatchLine value) {
        return new ReadResponses.DispatchLine(
                value.lineId(),
                value.listingId(),
                value.title(),
                value.supplierSkuCode(),
                value.quantity(),
                value.supplierCostCents());
    }

    public static ReadResponses.ReviewRecord from(ReviewRecord value, Codec codec) {
        return new ReadResponses.ReviewRecord(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.targetType(),
                value.targetId(),
                value.targetVersion(),
                value.decision(),
                value.reason(),
                HistoricalSnapshot.encodeReview(codec, value.targetType(), value.snapshotJson()),
                value.reviewedAt());
    }

    public static ReadResponses.AuditEntry from(AuditEntry value) {
        return new ReadResponses.AuditEntry(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.command(),
                value.targetType(),
                value.targetId(),
                value.requestKey(),
                value.occurredAt());
    }

    public static ReadResponses.InboxEntry from(InboxEntry value) {
        return new ReadResponses.InboxEntry(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.eventType(),
                value.targetId(),
                value.occurredAt());
    }

    public static ReadResponses.OutboxEvent from(OutboxEvent value) {
        return new ReadResponses.OutboxEvent(
                value.id(),
                value.version(),
                value.merchantId(),
                value.eventType(),
                value.aggregateType(),
                value.aggregateId(),
                value.aggregateVersion(),
                value.actorId(),
                value.occurredAt(),
                value.payload().containsKey("ownerId") ? Map.of("ownerId", value.payload().get("ownerId")) : Map.of(),
                value.state(),
                value.attempts(),
                value.nextAttemptAt());
    }

    public static ReadResponses.LoginResult from(LoginResult value) {
        return new ReadResponses.LoginResult(
                value.token(),
                value.userId(),
                value.platformRoles());
    }

    public static ReadResponses.Prepay from(Prepay value) {
        return new ReadResponses.Prepay(
                value.timeStamp(),
                value.nonceStr(),
                value.packageValue(),
                value.signType(),
                value.paySign());
    }

    public static ReadResponses.WaybillResult from(WaybillResult value) {
        return new ReadResponses.WaybillResult(
                value.provider(),
                value.waybillId(),
                value.carrierCode(),
                value.trackingNo(),
                value.printPayload());
    }

    public static ReadResponses.TrackingResult from(TrackingResult value) {
        return new ReadResponses.TrackingResult(
                value.provider(),
                value.carrierCode(),
                value.trackingNo(),
                value.state(),
                value.events().stream().map(ReadModelMapper::from).toList(),
                value.fetchedAt());
    }

    public static ReadResponses.TrackingEvent from(TrackingEvent value) {
        return new ReadResponses.TrackingEvent(
                value.time(),
                value.status(),
                value.description(),
                value.location());
    }

    public static ReadResponses.AfterSalesPools from(
            com.yifulu.market.domain.aftersales.model.valobj.RefundPoolAvailability value) {
        var lines = new java.util.LinkedHashMap<String, ReadResponses.AfterSalesLinePool>();
        value.lines().forEach((lineId, pool) -> lines.put(lineId, new ReadResponses.AfterSalesLinePool(
                pool.wholeRemaining(),
                pool.received(),
                pool.postReceiptAvailable(),
                pool.postReceiptOccupied(),
                pool.unshippedAvailable(),
                pool.inTransitByShipment(),
                pool.preReceiptAutoAvailable(),
                pool.requiresPoolSelection(),
                pool.requiresShipmentSelection(),
                pool.preReceiptHistoricalBlocked(),
                pool.blockedCode())));
        return new ReadResponses.AfterSalesPools(value.orderId(), lines);
    }
}
