package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Map;
import java.util.Set;

public record MerchantResponseDTO(
        String id,
        long version,
        String ownerId,
        String legalName,
        String qualificationRef,
        Set<String> categories,
        Map<String, Set<String>> members,
        String state,
        String reason,
        String payeeRef,
        boolean selfOperated,
        String sellerType) implements HttpData {}
