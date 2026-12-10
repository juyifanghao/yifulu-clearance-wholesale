package com.yifulu.market.api.dto.aftersales;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Map;

public record AfterSalesPoolsResponseDTO(
        String orderId,
        Map<String, AfterSalesLinePoolResponseDTO> lines) implements HttpData {}
