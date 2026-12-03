package com.yifulu.market.domain.fulfillment.model.aggregate;

import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.fulfillment.model.valobj.WechatShippingSyncState;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Checks;
import java.time.Instant;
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
        String payerOpenId, boolean reportedSplitDelivery, Boolean lastUploadAllDelivered,
        Boolean finalReportOnly) implements Aggregate {
    public WechatShippingSync {
        Checks.text(id, "ID", 100);
        Checks.text(buyerUserId, "BUYER", 80);
        Checks.text(merchantId, "MERCHANT", 80);
        Checks.text(orderId, "ORDER", 80);
        Checks.text(shipmentId, "SHIPMENT", 80);
        paymentId = paymentId == null ? "" : paymentId.strip();
        transactionId = transactionId == null ? "" : transactionId.strip();
        require(logisticsType == 1 || logisticsType == 4, FulfillmentErrorCode.INVALID_WECHAT_LOGISTICS_TYPE);
        expressCompany = expressCompany == null ? "" : expressCompany.strip();
        trackingNo = trackingNo == null ? "" : trackingNo.strip();
        WechatShippingSyncState parsedState = WechatShippingSyncState.parse(state);
        state = parsedState.name();
        require(attempts >= 0, FulfillmentErrorCode.INVALID_ATTEMPTS);
        lastError = lastError == null ? "" : lastError.strip();
        providerTraceId = providerTraceId == null ? "" : providerTraceId.strip();
        Checks.notNull(nextAttemptAt, "NEXT_ATTEMPT_AT");
        Checks.notNull(updatedAt, "UPDATED_AT");
        payerOpenId = payerOpenId == null ? "" : payerOpenId.strip();
        // A pre-guard requeue erased its cause. An unsent requeue of an earlier partial
        // may be the replacement final; let a verified retry or wire correction override it.
        if (finalReportOnly == null)
            finalReportOnly = version > 0 && parsedState.isPending() && attempts == 0 && lastError.isEmpty()
                    && nextAttemptAt.equals(updatedAt) && Boolean.FALSE.equals(lastUploadAllDelivered);
    }

    public WechatShippingSyncState stateEnum() {
        return WechatShippingSyncState.parse(state);
    }

    public boolean isPending() {
        return stateEnum().isPending();
    }

    public boolean isSynced() {
        return stateEnum().isSynced();
    }

    public boolean isFailed() {
        return stateEnum().isFailed();
    }

    public boolean isDead() {
        return stateEnum().isDead();
    }

    public boolean isDeliverable() {
        return stateEnum().isDeliverable();
    }

    public boolean isTerminal() {
        return stateEnum().isTerminal();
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

    public WechatShippingSync(String id, long version, String buyerUserId, String merchantId, String orderId,
            String shipmentId, String paymentId, String transactionId, int logisticsType, String expressCompany,
            String trackingNo, String state, int attempts, String lastError, String providerTraceId,
            Instant nextAttemptAt, Instant syncedAt, Instant updatedAt, String payerOpenId,
            boolean reportedSplitDelivery) {
        this(id, version, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId, logisticsType,
                expressCompany, trackingNo, state, attempts, lastError, providerTraceId, nextAttemptAt, syncedAt,
                updatedAt, payerOpenId, reportedSplitDelivery, null);
    }

    public WechatShippingSync(String id, long version, String buyerUserId, String merchantId, String orderId,
            String shipmentId, String paymentId, String transactionId, int logisticsType, String expressCompany,
            String trackingNo, String state, int attempts, String lastError, String providerTraceId,
            Instant nextAttemptAt, Instant syncedAt, Instant updatedAt, String payerOpenId,
            boolean reportedSplitDelivery, Boolean lastUploadAllDelivered) {
        this(id, version, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId, logisticsType,
                expressCompany, trackingNo, state, attempts, lastError, providerTraceId, nextAttemptAt, syncedAt,
                updatedAt, payerOpenId, reportedSplitDelivery, lastUploadAllDelivered, null);
    }

    public static String idForShipment(String shipmentId) {
        return "wxship_" + shipmentId;
    }

    private static final String UPLOAD_ATTEMPT = "WECHAT_SHIPPING_IN_PROGRESS:";
    private static final String REPAIR = ":REPAIR";
    private static final String VERIFY_RESULT = "WECHAT_SHIPPING_VERIFY_RESULT";

    public boolean uploadInProgress() {
        if (!isDeliverable())
            return false;
        // #102 used a two-minute reservation without a marker. Its failure backoff never uses 120 seconds.
        return lastError.startsWith(UPLOAD_ATTEMPT) || updatedAt.plusSeconds(120).equals(nextAttemptAt);
    }

    public WechatShippingSync reserveUpload(Instant now) {
        return beginUpload(reportedSplitDelivery, now);
    }

    public WechatShippingSync beginUpload(boolean splitDelivery, Instant now) {
        return beginUpload(splitDelivery, null, now);
    }

    public WechatShippingSync beginUpload(boolean splitDelivery, Boolean allDelivered, Instant now) {
        require(!uploadInProgress() && isDeliverable() && !nextAttemptAt.isAfter(now),
                FulfillmentErrorCode.WECHAT_SHIPPING_NOT_RETRYABLE);
        return new WechatShippingSync(id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId,
                transactionId, logisticsType, expressCompany, trackingNo, WechatShippingSyncState.PENDING.name(),
                attempts, UPLOAD_ATTEMPT + (version + 1), providerTraceId, now.plusSeconds(300), syncedAt, now,
                payerOpenId, reportedSplitDelivery || splitDelivery, allDelivered, finalReportOnly);
    }

    public boolean awaitingVerification() {
        return isDead() && lastError.equals(VERIFY_RESULT);
    }

    public boolean hasUnclassifiedAttempt() {
        return lastUploadAllDelivered == null && (uploadInProgress() || awaitingVerification());
    }

    /** The order was still partially fulfilled immediately before the completing refund. */
    public WechatShippingSync recordPartialAttempt() {
        require(hasUnclassifiedAttempt(), FulfillmentErrorCode.WECHAT_SHIPPING_NOT_RETRYABLE);
        return new WechatShippingSync(id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId,
                transactionId, logisticsType, expressCompany, trackingNo, state, attempts, lastError, providerTraceId,
                nextAttemptAt, syncedAt, updatedAt, payerOpenId, reportedSplitDelivery, false, finalReportOnly);
    }

    public WechatShippingSync awaitVerification(Instant now) {
        require(uploadInProgress(), FulfillmentErrorCode.WECHAT_SHIPPING_NOT_RETRYABLE);
        return new WechatShippingSync(id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId,
                transactionId, logisticsType, expressCompany, trackingNo, WechatShippingSyncState.DEAD.name(),
                attempts + 1, VERIFY_RESULT, providerTraceId, now, syncedAt, now, payerOpenId, reportedSplitDelivery,
                lastUploadAllDelivered, finalReportOnly);
    }

    public boolean isCurrentUpload(WechatShippingSync started) {
        return uploadInProgress() && (lastError.equals(started.lastError)
                || lastError.equals(started.lastError + REPAIR));
    }

    public boolean repairRequiredAfterUpload() {
        return lastError.startsWith(UPLOAD_ATTEMPT) && lastError.endsWith(REPAIR);
    }

    public WechatShippingSync requireRepairAfterUpload() {
        require(uploadInProgress(), FulfillmentErrorCode.WECHAT_SHIPPING_NOT_RETRYABLE);
        return keepReservation(repairRequiredAfterUpload() ? lastError : lastError + REPAIR);
    }

    private WechatShippingSync keepReservation(String marker) {
        return new WechatShippingSync(id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId,
                transactionId, logisticsType, expressCompany, trackingNo, state, attempts, marker,
                providerTraceId, nextAttemptAt, syncedAt, updatedAt, payerOpenId, reportedSplitDelivery,
                lastUploadAllDelivered, finalReportOnly);
    }

    public WechatShippingSync markSynced(String traceId, Instant now) {
        return markSynced(traceId, now, reportedSplitDelivery);
    }
    public WechatShippingSync markSynced(String traceId, Instant now, boolean splitDelivery) {
        require(isDeliverable(), FulfillmentErrorCode.WECHAT_SHIPPING_NOT_RETRYABLE);
        return new WechatShippingSync(
                id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId,
                logisticsType, expressCompany, trackingNo, WechatShippingSyncState.SYNCED.name(), attempts + 1, "",
                traceId == null ? "" : traceId.strip(), now, now, now, payerOpenId,
                reportedSplitDelivery || splitDelivery, lastUploadAllDelivered, finalReportOnly);
    }

    public WechatShippingSync markFailed(String error, Instant now) {
        require(isDeliverable(), FulfillmentErrorCode.WECHAT_SHIPPING_NOT_RETRYABLE);
        int nextAttempts = attempts + 1;
        WechatShippingSyncState nextState = nextAttempts >= 8
                ? WechatShippingSyncState.DEAD
                : WechatShippingSyncState.FAILED;
        long delaySeconds = Math.min(3600L, 1L << Math.min(nextAttempts + 2, 12));
        String msg = error == null || error.isBlank() ? "WECHAT_SHIPPING_UPLOAD_FAILED" : error.strip();
        if (msg.length() > 400)
            msg = msg.substring(0, 400);
        return new WechatShippingSync(
                id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId,
                logisticsType, expressCompany, trackingNo, nextState.name(), nextAttempts, msg,
                providerTraceId, now.plusSeconds(delaySeconds), syncedAt, now, payerOpenId, reportedSplitDelivery,
                lastUploadAllDelivered, finalReportOnly);
    }

    public boolean waitingForFinalReport() {
        return isPending() && finalReportOnly && !uploadInProgress();
    }

    public WechatShippingSync resetForRetry(Instant now) {
        require(!uploadInProgress() && (stateEnum().isManuallyResettable() || waitingForFinalReport()),
                FulfillmentErrorCode.WECHAT_SHIPPING_NOT_RETRYABLE);
        return new WechatShippingSync(
                id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId,
                logisticsType, expressCompany, trackingNo, WechatShippingSyncState.PENDING.name(), 0, "",
                providerTraceId, now, syncedAt, now, payerOpenId, reportedSplitDelivery, lastUploadAllDelivered, false);
    }

    public WechatShippingSync updateCorrectedTracking(String nextExpressCompany, String nextTrackingNo, Instant now) {
        // The shipment carrier display name may change while both channel fields stay identical.
        boolean sameTracking = expressCompany.equals(nextExpressCompany) && trackingNo.equals(nextTrackingNo);
        if (sameTracking && (uploadInProgress() || awaitingVerification()))
            return keepReservation(lastError);
        return requeueTracking(nextExpressCompany, nextTrackingNo, now, reportedSplitDelivery,
                finalReportOnly && sameTracking);
    }

    public WechatShippingSync requeueFinalDelivery(Instant now) {
        // A successful express report made before the refund completed delivery was partial.
        return requeueTracking(expressCompany, trackingNo, now,
                reportedSplitDelivery || logisticsType == 1 && syncedAt != null,
                finalReportOnly || (awaitingVerification() || uploadInProgress())
                        && Boolean.FALSE.equals(lastUploadAllDelivered));
    }

    private WechatShippingSync requeueTracking(String nextExpressCompany, String nextTrackingNo, Instant now,
            boolean splitDelivery, boolean requireFinal) {
        String resolvedCompany = nextExpressCompany == null ? "" : nextExpressCompany.strip();
        String resolvedTracking = nextTrackingNo == null ? "" : nextTrackingNo.strip();
        WechatShippingSyncState nextState = stateEnum().isSkippedNonWechat()
                ? WechatShippingSyncState.SKIPPED_NON_WECHAT
                : WechatShippingSyncState.PENDING;
        return new WechatShippingSync(
                id, version + 1, buyerUserId, merchantId, orderId, shipmentId, paymentId, transactionId,
                logisticsType, resolvedCompany, resolvedTracking, nextState.name(), 0, "",
                providerTraceId, now, syncedAt, now, payerOpenId, splitDelivery, lastUploadAllDelivered, requireFinal);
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
