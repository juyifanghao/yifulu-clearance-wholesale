package com.yifulu.market.domain.fulfillment.model.aggregate;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

@AggregateCode("Shipment")
public record Shipment(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        DeliveryMethod method,
        Map<String, Integer> quantities,
        Map<String, Integer> received,
        String carrier,
        String trackingNo,
        String pickupLocation,
        Instant pickupExpiresAt,
        String pickupHash,
        String state,
        FulfillmentMode fulfillmentMode,
        String supplierId,
        String dispatchId,
        String trackingSource,
        String carrierCode,
        String externalShipmentNo,
        Integer trackingCorrectionCount,
        String previousCarrier,
        String previousTrackingNo,
        Map<String, Integer> inTransitRefunded,
        Set<String> refundCasesBeforeDispatch,
        Instant shippedAt,
        String pickupCode) implements Aggregate {

    /** 快递包裹默认超时自动确认收货窗口（15 天）。 */
    public static final Duration DEFAULT_AUTO_CONFIRM_RECEIPT_AFTER = Duration.ofDays(15);

    public static final Set<String> TRACKING_SOURCES = Set.of(
            "OPS_MANUAL", "SUPPLIER_PORTAL", "SUPPLIER_API", "E_WAYBILL");

    public record Receipt(Shipment shipment, Map<String, Integer> delta) {}

    public Shipment(
            String id, long version, String ownerId, String merchantId, String orderId, DeliveryMethod method,
            Map<String, Integer> quantities, Map<String, Integer> received, String carrier, String trackingNo,
            String pickupLocation, Instant pickupExpiresAt, String pickupHash, String state,
            FulfillmentMode fulfillmentMode, String supplierId, String dispatchId, String trackingSource,
            String carrierCode, String externalShipmentNo, Integer trackingCorrectionCount,
            String previousCarrier, String previousTrackingNo, Map<String, Integer> inTransitRefunded,
            Set<String> refundCasesBeforeDispatch, Instant shippedAt) {
        this(id, version, ownerId, merchantId, orderId, method, quantities, received, carrier, trackingNo,
                pickupLocation, pickupExpiresAt, pickupHash, state, fulfillmentMode, supplierId, dispatchId,
                trackingSource, carrierCode, externalShipmentNo, trackingCorrectionCount, previousCarrier,
                previousTrackingNo, inTransitRefunded, refundCasesBeforeDispatch, shippedAt, "");
    }

    public Shipment(
            String id, long version, String ownerId, String merchantId, String orderId, DeliveryMethod method,
            Map<String, Integer> quantities, Map<String, Integer> received, String carrier, String trackingNo,
            String pickupLocation, Instant pickupExpiresAt, String pickupHash, String state,
            FulfillmentMode fulfillmentMode, String supplierId, String dispatchId, String trackingSource,
            String carrierCode, String externalShipmentNo, Integer trackingCorrectionCount,
            String previousCarrier, String previousTrackingNo, Map<String, Integer> inTransitRefunded,
            Set<String> refundCasesBeforeDispatch) {
        this(id, version, ownerId, merchantId, orderId, method, quantities, received, carrier, trackingNo,
                pickupLocation, pickupExpiresAt, pickupHash, state, fulfillmentMode, supplierId, dispatchId,
                trackingSource, carrierCode, externalShipmentNo, trackingCorrectionCount, previousCarrier,
                previousTrackingNo, inTransitRefunded, refundCasesBeforeDispatch, null, "");
    }

    public Shipment(
            String id, long version, String ownerId, String merchantId, String orderId, DeliveryMethod method,
            Map<String, Integer> quantities, Map<String, Integer> received, String carrier, String trackingNo,
            String pickupLocation, Instant pickupExpiresAt, String pickupHash, String state,
            FulfillmentMode fulfillmentMode, String supplierId, String dispatchId, String trackingSource,
            String carrierCode, String externalShipmentNo, Integer trackingCorrectionCount,
            String previousCarrier, String previousTrackingNo, Map<String, Integer> inTransitRefunded) {
        this(id, version, ownerId, merchantId, orderId, method, quantities, received, carrier, trackingNo,
                pickupLocation, pickupExpiresAt, pickupHash, state, fulfillmentMode, supplierId, dispatchId,
                trackingSource, carrierCode, externalShipmentNo, trackingCorrectionCount, previousCarrier,
                previousTrackingNo, inTransitRefunded, Set.of(), null, "");
    }

    public Shipment(
            String id, long version, String ownerId, String merchantId, String orderId, DeliveryMethod method,
            Map<String, Integer> quantities, Map<String, Integer> received, String carrier, String trackingNo,
            String pickupLocation, Instant pickupExpiresAt, String pickupHash, String state,
            FulfillmentMode fulfillmentMode, String supplierId, String dispatchId, String trackingSource,
            String carrierCode, String externalShipmentNo, Integer trackingCorrectionCount,
            String previousCarrier, String previousTrackingNo) {
        this(id, version, ownerId, merchantId, orderId, method, quantities, received, carrier, trackingNo,
                pickupLocation, pickupExpiresAt, pickupHash, state, fulfillmentMode, supplierId, dispatchId,
                trackingSource, carrierCode, externalShipmentNo, trackingCorrectionCount, previousCarrier,
                previousTrackingNo, Map.of(), Set.of(), null, "");
    }

    public Shipment(
            String id, long version, String ownerId, String merchantId, String orderId, DeliveryMethod method,
            Map<String, Integer> quantities, Map<String, Integer> received, String carrier, String trackingNo,
            String pickupLocation, Instant pickupExpiresAt, String pickupHash, String state) {
        this(id, version, ownerId, merchantId, orderId, method, quantities, received, carrier, trackingNo,
                pickupLocation, pickupExpiresAt, pickupHash, state,
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL", "", "", 0, "", "");
    }

    public Shipment(
            String id, long version, String ownerId, String merchantId, String orderId, String rawMethod,
            Map<String, Integer> quantities, Map<String, Integer> received, String carrier, String trackingNo,
            String pickupLocation, Instant pickupExpiresAt, String pickupHash, String state) {
        this(id, version, ownerId, merchantId, orderId, DeliveryMethod.parse(rawMethod), quantities, received, carrier,
                trackingNo, pickupLocation, pickupExpiresAt, pickupHash, state);
    }

    public Shipment {
        require(method != null, CommonErrorCode.INVALID_DELIVERY);
        refundCasesBeforeDispatch = refundCasesBeforeDispatch == null
                ? Set.of()
                : Set.copyOf(refundCasesBeforeDispatch);
        require(quantities != null && !quantities.isEmpty(), SharedDomainErrorCode.EMPTY_SHIPMENT);
        for (var entry : quantities.entrySet()) {
            require(entry.getKey() != null, FulfillmentErrorCode.INVALID_SHIPMENT_LINE);
            Checks.qty(entry.getValue());
        }
        quantities = Map.copyOf(quantities);
        if (received == null) {
            received = Map.of();
        } else {
            for (var entry : received.entrySet()) {
                require(entry.getKey() != null, FulfillmentErrorCode.INVALID_SHIPMENT_LINE);
                require(entry.getValue() != null && entry.getValue() >= 0,
                        FulfillmentErrorCode.INVALID_RECEIPT_QUANTITY);
            }
            received = Map.copyOf(received);
        }
        if (inTransitRefunded == null) {
            inTransitRefunded = Map.of();
        } else {
            for (var entry : inTransitRefunded.entrySet()) {
                require(entry.getKey() != null && entry.getValue() != null,
                        FulfillmentErrorCode.INVALID_SHIPMENT_REFUND_QUANTITY);
            }
            inTransitRefunded = Map.copyOf(inTransitRefunded);
        }
        for (var refund : inTransitRefunded.entrySet()) {
            require(refund.getValue() > 0 && refund.getValue() <= quantities.getOrDefault(refund.getKey(), 0)
                    - received.getOrDefault(refund.getKey(), 0), FulfillmentErrorCode.INVALID_SHIPMENT_REFUND_QUANTITY);
        }
        pickupHash = pickupHash == null ? "" : pickupHash.strip();
        pickupCode = pickupCode == null ? "" : pickupCode.strip();
        fulfillmentMode = fulfillmentMode == null ? FulfillmentMode.COMPANY_WAREHOUSE : fulfillmentMode;
        supplierId = supplierId == null ? "" : supplierId.strip();
        dispatchId = dispatchId == null ? "" : dispatchId.strip();
        trackingSource = trackingSource == null || trackingSource.isBlank() ? "OPS_MANUAL" : trackingSource.strip();
        require(TRACKING_SOURCES.contains(trackingSource), FulfillmentErrorCode.INVALID_TRACKING_SOURCE);
        carrierCode = carrierCode == null ? "" : carrierCode.strip();
        if (!carrierCode.isEmpty()) {
            Checks.text(carrierCode, "CARRIER_CODE", 40);
        }
        externalShipmentNo = externalShipmentNo == null ? "" : externalShipmentNo.strip();
        if (!externalShipmentNo.isEmpty()) {
            Checks.text(externalShipmentNo, "EXTERNAL_SHIPMENT_NO", 100);
        }
        trackingCorrectionCount = trackingCorrectionCount == null ? 0 : trackingCorrectionCount;
        require(trackingCorrectionCount >= 0 && trackingCorrectionCount <= 1,
                FulfillmentErrorCode.INVALID_CORRECTION_COUNT);
        previousCarrier = previousCarrier == null ? "" : previousCarrier.strip();
        previousTrackingNo = previousTrackingNo == null ? "" : previousTrackingNo.strip();
        state = ShipmentState.parse(state).name();
    }

    public ShipmentState stateEnum() {
        return ShipmentState.parse(state);
    }

    public boolean isShipped() {
        return stateEnum().isShipped();
    }

    public boolean isReady() {
        return stateEnum().isReady();
    }

    public boolean isPartiallyReceived() {
        return stateEnum().isPartiallyReceived();
    }

    public boolean isReceived() {
        return stateEnum().isReceived();
    }

    public boolean isRefunded() {
        return stateEnum().isRefunded();
    }

    public boolean isCancelled() {
        return stateEnum().isCancelled();
    }

    public boolean isTerminal() {
        return stateEnum().isTerminal();
    }

    public boolean isReadyForPickup() {
        return method == DeliveryMethod.PICKUP && isReady();
    }

    /** 接口使用累计值而非增量。重复同值是无变化，减少累计值拒绝。 */
    public Receipt receive(Map<String, Integer> cumulative) {
        require(method == DeliveryMethod.SHIP, FulfillmentErrorCode.PICKUP_REQUIRES_HANDOVER);
        require(cumulative != null && !cumulative.isEmpty(), FulfillmentErrorCode.EMPTY_RECEIPT);
        var next = new TreeMap<>(received);
        var delta = new TreeMap<String, Integer>();
        cumulative.forEach((line, qty) -> {
            require(line != null && quantities.containsKey(line), FulfillmentErrorCode.INVALID_SHIPMENT_LINE);
            int old = received.getOrDefault(line, 0);
            require(qty != null && qty >= old && qty <= quantities.get(line),
                    FulfillmentErrorCode.INVALID_RECEIPT_QUANTITY);
            require(qty <= quantities.get(line) - inTransitRefunded.getOrDefault(line, 0),
                    SharedDomainErrorCode.OVER_RECEIPT);
            next.put(line, qty);
            delta.put(line, qty - old);
        });
        if (delta.values().stream().allMatch(x -> x == 0)) {
            return new Receipt(this, delta);
        }
        boolean done = quantities.entrySet().stream()
                .allMatch(e -> next.getOrDefault(e.getKey(), 0) + inTransitRefunded.getOrDefault(e.getKey(), 0) == e
                        .getValue());
        return new Receipt(new Shipment(id, version + 1, ownerId, merchantId, orderId, method, quantities, next,
                carrier, trackingNo, pickupLocation, pickupExpiresAt, pickupHash,
                (done ? ShipmentState.RECEIVED : ShipmentState.PARTIALLY_RECEIVED).name(),
                fulfillmentMode, supplierId, dispatchId, trackingSource, carrierCode, externalShipmentNo,
                trackingCorrectionCount, previousCarrier, previousTrackingNo, inTransitRefunded,
                refundCasesBeforeDispatch, shippedAt, pickupCode), delta);
    }

    public Shipment refundInTransit(Map<String, Integer> delta) {
        require(method == DeliveryMethod.SHIP, SharedDomainErrorCode.INVALID_REFUND_SHIPMENT);
        require(delta != null && !delta.isEmpty(), FulfillmentErrorCode.INVALID_SHIPMENT_REFUND_QUANTITY);
        var refunds = new TreeMap<>(inTransitRefunded);
        delta.forEach((line, qty) -> {
            require(line != null && quantities.containsKey(line), FulfillmentErrorCode.INVALID_SHIPMENT_LINE);
            refunds.merge(line, Checks.qty(qty), Math::addExact);
        });
        boolean settled = quantities.entrySet().stream().allMatch(line -> received.getOrDefault(line.getKey(), 0)
                + refunds.getOrDefault(line.getKey(), 0) == line.getValue());
        ShipmentState nextState = settled
                ? (received.values().stream().anyMatch(qty -> qty > 0)
                        ? ShipmentState.RECEIVED
                        : ShipmentState.REFUNDED)
                : stateEnum();
        return new Shipment(id, version + 1, ownerId, merchantId, orderId, method, quantities, received, carrier,
                trackingNo, pickupLocation, pickupExpiresAt, pickupHash, nextState.name(), fulfillmentMode, supplierId,
                dispatchId, trackingSource, carrierCode, externalShipmentNo, trackingCorrectionCount, previousCarrier,
                previousTrackingNo, refunds, refundCasesBeforeDispatch, shippedAt, pickupCode);
    }

    /** READY parcels can already have a receipt for the undisputed part of the batch. */
    public Map<String, Integer> outstandingPickupQuantities() {
        var outstanding = new TreeMap<String, Integer>();
        quantities.forEach((line, qty) -> {
            int remaining = qty - received.getOrDefault(line, 0);
            if (remaining > 0) {
                outstanding.put(line, remaining);
            }
        });
        return outstanding;
    }

    public Shipment handover(Map<String, Integer> delta, Instant now) {
        return handover(delta, now, pickupCode, pickupHash);
    }

    public Shipment handover(Map<String, Integer> delta, Instant now, String rotatedCode, String rotatedHash) {
        require(isReadyForPickup(), FulfillmentErrorCode.PICKUP_ALREADY_USED_OR_UNAVAILABLE);
        require(now != null && now.isBefore(pickupExpiresAt), FulfillmentErrorCode.PICKUP_CODE_EXPIRED);
        require(delta != null && !delta.isEmpty(), SharedDomainErrorCode.OVER_RECEIPT);
        var next = new TreeMap<>(received);
        delta.forEach((line, count) -> {
            require(line != null, FulfillmentErrorCode.INVALID_SHIPMENT_LINE);
            int prior = received.getOrDefault(line, 0);
            require(count != null && count > 0 && count <= quantities.getOrDefault(line, 0) - prior,
                    SharedDomainErrorCode.OVER_RECEIPT);
            next.put(line, prior + count);
        });
        boolean completed = next.equals(quantities);
        String nextCode = completed ? "" : (rotatedCode == null ? "" : rotatedCode.strip());
        String nextHash = completed ? "" : (rotatedHash == null ? "" : rotatedHash.strip());
        return new Shipment(id, version + 1, ownerId, merchantId, orderId, method, quantities, next, carrier,
                trackingNo, pickupLocation, pickupExpiresAt, nextHash,
                (completed ? ShipmentState.RECEIVED : ShipmentState.READY).name(),
                fulfillmentMode, supplierId, dispatchId, trackingSource, carrierCode, externalShipmentNo,
                trackingCorrectionCount, previousCarrier, previousTrackingNo, inTransitRefunded,
                refundCasesBeforeDispatch, shippedAt, nextCode);
    }

    public Shipment extendPickup(Instant expiresAt, Instant now) {
        require(isReadyForPickup(), FulfillmentErrorCode.PICKUP_ALREADY_USED_OR_UNAVAILABLE);
        require(expiresAt != null && expiresAt.isAfter(now) && expiresAt.isAfter(pickupExpiresAt),
                FulfillmentErrorCode.INVALID_PICKUP_EXPIRY);
        return new Shipment(id, version + 1, ownerId, merchantId, orderId, method, quantities, received,
                carrier, trackingNo, pickupLocation, expiresAt, pickupHash, state, fulfillmentMode, supplierId,
                dispatchId, trackingSource, carrierCode, externalShipmentNo, trackingCorrectionCount, previousCarrier,
                previousTrackingNo, inTransitRefunded, refundCasesBeforeDispatch, shippedAt, pickupCode);
    }

    /** 退款只扣未交接数量。已有核销的包裹在剩余件数退完时保留实际交接记录，进入终态时清空提货码与哈希。 */
    public Shipment reduceOrCancelReadyPickup(Map<String, Integer> cancelledQty) {
        require(isReadyForPickup(), FulfillmentErrorCode.PICKUP_ALREADY_USED_OR_UNAVAILABLE);
        var nextQty = new TreeMap<>(quantities);
        boolean changed = false;
        if (cancelledQty != null) {
            for (var cancelledQuantityEntry : cancelledQty.entrySet()) {
                int cut = cancelledQuantityEntry.getValue() == null ? 0 : cancelledQuantityEntry.getValue();
                if (cut <= 0) {
                    continue;
                }
                String line = cancelledQuantityEntry.getKey();
                require(line != null, FulfillmentErrorCode.INVALID_SHIPMENT_LINE);
                int oldQty = nextQty.getOrDefault(line, 0);
                require(cut <= oldQty - received.getOrDefault(line, 0),
                        FulfillmentErrorCode.SHIPMENT_CANCEL_EXCEEDS_QUANTITY);
                if (cut == oldQty) {
                    nextQty.remove(line);
                } else {
                    nextQty.put(line, oldQty - cut);
                }
                changed = true;
            }
        }
        if (!changed) {
            return this;
        }
        if (nextQty.isEmpty()) {
            return new Shipment(id, version + 1, ownerId, merchantId, orderId, method, quantities, received,
                    carrier, trackingNo, pickupLocation, pickupExpiresAt, "", ShipmentState.CANCELLED.name(),
                    fulfillmentMode, supplierId, dispatchId, trackingSource, carrierCode, externalShipmentNo,
                    trackingCorrectionCount, previousCarrier, previousTrackingNo, inTransitRefunded,
                    refundCasesBeforeDispatch, shippedAt, "");
        }
        boolean completed = nextQty.equals(received);
        return new Shipment(id, version + 1, ownerId, merchantId, orderId, method, nextQty, received,
                carrier, trackingNo, pickupLocation, pickupExpiresAt, completed ? "" : pickupHash,
                (completed ? ShipmentState.RECEIVED : ShipmentState.READY).name(),
                fulfillmentMode, supplierId, dispatchId, trackingSource, carrierCode, externalShipmentNo,
                trackingCorrectionCount, previousCarrier, previousTrackingNo, inTransitRefunded,
                refundCasesBeforeDispatch, shippedAt, completed ? "" : pickupCode);
    }

    /** 买家签收前最多允许更正一次物流单号并保留原单号快照。 */
    public Shipment correctTracking(String newCarrier, String newCarrierCode, String newTrackingNo) {
        require(method == DeliveryMethod.SHIP, FulfillmentErrorCode.PICKUP_NO_TRACKING);
        require(stateEnum().isTrackingEditable(), FulfillmentErrorCode.SHIPMENT_TRACKING_LOCKED);
        require(trackingCorrectionCount < 1, FulfillmentErrorCode.TRACKING_CORRECTION_LIMIT_REACHED);
        String resolvedCarrier = Checks.text(newCarrier, "CARRIER", 80);
        String resolvedTracking = Checks.text(newTrackingNo, "TRACKING", 100);
        String resolvedCode;
        if (newCarrierCode != null && !newCarrierCode.isBlank()) {
            resolvedCode = newCarrierCode.strip();
        } else if (!resolvedCarrier.equals(carrier)) {
            resolvedCode = inferCarrierCode(resolvedCarrier);
        } else {
            resolvedCode = carrierCode.isEmpty() ? inferCarrierCode(resolvedCarrier) : carrierCode;
        }
        require(!resolvedCarrier.equals(carrier) || !resolvedTracking.equals(trackingNo)
                || !resolvedCode.equals(carrierCode), FulfillmentErrorCode.TRACKING_UNCHANGED);
        return new Shipment(id, version + 1, ownerId, merchantId, orderId, method, quantities, received,
                resolvedCarrier, resolvedTracking, pickupLocation, pickupExpiresAt, pickupHash, state,
                fulfillmentMode, supplierId, dispatchId, trackingSource, resolvedCode, externalShipmentNo,
                trackingCorrectionCount + 1, carrier, trackingNo, inTransitRefunded, refundCasesBeforeDispatch,
                shippedAt, pickupCode);
    }

    public static String inferCarrierCode(String carrierName) {
        if (carrierName == null || carrierName.isBlank()) {
            return "";
        }
        String trimmedCarrierName = carrierName.strip();
        String upper = trimmedCarrierName.toUpperCase(Locale.ROOT);
        if (Set.of("SF", "ZTO", "YTO", "STO", "YD", "JTSD", "JD", "DBL", "EMS", "KYE", "ANE").contains(upper)) {
            return upper;
        }
        if (trimmedCarrierName.contains("顺丰")) {
            return "SF";
        }
        if (trimmedCarrierName.contains("中通")) {
            return "ZTO";
        }
        if (trimmedCarrierName.contains("圆通")) {
            return "YTO";
        }
        if (trimmedCarrierName.contains("申通")) {
            return "STO";
        }
        if (trimmedCarrierName.contains("韵达")) {
            return "YD";
        }
        if (trimmedCarrierName.contains("极兔")) {
            return "JTSD";
        }
        if (trimmedCarrierName.contains("京东")) {
            return "JD";
        }
        if (trimmedCarrierName.contains("德邦")) {
            return "DBL";
        }
        if (trimmedCarrierName.contains("邮政") || upper.contains("EMS")) {
            return "EMS";
        }
        if (trimmedCarrierName.contains("跨越")) {
            return "KYE";
        }
        if (trimmedCarrierName.contains("安能")) {
            return "ANE";
        }
        return "";
    }

    /** 判断快递包裹是否达到超时自动确认收货条件。 */
    public boolean autoConfirmReceiptDue(Instant now, Instant fallbackShippedAt, Duration autoConfirmAfter) {
        Checks.notNull(now, "NOW");
        Checks.notNull(autoConfirmAfter, "AUTO_CONFIRM_AFTER");
        if (method != DeliveryMethod.SHIP) {
            return false;
        }
        ShipmentState current = stateEnum();
        if (current != ShipmentState.SHIPPED && current != ShipmentState.PARTIALLY_RECEIVED) {
            return false;
        }
        Instant effectiveShippedAt = shippedAt != null ? shippedAt : fallbackShippedAt;
        return effectiveShippedAt != null && !now.isBefore(effectiveShippedAt.plus(autoConfirmAfter));
    }

    /** 计算当前快递包裹剩余可签收累计数量（扣除在途已退件数），用于超时自动确认收货。 */
    public Map<String, Integer> fullReceivableCumulative() {
        var cumulative = new TreeMap<String, Integer>();
        quantities.forEach((line, qty) -> {
            int maxReceivable = qty - inTransitRefunded.getOrDefault(line, 0);
            cumulative.put(line, Math.max(received.getOrDefault(line, 0), maxReceivable));
        });
        return cumulative;
    }

    /** 判断门店自提单是否已过提货截止时间（pickupExpiresAt）。 */
    public boolean pickupExpired(Instant now) {
        Checks.notNull(now, "NOW");
        return isReadyForPickup() && pickupExpiresAt != null && !now.isBefore(pickupExpiresAt);
    }

    /** 自提单超过 pickupExpiresAt 后自动过期关闭：零核销转 CANCELLED 并清空提货码，部分核销按实收收敛为 RECEIVED。 */
    public Shipment expirePickup(Instant now) {
        require(isReadyForPickup(), FulfillmentErrorCode.PICKUP_ALREADY_USED_OR_UNAVAILABLE);
        require(pickupExpiresAt != null && !now.isBefore(pickupExpiresAt),
                FulfillmentErrorCode.INVALID_PICKUP_EXPIRY);
        var outstanding = outstandingPickupQuantities();
        if (outstanding.isEmpty()) {
            return new Shipment(id, version + 1, ownerId, merchantId, orderId, method, quantities, received,
                    carrier, trackingNo, pickupLocation, pickupExpiresAt, "", ShipmentState.RECEIVED.name(),
                    fulfillmentMode, supplierId, dispatchId, trackingSource, carrierCode, externalShipmentNo,
                    trackingCorrectionCount, previousCarrier, previousTrackingNo, inTransitRefunded,
                    refundCasesBeforeDispatch, shippedAt, "");
        }
        Shipment reduced = reduceOrCancelReadyPickup(outstanding);
        if ((reduced.pickupHash() != null && !reduced.pickupHash().isEmpty())
                || (reduced.pickupCode() != null && !reduced.pickupCode().isEmpty())) {
            return new Shipment(reduced.id(), reduced.version(), reduced.ownerId(), reduced.merchantId(),
                    reduced.orderId(), reduced.method(), reduced.quantities(), reduced.received(),
                    reduced.carrier(), reduced.trackingNo(), reduced.pickupLocation(), reduced.pickupExpiresAt(),
                    "", reduced.state(), reduced.fulfillmentMode(), reduced.supplierId(), reduced.dispatchId(),
                    reduced.trackingSource(), reduced.carrierCode(), reduced.externalShipmentNo(),
                    reduced.trackingCorrectionCount(), reduced.previousCarrier(), reduced.previousTrackingNo(),
                    reduced.inTransitRefunded(), reduced.refundCasesBeforeDispatch(), reduced.shippedAt(), "");
        }
        return reduced;
    }
}
