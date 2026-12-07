package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 微信发货信息同步表（{@code wechat_shipping_sync}）持久化映射行对象。 */
public record WechatShippingSyncRow(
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
        LocalDateTime nextAttemptAt,
        LocalDateTime syncedAt,
        LocalDateTime updatedAt,
        String payerOpenIdEnc,
        boolean reportedSplitDelivery,
        Integer lastUploadAllDelivered,
        boolean finalReportOnly) {}
