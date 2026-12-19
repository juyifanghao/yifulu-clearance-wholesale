package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** {@code buyer_address} 表行映射 DTO（{@code phoneEnc} 始终为 AES-256-GCM + AAD 密文）。 */
public record BuyerAddressRow(
        String id,
        long version,
        String ownerId,
        String receiver,
        String phoneEnc,
        String address,
        boolean isDefault,
        LocalDateTime createdAt,
        LocalDateTime updatedAt) {}
