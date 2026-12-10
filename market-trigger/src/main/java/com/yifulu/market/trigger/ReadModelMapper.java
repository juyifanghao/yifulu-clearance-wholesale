package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.aftersales.AfterSalesLinePoolResponseDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesPoolsResponseDTO;
import com.yifulu.market.api.dto.fulfillment.DispatchLineResponseDTO;
import com.yifulu.market.api.dto.fulfillment.FulfillmentDispatchResponseDTO;
import com.yifulu.market.api.dto.fulfillment.TrackingEventResponseDTO;
import com.yifulu.market.api.dto.fulfillment.TrackingResultResponseDTO;
import com.yifulu.market.api.dto.fulfillment.WaybillResultResponseDTO;
import com.yifulu.market.api.dto.identity.LoginResultResponseDTO;
import com.yifulu.market.api.dto.operations.AuditEntryResponseDTO;
import com.yifulu.market.api.dto.operations.InboxEntryResponseDTO;
import com.yifulu.market.api.dto.operations.OutboxEventResponseDTO;
import com.yifulu.market.api.dto.operations.ReviewRecordResponseDTO;
import com.yifulu.market.api.dto.payment.InvoiceDocumentResponseDTO;
import com.yifulu.market.api.dto.payment.InvoiceResponseDTO;
import com.yifulu.market.api.dto.payment.PrepayResponseDTO;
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

    public static InvoiceResponseDTO from(com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest value) {
        return new InvoiceResponseDTO(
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

    public static InvoiceDocumentResponseDTO from(TaxInvoiceDocument doc) {
        return new InvoiceDocumentResponseDTO(doc.number(), doc.blueInvoiceNo(), doc.evidenceId(),
                doc.amountCents(), doc.registeredAt(), doc.verifiedAt());
    }

    public static FulfillmentDispatchResponseDTO from(SupplierDispatchView view) {
        var value = view.dispatch();
        return new FulfillmentDispatchResponseDTO(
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

    public static DispatchLineResponseDTO from(DispatchLine value) {
        return new DispatchLineResponseDTO(
                value.lineId(),
                value.listingId(),
                value.title(),
                value.supplierSkuCode(),
                value.quantity(),
                value.supplierCostCents());
    }

    public static ReviewRecordResponseDTO from(ReviewRecord value, Codec codec) {
        return new ReviewRecordResponseDTO(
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

    public static AuditEntryResponseDTO from(AuditEntry value) {
        return new AuditEntryResponseDTO(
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

    public static InboxEntryResponseDTO from(InboxEntry value) {
        return new InboxEntryResponseDTO(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.eventType(),
                value.targetId(),
                value.occurredAt());
    }

    public static OutboxEventResponseDTO from(OutboxEvent value) {
        return new OutboxEventResponseDTO(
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

    public static LoginResultResponseDTO from(LoginResult value) {
        return new LoginResultResponseDTO(
                value.token(),
                value.userId(),
                value.platformRoles());
    }

    public static PrepayResponseDTO from(Prepay value) {
        return new PrepayResponseDTO(
                value.timeStamp(),
                value.nonceStr(),
                value.packageValue(),
                value.signType(),
                value.paySign());
    }

    public static WaybillResultResponseDTO from(WaybillResult value) {
        return new WaybillResultResponseDTO(
                value.provider(),
                value.waybillId(),
                value.carrierCode(),
                value.trackingNo(),
                value.printPayload());
    }

    public static TrackingResultResponseDTO from(TrackingResult value) {
        return new TrackingResultResponseDTO(
                value.provider(),
                value.carrierCode(),
                value.trackingNo(),
                value.state(),
                value.events().stream().map(ReadModelMapper::from).toList(),
                value.fetchedAt());
    }

    public static TrackingEventResponseDTO from(TrackingEvent value) {
        return new TrackingEventResponseDTO(
                value.time(),
                value.status(),
                value.description(),
                value.location());
    }

    public static AfterSalesPoolsResponseDTO from(
            com.yifulu.market.domain.aftersales.model.valobj.RefundPoolAvailability value) {
        var lines = new java.util.LinkedHashMap<String, AfterSalesLinePoolResponseDTO>();
        value.lines().forEach((lineId, pool) -> lines.put(lineId, new AfterSalesLinePoolResponseDTO(
                pool.wholeRemaining(),
                pool.received(),
                pool.postReceiptAvailable(),
                pool.postReceiptOccupied(),
                pool.unshippedAvailable(),
                pool.inTransitByShipment(),
                pool.preReceiptAutoAvailable(),
                pool.requiresPoolSelection(),
                pool.requiresShipmentSelection(),
                pool.blockedCode())));
        return new AfterSalesPoolsResponseDTO(value.orderId(), lines);
    }
}
