package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code /api/me} 账号基础信息查询行对象。 */
public record AccessUserRow(
        String id,
        long version,
        String login,
        boolean enabled,
        String phoneEnc) {}
