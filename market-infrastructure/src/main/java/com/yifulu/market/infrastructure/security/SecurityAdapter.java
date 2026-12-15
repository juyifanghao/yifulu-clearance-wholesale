package com.yifulu.market.infrastructure.security;

import com.yifulu.market.domain.shared.adapter.port.SecurityPort;

/** 安全密码学适配器：自提核销码由 {@link Crypto#randomPickupCode()} 随机生成，与 {@code PICKUP_SECRET} 彻底解耦。 */
public final class SecurityAdapter implements SecurityPort {

    public SecurityAdapter() {
    }

    /** 兼容构造器：保留签名以兼容既有装配/测试调用，不再校验或使用 {@code pickupSecret}。 */
    public SecurityAdapter(String ignoredPickupSecret) {
    }

    @Override
    public String hashBytes(byte[] bytes) {
        return Crypto.sha256Bytes(bytes);
    }

    @Override
    public String token() {
        return Crypto.token();
    }

    @Override
    public String hash(String s) {
        return Crypto.sha256(s);
    }

    @Override
    public String hashPassword(String s) {
        return Crypto.password(s);
    }

    @Override
    public String hashBuyerPassword(String s) {
        return Crypto.buyerPassword(s);
    }

    @Override
    public boolean matches(String s, String h) {
        return Crypto.matches(s, h);
    }

    @Override
    public String generatePickupCode() {
        return Crypto.randomPickupCode();
    }
}
