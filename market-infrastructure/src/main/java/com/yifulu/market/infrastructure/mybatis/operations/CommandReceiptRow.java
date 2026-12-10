package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;

/** 写命令幂等回执表（{@code command_receipt}）只读映射行记录。 */
public record CommandReceiptRow(
        String id,
        long version,
        String ownerId,
        String command,
        String fingerprint,
        String resultType,
        String resultJson,
        LocalDateTime createdAt) {}
