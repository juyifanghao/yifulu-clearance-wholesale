package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** 清仓议价报价单只读行模型（对应 quotation）。 */
public record QuotationRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String lotId,
        long lotVersion,
        String saleMode,
        int quantity,
        long goodsTotalCents,
        String messageEnc,
        String state,
        LocalDateTime expiresAt,
        String orderId,
        LocalDateTime createdAt,
        LocalDateTime updatedAt) {}
