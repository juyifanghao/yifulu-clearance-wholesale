package com.yifulu.market.domain.shared.adapter.port;

/** 密码、随机令牌、随机自提码与摘要实现位于基础设施；不得记录明文密码/核销码。 */
public interface SecurityPort {
    String token();

    String hash(String text);

    String hashBytes(byte[] bytes);

    String hashPassword(String text);

    default String hashBuyerPassword(String text) {
        return hashPassword(text);
    }

    boolean matches(String text, String hash);

    default boolean verifyPassword(String text, String hash) {
        return matches(text, hash);
    }

    /** 判断已存口令哈希是否需要升级到当前默认算法/参数（如存量 PBKDF2 升级至 Argon2id）。 */
    default boolean needsPasswordRehash(String encodedHash) {
        return false;
    }

    /** 登录验密通过后的无感算法升级重哈希（仅升级编码算法，不因新密码强度策略拒绝存量合法用户登录）。 */
    default String rehashPassword(String rawPassword) {
        return hashBuyerPassword(rawPassword);
    }

    /** 使用安全随机数（SecureRandom）生成 8 位数字自提核销码，不依赖任何环境变量密钥。 */
    String generatePickupCode();
}
