package com.yifulu.market.api.dto;

/** 供应商回调 API 凭证轮换响应（对应 {@code POST /api/suppliers/{supplierId}/api-key}）。 */
public record SupplierApiKeyResponseDTO(String supplierId, String apiKeyPrefix, String apiKey) implements HttpData {}
