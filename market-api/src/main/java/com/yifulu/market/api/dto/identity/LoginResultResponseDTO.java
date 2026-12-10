package com.yifulu.market.api.dto.identity;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Set;

public record LoginResultResponseDTO(
        String token,
        String userId,
        Set<String> platformRoles) implements HttpData {}
