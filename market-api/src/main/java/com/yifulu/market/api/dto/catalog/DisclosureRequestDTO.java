package com.yifulu.market.api.dto.catalog;

import jakarta.validation.Valid;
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
        String ownershipDeclaration,
        List<@Valid FlawHotspotDTO> flawHotspots) {
    public DisclosureRequestDTO(
            String condition,
            String defects,
            Integer manufactureYear,
            String publicLocation,
            List<String> images,
            String handoverTerms,
            String afterSalesTerms,
            String policyVersion,
            String ownershipDeclaration) {
        this(condition, defects, manufactureYear, publicLocation, images, handoverTerms, afterSalesTerms, policyVersion,
                ownershipDeclaration, null);
    }
}
