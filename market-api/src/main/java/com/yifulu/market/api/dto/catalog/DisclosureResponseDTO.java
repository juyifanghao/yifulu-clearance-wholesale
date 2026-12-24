package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.types.OmitIfEmpty;
import java.util.List;

public record DisclosureResponseDTO(
        String condition,
        String defects,
        Integer manufactureYear,
        String publicLocation,
        List<String> images,
        String handoverTerms,
        String afterSalesTerms,
        String policyVersion,
        String ownershipDeclaration,
        @OmitIfEmpty List<FlawHotspotDTO> flawHotspots) implements HttpData {
    public DisclosureResponseDTO(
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
                ownershipDeclaration, List.of());
    }
}
