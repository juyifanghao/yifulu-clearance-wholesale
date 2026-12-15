package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** 清仓现场看货预约单只读行模型（对应 appointment）。 */
public record AppointmentRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String lotId,
        LocalDateTime requestedAt,
        String message,
        String state,
        String reply,
        String contactPhone,
        LocalDateTime updatedAt) {}
