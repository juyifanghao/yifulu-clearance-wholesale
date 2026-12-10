package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.List;

public record DisclosureRequestDTO(
        @NotBlank String condition,
        @NotBlank String defects,
        Integer manufactureYear,
        @NotBlank String publicLocation,
        @NotEmpty List<String> images,
        @NotBlank String handoverTerms,
        @NotBlank String afterSalesTerms,
        @NotBlank String policyVersion,
        String ownershipDeclaration) {}
