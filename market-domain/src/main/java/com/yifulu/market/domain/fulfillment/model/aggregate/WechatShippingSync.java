package com.yifulu.market.domain.fulfillment.model.aggregate;

import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/**
 * 微信小程序发货信息同步状态聚合（按 shipmentId 一对一幂等记录）。
 * Outbox 消费仅落库 PENDING/SKIPPED，外部微信 API 调用一律在事务外异步 sweep 执行。
 */
@AggregateCode("WechatShippingSync")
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
        Instant updatedAt,
        String payerOpenId, boolean reportedSplitDelivery) implements Aggregate {
    public static final Set<String> STATES = Set.of(
            "PENDING", "SYNCED", "SKIPPED_NON_WECHAT", "SKIPPED_NOT_CONFIGURED", "FAILED", "DEAD");

    public WechatShippingSync {
        Checks.text(id, "ID", 100);
        Checks.text(buyerUserId, "BUYER", 80);
        Checks.text(merchantId, "MERCHANT", 80);
        Checks.text(orderId, "ORDER", 80);
        Checks.text(shipmentId, "SHIPMENT", 80);
        paymentId = paymentId == null ? "" : paymentId.strip();
        transactionId = transactionId == null ? "" : transactionId.strip();
        require(logisticsType == 1 || logisticsType == 4, "INVALID_WECHAT_LOGISTICS_TYPE");
        expressCompany = expressCompany == null ? "" : expressCompany.strip();
        trackingNo = trackingNo == null ? "" : trackingNo.strip();
        require(STATES.contains(state), "INVALID_WECHAT_SHIPPING_STATE");
        require(attempts >= 0, "INVALID_ATTEMPTS");
        lastError = lastError == null ? "" : lastError.strip();
        providerTraceId = providerTraceId == null ? "" : providerTraceId.strip();
        Checks.notNull(nextAttemptAt, "NEXT_ATTEMPT_AT");
        Checks.notNull(updatedAt, "UPDATED_AT");
        payerOpenId = payerOpenId == null ? "" : payerOpenId.strip();
    }

    public WechatShippingSync(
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
            Instant updatedAt) {
        this(id, version, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId,
                logisticsType, expressCompany, trackingNo, state, attempts, lastError, providerTraceId,
                nextAttemptAt, syncedAt, updatedAt, "");
    }

    public WechatShippingSync(String id, long version, String buyerUserId, String merchantId, String orderId,
            String shipmentId, String paymentId, String transactionId, int logisticsType, String expressCompany,
            String trackingNo, String state, int attempts, String lastError, String providerTraceId,
            Instant nextAttemptAt, Instant syncedAt, Instant updatedAt, String payerOpenId) {
        this(id, version, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId, logisticsType,
                expressCompany, trackingNo, state, attempts, lastError, providerTraceId, nextAttemptAt, syncedAt,
                updatedAt, payerOpenId, false);
    }

    public static String idForShipment(String shipmentId) {
        return "wxship_" + shipmentId;
    }

    /** Reserve this report across workers until the reply, a correction, or recovery after a worker crash. */
    public WechatShippingSync beginUpload(boolean splitDelivery, Instant now) {
        require(Set.of("PENDING", "FAILED").contains(state) && !nextAttemptAt.isAfter(now),
                "WECHAT_SHIPPING_NOT_RETRYABLE");
        return new WechatShippingSync(id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId,
                transactionId, logisticsType, expressCompany, trackingNo, state, attempts, lastError, providerTraceId,
                now.plusSeconds(120), syncedAt, now, payerOpenId, reportedSplitDelivery || splitDelivery);
    }

    public WechatShippingSync markSynced(String traceId, Instant now) {
        return markSynced(traceId, now, reportedSplitDelivery);
    }
    public WechatShippingSync markSynced(String traceId, Instant now, boolean splitDelivery) {
        require(Set.of("PENDING", "FAILED").contains(state), "WECHAT_SHIPPING_NOT_RETRYABLE");
        return new WechatShippingSync(
                id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId,
                logisticsType, expressCompany, trackingNo, "SYNCED", attempts + 1, "",
                traceId == null ? "" : traceId.strip(), now, now, now, payerOpenId,
                reportedSplitDelivery || splitDelivery);
    }

    public WechatShippingSync markFailed(String error, Instant now) {
        require(Set.of("PENDING", "FAILED").contains(state), "WECHAT_SHIPPING_NOT_RETRYABLE");
        int nextAttempts = attempts + 1;
        String nextState = nextAttempts >= 8 ? "DEAD" : "FAILED";
        long delaySeconds = Math.min(3600L, 1L << Math.min(nextAttempts + 2, 12));
        String msg = error == null || error.isBlank() ? "WECHAT_SHIPPING_UPLOAD_FAILED" : error.strip();
        if (msg.length() > 400)
            msg = msg.substring(0, 400);
        return new WechatShippingSync(
                id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId,
                logisticsType, expressCompany, trackingNo, nextState, nextAttempts, msg,
                providerTraceId, now.plusSeconds(delaySeconds), syncedAt, now, payerOpenId, reportedSplitDelivery);
    }

    public WechatShippingSync resetForRetry(Instant now) {
        require(Set.of("FAILED", "DEAD", "SKIPPED_NOT_CONFIGURED").contains(state), "WECHAT_SHIPPING_NOT_RETRYABLE");
        return new WechatShippingSync(
                id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId,
                logisticsType, expressCompany, trackingNo, "PENDING", 0, "",
                providerTraceId, now, syncedAt, now, payerOpenId, reportedSplitDelivery);
    }

    public WechatShippingSync updateCorrectedTracking(String nextExpressCompany, String nextTrackingNo, Instant now) {
        return requeueTracking(nextExpressCompany, nextTrackingNo, now, reportedSplitDelivery);
    }

    public WechatShippingSync requeueFinalDelivery(Instant now) {
        // A successful express report made before the refund completed delivery was partial.
        return requeueTracking(expressCompany, trackingNo, now,
                reportedSplitDelivery || logisticsType == 1 && syncedAt != null);
    }

    private WechatShippingSync requeueTracking(String nextExpressCompany, String nextTrackingNo, Instant now,
            boolean splitDelivery) {
        String resolvedCompany = nextExpressCompany == null ? "" : nextExpressCompany.strip();
        String resolvedTracking = nextTrackingNo == null ? "" : nextTrackingNo.strip();
        String nextState = state.equals("SKIPPED_NON_WECHAT") ? "SKIPPED_NON_WECHAT" : "PENDING";
        return new WechatShippingSync(
                id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId,
                logisticsType, resolvedCompany, resolvedTracking, nextState, 0, "",
                providerTraceId, now, syncedAt, now, payerOpenId, splitDelivery);
    }

    public static String resolveExpressCompany(String carrierCode, String carrierName) {
        if (carrierCode != null && !carrierCode.isBlank())
            return carrierCode.strip();
        String inferred = Shipment.inferCarrierCode(carrierName);
        if (!inferred.isEmpty())
            return inferred;
        return carrierName == null ? "" : carrierName.strip();
    }
}
