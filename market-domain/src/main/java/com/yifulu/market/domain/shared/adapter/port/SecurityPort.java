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

    /** 使用安全随机数（SecureRandom）生成 8 位数字自提核销码，不依赖任何环境变量密钥。 */
    String generatePickupCode();
}
