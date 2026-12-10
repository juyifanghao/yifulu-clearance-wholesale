package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;

public record AssetLineResponseDTO(
        String assetRef,
        String name,
        int quantity,
        String unit) implements HttpData {}
