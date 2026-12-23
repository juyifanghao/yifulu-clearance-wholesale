package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code user_account} 表只读映射行对象（保持单一主构造供 MyBatis argNameBasedConstructorAutoMapping 自动映射）。 */
public record UserAccountRow(
        String id,
        long version,
        String login,
        String passwordHash,
        String openId,
        String phoneEnc,
        String phoneBidx,
        boolean enabled) {}
