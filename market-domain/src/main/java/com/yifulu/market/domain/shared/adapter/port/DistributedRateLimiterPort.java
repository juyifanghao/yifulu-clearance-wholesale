package com.yifulu.market.domain.shared.adapter.port;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/**
 * 云无关分布式限流领域端口。
 *
 * <p>设计约束：
 * <ul>
 *   <li>显式接收调用方传入的 {@link Instant}，严禁在领域层读取系统时钟，确保确定性与可重放性；</li>
 *   <li>位于 {@code domain.shared}，纯 JDK 17，无框架、无网络、无业务子域依赖。</li>
 * </ul>
 */
public interface DistributedRateLimiterPort {

    /** 限流桶键最大长度限制，防止异常长键或协议注入放大内存占用。 */
    int MAX_BUCKET_KEY_LENGTH = 256;

    /**
     * 限流裁决值对象。
     *
     * @param allowed 本次请求是否放行
     * @param remaining 当前窗口剩余可用配额（非负）
     * @param retryAfterMillis 拒绝时建议重试等待毫秒数（放行时恒为 0）
     */
    record RateLimitDecision(boolean allowed, int remaining, long retryAfterMillis) {

        public RateLimitDecision {
            if (remaining < 0) {
                throw new IllegalArgumentException("remaining 不能为负数");
            }
            if (retryAfterMillis < 0L) {
                throw new IllegalArgumentException("retryAfterMillis 不能为负数");
            }
            if (allowed && retryAfterMillis != 0L) {
                throw new IllegalArgumentException("放行裁决的 retryAfterMillis 必须为 0");
            }
            if (!allowed && remaining != 0) {
                throw new IllegalArgumentException("拒绝裁决的 remaining 必须为 0");
            }
        }

        /** 构造放行裁决。 */
        public static RateLimitDecision allowed(int remaining) {
            return new RateLimitDecision(true, remaining, 0L);
        }

        /** 构造拒绝裁决（确保重试等待时间至少为 1 毫秒）。 */
        public static RateLimitDecision rejected(long retryAfterMillis) {
            return new RateLimitDecision(false, 0, Math.max(1L, retryAfterMillis));
        }
    }

    /**
     * 统一校验限流请求入参，拦截非法空键、控制字符（防 RESP 协议注入）及非正阈值/窗口。
     */
    static String validateAcquireArguments(String bucketKey, int maxPermits, Duration window, Instant now) {
        if (bucketKey == null || bucketKey.isBlank()) {
            throw new IllegalArgumentException("bucketKey 不能为空");
        }
        String normalizedKey = bucketKey.strip();
        if (normalizedKey.length() > MAX_BUCKET_KEY_LENGTH) {
            throw new IllegalArgumentException("bucketKey 长度不能超过 " + MAX_BUCKET_KEY_LENGTH);
        }
        for (int i = 0; i < normalizedKey.length(); i++) {
            char ch = normalizedKey.charAt(i);
            if (Character.isISOControl(ch) || Character.isWhitespace(ch)) {
                throw new IllegalArgumentException("bucketKey 包含非法空白或控制字符");
            }
        }
        if (maxPermits < 1) {
            throw new IllegalArgumentException("maxPermits 必须大于等于 1");
        }
        Objects.requireNonNull(window, "window");
        if (window.isZero() || window.isNegative() || window.toMillis() < 1L) {
            throw new IllegalArgumentException("window 必须大于等于 1 毫秒");
        }
        Objects.requireNonNull(now, "now");
        return normalizedKey;
    }

    /**
     * 尝试在指定限流桶内申请 1 个配额许可。
     *
     * @param bucketKey 限流桶标识（如 {@code login:138****5678} 或 {@code sms:ip:1.2.3.4}）
     * @param maxPermits 单个统计窗口内最大放行次数
     * @param window 统计窗口时长
     * @param now 当前确定性 UTC 时间戳
     * @return 限流放行或拒绝裁决
     */
    RateLimitDecision tryAcquire(String bucketKey, int maxPermits, Duration window, Instant now);

    /** 探测限流存储后端是否健康可达。 */
    boolean healthy();
}
