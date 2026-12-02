package com.yifulu.market.domain.operations.model.valobj;

import java.util.Collection;
import java.util.Optional;

/**
 * 资金流水对账结果状态值对象：账实一致（{@code MATCHED}）或存在差异（{@code MISMATCH_DETECTED}）。
 * 由服务端对账计算生成，不作为外部 HTTP 请求入参，不引入额外客户端业务错误码。
 */
public enum ReconciliationStatus {
    MATCHED, MISMATCH_DETECTED;

    public static ReconciliationStatus fromMismatches(Collection<?> mismatches) {
        return (mismatches == null || mismatches.isEmpty()) ? MATCHED : MISMATCH_DETECTED;
    }

    public static Optional<ReconciliationStatus> tryParse(String raw) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        String normalized = raw.strip();
        for (ReconciliationStatus value : values()) {
            if (value.name().equals(normalized)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }

    public static ReconciliationStatus parse(String raw) {
        return tryParse(raw).orElseThrow(
                () -> new IllegalArgumentException("Invalid reconciliation status: " + raw));
    }

    public boolean isMatched() {
        return this == MATCHED;
    }

    public boolean isMismatchDetected() {
        return this == MISMATCH_DETECTED;
    }
}
