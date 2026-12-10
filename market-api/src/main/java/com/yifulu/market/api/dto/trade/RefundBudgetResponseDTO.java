package com.yifulu.market.api.dto.trade;

import java.util.Map;

public record RefundBudgetResponseDTO(
        Map<String, Integer> heldQty,
        Map<String, Integer> paidQty,
        Map<String, Long> heldCents,
        Map<String, Long> paidCents,
        long freightHeld,
        long freightPaid,
        Map<String, Integer> unshippedRefundedQty,
        Map<String, Integer> inTransitRefundedQty,
        Map<String, Integer> frozenUnshippedQty,
        Map<String, Map<String, Integer>> frozenByShipment) {}
