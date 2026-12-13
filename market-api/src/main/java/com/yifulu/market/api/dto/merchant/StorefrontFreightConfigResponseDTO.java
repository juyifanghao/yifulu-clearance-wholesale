package com.yifulu.market.api.dto.merchant;

import java.util.Map;

public record StorefrontFreightConfigResponseDTO(
        FreightPolicyResponseDTO defaultPolicy,
        Map<String, FreightPolicyResponseDTO> listingPolicies) {}
