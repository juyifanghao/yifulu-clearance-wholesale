package com.yifulu.market.infrastructure.mybatis.operations;

/** 资金流水对账差异明细子表（{@code reconciliation_mismatch}）只读映射行记录。 */
public record ReconciliationMismatchRow(
        String reconciliationId,
        int seqNo,
        String detailEnc) {}
