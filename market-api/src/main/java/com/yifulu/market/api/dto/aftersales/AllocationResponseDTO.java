package com.yifulu.market.api.dto.aftersales;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Map;

public record AllocationResponseDTO(
        Map<String, Integer> quantities,
        Map<String, Long> cents,
        long freightCents) implements HttpData {}
