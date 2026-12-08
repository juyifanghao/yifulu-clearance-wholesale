package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code user_account} 表只读映射行对象。 */
public record UserAccountRow(
        String id,
        long version,
        String loginEnc,
        String passwordHash,
        String openIdEnc,
        boolean enabled) {}
