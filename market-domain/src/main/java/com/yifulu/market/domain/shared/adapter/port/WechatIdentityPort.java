package com.yifulu.market.domain.shared.adapter.port;
/** 不接受客户端直接传入 OpenID。微信登录 code 只能由服务端换取身份。 */
public interface WechatIdentityPort {
    String exchangeCode(String code);

    default boolean configured() {
        return true;
    }
}
