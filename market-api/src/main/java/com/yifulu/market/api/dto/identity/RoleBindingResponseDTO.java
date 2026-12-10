package com.yifulu.market.api.dto.identity;

import com.yifulu.market.api.dto.common.HttpData;

public record RoleBindingResponseDTO(
        String id,
        long version,
        String ownerId,
        String scopeType,
        String scopeId,
        String roleId,
        boolean enabled) implements HttpData {}
