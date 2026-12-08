package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code /api/me} 账号基础信息与平台权限修订号查询行对象。 */
public record AccessUserRow(
        String id,
        long version,
        String loginEnc,
        boolean enabled,
        long platformRevision) {}
