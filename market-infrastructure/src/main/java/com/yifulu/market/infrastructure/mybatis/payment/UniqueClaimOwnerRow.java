package com.yifulu.market.infrastructure.mybatis.payment;

/** 通用跨聚合唯一占位覆盖索引查询行记录（仅含 {@code ix_unique_claim_owner} 与主键列，零回表）。 */
public record UniqueClaimOwnerRow(
        String claimNamespace,
        String claimKey,
        String ownerId) {}
