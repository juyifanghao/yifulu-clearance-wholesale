package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;

/** 资金流水对账报告主表（{@code reconciliation}）只读映射行记录。 */
public record ReconciliationRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        LocalDateTime createdAt,
        String sourceReference,
        int comparedRows,
        LocalDateTime periodStart,
        LocalDateTime periodEnd,
        String channel,
        String payeeRefEnc,
        String payeeRefBidx,
        int comparedPayments,
        int comparedRefunds,
        String status) {}
