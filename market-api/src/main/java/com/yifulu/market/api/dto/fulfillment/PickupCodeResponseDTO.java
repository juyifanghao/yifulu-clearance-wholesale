package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;

/** 自提码查询响应（对应 {@code GET /api/pickup-code/{shipmentId}}）。 */
public record PickupCodeResponseDTO(String code) implements HttpData {}
