package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;

/** 商品批量导入逐行校验/落库结果。 */
public record BulkListingImportRowResultDTO(
        int rowIndex,
        boolean valid,
        String listingId,
        String skuOrAssetRef,
        String title,
        String errorCode,
        String errorMessage) implements HttpData {}
