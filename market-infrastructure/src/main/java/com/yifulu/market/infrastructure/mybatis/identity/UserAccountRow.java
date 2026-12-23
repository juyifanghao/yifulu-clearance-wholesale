package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code user_account} 表只读映射行对象。 */
public record UserAccountRow(
        String id,
        long version,
        String login,
        String passwordHash,
        String openId,
        String phoneEnc,
        String phoneBidx,
        boolean enabled) {
    public UserAccountRow(
            String id,
            long version,
            String login,
            String passwordHash,
            String openId,
            boolean enabled) {
        this(id, version, login, passwordHash, openId, null, null, enabled);
    }
}
