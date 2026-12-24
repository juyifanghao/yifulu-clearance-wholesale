package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.types.OmitIfNull;

public record AssetLineResponseDTO(
        String assetRef,
        String name,
        int quantity,
        String unit,
        @OmitIfNull Long allocatedPriceCents) implements HttpData {
    public AssetLineResponseDTO(String assetRef, String name, int quantity, String unit) {
        this(assetRef, name, quantity, unit, null);
    }
}
