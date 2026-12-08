package com.yifulu.market.cases.kernel.port;

import com.yifulu.market.domain.shared.model.valobj.Actor;

/**
 * 事务内现时操作人身份核验端口（验证账号存在且启用，防止已禁用账号或吊销会话继续执行或重放回执）。
 */
@FunctionalInterface
public interface ActorAuthenticator {
    void authenticate(Actor actor);
}
