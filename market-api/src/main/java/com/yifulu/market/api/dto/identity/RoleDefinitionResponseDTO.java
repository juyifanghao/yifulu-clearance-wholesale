package com.yifulu.market.api.dto.identity;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Set;

public record RoleDefinitionResponseDTO(
        String id,
        long version,
        String scopeType,
        String scopeId,
        String code,
        String name,
        Set<String> permissions,
        boolean enabled) implements HttpData {}
