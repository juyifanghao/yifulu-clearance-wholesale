package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 聚合快照持久化版本与唯一插入冲突错误码。 */
public enum PersistenceErrorCode implements ErrorCode {
    DUPLICATE_OR_BAD_INSERT, INVALID_AGGREGATE_VERSION;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    PersistenceErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    PersistenceErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    PersistenceErrorCode(ErrorCategory category, boolean definiteRejection) {
        this.category = category;
        this.definiteRejection = definiteRejection;
    }

    @Override
    public String code() {
        return name();
    }

    @Override
    public ErrorCategory category() {
        return category;
    }

    @Override
    public boolean definiteRejection() {
        return definiteRejection;
    }

    @Override
    public boolean isPersistenceContention() {
        return this == DUPLICATE_OR_BAD_INSERT;
    }
}
