package com.yifulu.market.infrastructure.security;

import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.types.Checks;

/**
 * 安全密码学适配器：
 * <ul>
 *   <li>口令哈希使用 Spring Security {@code DelegatingPasswordEncoder} + {@code Argon2id}（{@link PasswordHashers}），
 *       同时无缝兼容验证存量 {@code pbkdf2-sha256$} 口令并支持登录后无感升级；</li>
 *   <li>自提核销码由 {@link Crypto#randomPickupCode()} 随机生成，与 {@code PICKUP_SECRET} 彻底解耦。</li>
 * </ul>
 */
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
        Crypto.validateStrongPassword(s);
        return PasswordHashers.encode(s);
    }

    @Override
    public String hashBuyerPassword(String s) {
        Crypto.validateBuyerPassword(s);
        return PasswordHashers.encode(s);
    }

    @Override
    public boolean matches(String s, String h) {
        return PasswordHashers.matches(s, h);
    }

    @Override
    public boolean needsPasswordRehash(String encodedHash) {
        return PasswordHashers.needsRehash(encodedHash);
    }

    @Override
    public String rehashPassword(String rawPassword) {
        Checks.text(rawPassword, "PASSWORD", 200);
        return PasswordHashers.encode(rawPassword);
    }

    @Override
    public String generatePickupCode() {
        return Crypto.randomPickupCode();
    }
}
