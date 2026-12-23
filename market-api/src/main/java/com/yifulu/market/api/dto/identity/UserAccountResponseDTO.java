package com.yifulu.market.api.dto.identity;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Set;

public record UserAccountResponseDTO(
        String id,
        long version,
        String login,
        String phone,
        Set<String> platformRoles,
        boolean enabled) implements HttpData {
    public UserAccountResponseDTO(
            String id,
            long version,
            String login,
            Set<String> platformRoles,
            boolean enabled) {
        this(id, version, login, "", platformRoles, enabled);
    }
}
