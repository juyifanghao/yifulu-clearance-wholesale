package com.yifulu.market.cases.kernel.port;

/**
 * 确定性请求载荷指纹与键哈希计算端口（默认纯 JDK SHA-256，可平滑替换为 Jackson 规范化实现）。
 */
public interface PayloadFingerprintPort {
    /** 计算命令请求载荷的确定性 SHA-256 指纹。 */
    String fingerprint(Object payload);

    /** 计算原始幂等键或复合键的确定性 SHA-256 哈希。 */
    String hashKey(String rawKey);
}
