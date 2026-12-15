package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.NotBlank;

/** 归档 0 成交且 0 库存预占的下架/驳回商品并释放原 skuCode。 */
public record ListingArchiveRequestDTO(
        @NotBlank String listingId,
        String reason) {}
