package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Set;

public record SupplierResponseDTO(
        String id,
        long version,
        String merchantId,
        String name,
        String contactName,
        String contactPhone,
        String state,
        Set<String> memberUserIds,
        String apiKeyPrefix,
        String note) implements HttpData {}
