package com.yifulu.market.domain.catalog.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 商品挂牌生命周期状态：待审核、已驳回、已上架、已下架、已归档。 */
public enum ListingState implements CodedEnum {
    PENDING_REVIEW, REJECTED, PUBLISHED, SUSPENDED, ARCHIVED;

    @Override
    public ErrorCode invalidError() {
        return CatalogErrorCode.INVALID_LISTING_STATE;
    }

    public static ListingState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(CatalogErrorCode.INVALID_LISTING_STATE);
        }
        String normalized = raw.strip();
        for (ListingState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(CatalogErrorCode.INVALID_LISTING_STATE);
    }

    public boolean isPendingReview() {
        return this == PENDING_REVIEW;
    }

    public boolean isReviewable() {
        return this == PENDING_REVIEW;
    }

    public boolean isPublished() {
        return this == PUBLISHED;
    }

    public boolean isSuspended() {
        return this == SUSPENDED;
    }

    public boolean isArchived() {
        return this == ARCHIVED;
    }

    public boolean isArchivable() {
        return this == REJECTED || this == SUSPENDED || this == PENDING_REVIEW;
    }

    public boolean isResubmittable() {
        return this == REJECTED || this == SUSPENDED;
    }
}
