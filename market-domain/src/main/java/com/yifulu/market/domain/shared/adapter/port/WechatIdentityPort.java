package com.yifulu.market.domain.shared.adapter.port;

import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.types.BusinessException;

/** 不接受客户端直接传入 OpenID 或手机号。微信登录与手机号授权 code 只能由服务端向微信官方换取。 */
public interface WechatIdentityPort {
    String exchangeCode(String code);

    /** 通过微信小程序 getPhoneNumber 返回的动态 code 向微信服务端换取权威手机号。 */
    default String exchangePhoneCode(String phoneCode) {
        throw new BusinessException(IdentityErrorCode.WECHAT_LOGIN_NOT_CONFIGURED);
    }

    default boolean configured() {
        return true;
    }
}
