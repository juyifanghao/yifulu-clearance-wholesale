package com.yifulu.market.domain.operations.model.aggregate;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.time.Instant;

/** 内部幂等命令回执记录；不把凭证、地址、令牌原文放入审计或事件。 */
@AggregateCode("CommandReceipt")
public record CommandReceipt(
        String id,
        long version,
        String ownerId,
        String command,
        String fingerprint,
        String resultType,
        String resultJson,
        Instant createdAt) implements Aggregate {}
