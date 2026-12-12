package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 售后工单主表（{@code after_sales_case}）持久化映射行对象（凭证与时间线已内聚为 JSON 列）。 */
public record AfterSalesCaseRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        String type,
        long freightCents,
        long totalRefundCents,
        String reason,
        String evidenceIdsJson,
        String timelineJson,
        String state,
        String decisionReason,
        String returnCarrier,
        String returnTracking,
        LocalDateTime createdAt,
        LocalDateTime reviewDeadline,
        LocalDateTime updatedAt,
        String resolutionMode,
        String counterAmountsJson,
        String assetClaimsJson) {}
