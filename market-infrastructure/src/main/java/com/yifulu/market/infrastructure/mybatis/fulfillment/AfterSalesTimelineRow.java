package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 售后流转时间线表（{@code after_sales_timeline}）持久化映射行对象。 */
public record AfterSalesTimelineRow(
        long id,
        String caseId,
        int seqNo,
        LocalDateTime occurredAt,
        String actorId,
        String actorRole,
        String action,
        String targetState,
        String note) {}
