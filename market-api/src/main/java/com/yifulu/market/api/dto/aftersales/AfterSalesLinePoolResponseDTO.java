package com.yifulu.market.api.dto.aftersales;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Map;

public record AfterSalesLinePoolResponseDTO(
        int wholeRemaining,
        int received,
        int postReceiptAvailable,
        int postReceiptOccupied,
        int unshippedAvailable,
        Map<String, Integer> inTransitByShipment,
        int preReceiptAutoAvailable,
        boolean requiresPoolSelection,
        boolean requiresShipmentSelection,
        String blockedCode) implements HttpData {}
