package com.yifulu.market.api.dto.merchant;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.util.Map;

public record StorefrontFreightPolicySaveRequestDTO(
        @NotBlank String merchantId,
        @Valid FreightPolicyRequestDTO defaultPolicy,
        Map<String, @Valid FreightPolicyRequestDTO> listingPolicies,
        String listingId,
        @Valid FreightPolicyRequestDTO policy,
        Boolean removeListingPolicy) {
    public StorefrontFreightPolicySaveRequestDTO(
            String merchantId,
            FreightPolicyRequestDTO defaultPolicy,
            Map<String, FreightPolicyRequestDTO> listingPolicies) {
        this(merchantId, defaultPolicy, listingPolicies, null, null, null);
    }
}
