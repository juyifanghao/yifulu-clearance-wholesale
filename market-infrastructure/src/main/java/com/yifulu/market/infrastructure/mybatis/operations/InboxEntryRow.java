package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;

/** 异步通知收件箱表（{@code inbox_entry}）只读映射行记录。 */
public record InboxEntryRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String eventType,
        String targetId,
        LocalDateTime occurredAt) {}
