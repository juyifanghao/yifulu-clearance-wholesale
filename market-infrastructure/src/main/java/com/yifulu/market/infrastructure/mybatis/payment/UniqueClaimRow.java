package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;

/** 通用跨聚合唯一占位表（{@code unique_claim}）受控 MyBatis 只读行记录。 */
public record UniqueClaimRow(
        String claimNamespace,
        String claimKey,
        String ownerId,
        LocalDateTime createdAt) {}
