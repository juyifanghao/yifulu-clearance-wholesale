package com.yifulu.market.domain.catalog.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 经营类目、清仓批次与商品上架审核领域错误码。 */
public enum CatalogErrorCode implements ErrorCode {
    BULK_IMPORT_LIMIT_EXCEEDED, CATEGORY_CYCLE_DETECTED, CATEGORY_ID_MISMATCH, CLEARANCE_DIRECT_BUY_ONLY, CONTENT_VERSION_CONFLICT(
            ErrorCategory.CONFLICT,
            true), DUPLICATE_ASSET, INVALID_ASSET_LINES, INVALID_BULK_IMPORT, INVALID_CATEGORY_CODE, INVALID_CATEGORY_SCENE, INVALID_CONDITION, INVALID_LISTING_STATE, INVALID_PACKAGING_RULE, INVALID_PARENT_CATEGORY, INVALID_SALE_MODE, INVALID_SORT_ORDER, INVALID_YEAR, LISTING_EXPIRED, LISTING_NOT_PUBLISHED, LOT_ALREADY_SOLD, ONE_CLEARANCE_LOT_PER_ORDER, PARENT_CATEGORY_NOT_FOUND, PIECE_REQUIRES_HOMOGENEOUS_ASSET, RESERVED_LOT_CANNOT_CHANGE, TAKE_ALL_REQUIRES_ONE_LOT;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    CatalogErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    CatalogErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    CatalogErrorCode(ErrorCategory category, boolean definiteRejection) {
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
}
