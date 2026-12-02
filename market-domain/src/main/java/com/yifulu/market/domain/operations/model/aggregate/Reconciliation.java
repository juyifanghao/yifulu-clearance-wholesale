package com.yifulu.market.domain.operations.model.aggregate;

import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.time.Instant;
import java.util.List;

/** 资金流水窗口对账报告聚合；保留历史 8 参构造器以兼容既有快照与测试。 */
@AggregateCode("Reconciliation")
public record Reconciliation(
        String id,
        long version,
        String ownerId,
        String merchantId,
        Instant createdAt,
        String sourceReference,
        List<String> mismatches,
        int comparedRows,
        Instant periodStart,
        Instant periodEnd,
        String channel,
        String payeeRef,
        int comparedPayments,
        int comparedRefunds,
        String status) implements Aggregate {
    public Reconciliation {
        mismatches = mismatches == null ? List.of() : List.copyOf(mismatches);
        status = (status == null || status.isBlank())
                ? ReconciliationStatus.fromMismatches(mismatches).name()
                : ReconciliationStatus.parse(status).name();
    }

    public Reconciliation(
            String id,
            long version,
            String ownerId,
            String merchantId,
            Instant createdAt,
            String sourceReference,
            List<String> mismatches,
            int comparedRows) {
        this(
                id,
                version,
                ownerId,
                merchantId,
                createdAt,
                sourceReference,
                mismatches,
                comparedRows,
                null,
                null,
                null,
                null,
                comparedRows,
                0,
                ReconciliationStatus.fromMismatches(mismatches).name());
    }

    public ReconciliationStatus statusEnum() {
        return ReconciliationStatus.parse(status);
    }

    @Override
    public String state() {
        return status;
    }
}
