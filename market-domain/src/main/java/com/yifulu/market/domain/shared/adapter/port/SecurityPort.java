package com.yifulu.market.domain.shared.adapter.port;
/** 密码、随机令牌与摘要实现位于基础设施；不得记录明文密码/核销码。 */
public interface SecurityPort {
    String token();
    String hash(String text);
    String hashBytes(byte[] bytes);
    String hashPassword(String text);
    boolean matches(String text, String hash);
    default boolean verifyPassword(String text, String hash) {
        return matches(text, hash);
    }
    String pickupCode(String shipmentId);
}
