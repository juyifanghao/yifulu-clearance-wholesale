package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.MarketScene;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.PositiveOrZero;
import java.util.Set;

public record CategorySaveRequestDTO(
        @NotBlank String code,
        @NotBlank String name,
        String parentCode,
        @NotEmpty Set<MarketScene> scenes,
        @PositiveOrZero int sortOrder,
        boolean enabled) {}
