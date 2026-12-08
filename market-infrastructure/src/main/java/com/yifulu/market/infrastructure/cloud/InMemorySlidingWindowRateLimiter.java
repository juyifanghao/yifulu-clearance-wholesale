package com.yifulu.market.infrastructure.cloud;

import com.yifulu.market.domain.shared.adapter.port.DistributedRateLimiterPort;
import java.time.Duration;
import java.time.Instant;
import java.util.PriorityQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 纯内存高并发滑动窗口限流器（用于单机降级、本地测试与精确并发基准校验）。
 *
 * <p>并发与内存安全保证：
 * <ul>
 *   <li>利用 {@link ConcurrentHashMap#compute} 桶级分段锁执行“过期裁剪 → 配额检查 → 写入时间戳”原子操作，
 *       确保多线程竞争下严格不超放行；</li>
 *   <li>内置按操作次数触发的周期性过期桶清理（与 {@code computeIfPresent} 协作无竞态），防止冷键堆积引发内存泄漏。</li>
 * </ul>
 */
public final class InMemorySlidingWindowRateLimiter implements DistributedRateLimiterPort {

    /** 默认每执行 256 次限流检查触发一次过期空桶清理。 */
    public static final int DEFAULT_CLEANUP_INTERVAL_OPS = 256;

    private final ConcurrentHashMap<String, SlidingWindowBucket> buckets = new ConcurrentHashMap<>();
    private final AtomicLong operationCounter = new AtomicLong();
    private final int cleanupIntervalOps;

    /** 使用默认周期清理间隔构造滑动窗口限流器。 */
    public InMemorySlidingWindowRateLimiter() {
        this(DEFAULT_CLEANUP_INTERVAL_OPS);
    }

    /** 指定周期清理间隔构造滑动窗口限流器。 */
    public InMemorySlidingWindowRateLimiter(int cleanupIntervalOps) {
        if (cleanupIntervalOps < 1) {
            throw new IllegalArgumentException("cleanupIntervalOps 必须大于等于 1");
        }
        this.cleanupIntervalOps = cleanupIntervalOps;
    }

    @Override
    public RateLimitDecision tryAcquire(String bucketKey, int maxPermits, Duration window, Instant now) {
        String normalizedKey = DistributedRateLimiterPort.validateAcquireArguments(bucketKey, maxPermits, window, now);
        long nowMillis = now.toEpochMilli();
        long windowMillis = window.toMillis();
        AtomicReference<RateLimitDecision> decisionRef = new AtomicReference<>();

        buckets.compute(normalizedKey, (key, existing) -> {
            SlidingWindowBucket bucket = existing == null ? new SlidingWindowBucket() : existing;
            decisionRef.set(bucket.tryAcquire(nowMillis, windowMillis, maxPermits));
            return bucket;
        });

        maybeRunPeriodicCleanup(nowMillis);
        return decisionRef.get();
    }

    @Override
    public boolean healthy() {
        return true;
    }

    /** 返回当前内存中活跃跟踪的限流桶数量（供监控指标与内存清理测试断言）。 */
    public int trackedBucketCount() {
        return buckets.size();
    }

    /** 主动清理在 {@code now} 时刻已全部过期的空闲限流桶。 */
    public int purgeExpired(Instant now) {
        long nowMillis = now == null ? 0L : now.toEpochMilli();
        return purgeExpiredMillis(nowMillis);
    }

    private void maybeRunPeriodicCleanup(long nowMillis) {
        if (operationCounter.incrementAndGet() % cleanupIntervalOps == 0L) {
            purgeExpiredMillis(nowMillis);
        }
    }

    private int purgeExpiredMillis(long nowMillis) {
        int removed = 0;
        for (String key : buckets.keySet()) {
            AtomicReference<Boolean> evicted = new AtomicReference<>(Boolean.FALSE);
            buckets.computeIfPresent(key, (k, bucket) -> {
                if (bucket.isExpiredAt(nowMillis)) {
                    evicted.set(Boolean.TRUE);
                    return null;
                }
                return bucket;
            });
            if (Boolean.TRUE.equals(evicted.get())) {
                removed++;
            }
        }
        return removed;
    }

    private static final class SlidingWindowBucket {
        /** 最小堆保证即使在线程乱序调度或非单调时间重放时，也始终优先淘汰最早过期时间戳。 */
        private final PriorityQueue<Long> timestamps = new PriorityQueue<>();
        private long lastWindowMillis;

        RateLimitDecision tryAcquire(long nowMillis, long windowMillis, int maxPermits) {
            this.lastWindowMillis = Math.max(this.lastWindowMillis, windowMillis);
            evictExpired(nowMillis, windowMillis);
            if (timestamps.size() < maxPermits) {
                timestamps.offer(nowMillis);
                return RateLimitDecision.allowed(maxPermits - timestamps.size());
            }
            long oldest = timestamps.peek();
            long retryAfter = Math.max(1L, (oldest + windowMillis) - nowMillis);
            return RateLimitDecision.rejected(retryAfter);
        }

        boolean isExpiredAt(long nowMillis) {
            evictExpired(nowMillis, lastWindowMillis);
            return timestamps.isEmpty();
        }

        private void evictExpired(long nowMillis, long windowMillis) {
            long cutoff = nowMillis - windowMillis;
            while (!timestamps.isEmpty() && timestamps.peek() <= cutoff) {
                timestamps.poll();
            }
        }
    }
}
