package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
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
        String ownershipDeclaration) implements HttpData {}
