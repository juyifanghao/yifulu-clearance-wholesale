package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Set;

public record CategoryResponseDTO(
        String id,
        long version,
        String code,
        String name,
        String parentCode,
        Set<String> scenes,
        int sortOrder,
        boolean enabled) implements HttpData {}
