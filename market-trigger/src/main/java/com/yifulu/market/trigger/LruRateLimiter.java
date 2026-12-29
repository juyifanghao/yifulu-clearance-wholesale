package com.yifulu.market.trigger;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.BusinessException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;

/**
 * 纯 JDK 有界真 LRU 限流器：按桶独立加锁，上限 10,000 键且单键长度强制收敛 <= 160 字符，
 * 先清理过期窗口再按访问顺序淘汰最久未用键。
 */
public final class LruRateLimiter {
    public static final int DEFAULT_MAX_ENTRIES = 10_000;
    public static final int MAX_KEY_LENGTH = 160;

    private final Clock clock;
    private final int maxEntries;
    // shortcut: single-JVM synchronized LinkedHashMap caps at 10,000 keys (N*x quota under N replicas); switch ApiRateLimiters to Redisson distributed rate limiter before scaling market-app beyond 1 replica.
    private final LinkedHashMap<String, Window> entries = new LinkedHashMap<>(128, 0.75f, true);

    private record Window(long minute, int count) {}

    public LruRateLimiter(Clock clock) {
        this(clock, DEFAULT_MAX_ENTRIES);
    }

    public LruRateLimiter(Clock clock, int maxEntries) {
        if (maxEntries < 1) {
            throw new IllegalArgumentException("maxEntries must be >= 1");
        }
        this.clock = clock;
        this.maxEntries = maxEntries;
    }

    public synchronized void acquire(String rawKey, int maxPerMinute) {
        String key = boundedKey(rawKey);
        long minute = clock.instant().getEpochSecond() / 60L;
        Window existing = entries.get(key);
        if (existing == null) {
            evictIfNeeded(minute);
            entries.put(key, new Window(minute, 1));
            if (1 > maxPerMinute) {
                throw new BusinessException(CommonErrorCode.RATE_LIMITED);
            }
            return;
        }
        int nextCount = existing.minute() == minute ? existing.count() + 1 : 1;
        entries.put(key, new Window(minute, nextCount));
        if (nextCount > maxPerMinute) {
            throw new BusinessException(CommonErrorCode.RATE_LIMITED);
        }
    }

    public synchronized int maxStoredKeyLengthForTest() {
        int max = 0;
        for (String k : entries.keySet()) {
            if (k.length() > max) {
                max = k.length();
            }
        }
        return max;
    }

    static String boundedKey(String rawKey) {
        if (rawKey == null || rawKey.isBlank()) {
            return "unknown";
        }
        if (rawKey.length() <= MAX_KEY_LENGTH) {
            return rawKey;
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(rawKey.getBytes(StandardCharsets.UTF_8));
            return rawKey.substring(0, 64) + "#sha256:" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private void evictIfNeeded(long currentMinute) {
        if (entries.size() < maxEntries) {
            return;
        }
        entries.entrySet().removeIf(e -> e.getValue().minute() < currentMinute);
        var it = entries.keySet().iterator();
        while (entries.size() >= maxEntries && it.hasNext()) {
            it.next();
            it.remove();
        }
    }

    /**
     * 滑动窗口失败次数限流桶（支持并发原子预占槽位，仅在成功或非目标错误时释放本次预占槽位，绝不清空历史失败记录）。
     */
    public static final class SlidingFailureBucket {
        private final Clock clock;
        private final long windowMs;
        private final int maxEntries;
        private final LinkedHashMap<String, List<AttemptSlot>> buckets = new LinkedHashMap<>(128, 0.75f, true);

        private static final class AttemptSlot {
            final long timestampMs;

            AttemptSlot(long timestampMs) {
                this.timestampMs = timestampMs;
            }
        }

        public interface Permit {
            void release();
        }

        public SlidingFailureBucket(Clock clock, long windowMs) {
            this(clock, windowMs, DEFAULT_MAX_ENTRIES);
        }

        public SlidingFailureBucket(Clock clock, long windowMs, int maxEntries) {
            if (windowMs < 1L || maxEntries < 1) {
                throw new IllegalArgumentException("Invalid sliding bucket parameters");
            }
            this.clock = clock;
            this.windowMs = windowMs;
            this.maxEntries = maxEntries;
        }

        public synchronized Permit reserve(String rawKey, int maxFailures) {
            String key = boundedKey(rawKey);
            long nowMs = clock.instant().toEpochMilli();
            List<AttemptSlot> list = buckets.get(key);
            if (list != null) {
                list.removeIf(slot -> nowMs - slot.timestampMs >= windowMs);
                if (list.size() >= maxFailures) {
                    throw new BusinessException(CommonErrorCode.RATE_LIMITED);
                }
            } else {
                if (maxFailures <= 0) {
                    throw new BusinessException(CommonErrorCode.RATE_LIMITED);
                }
                evictIfNeeded(nowMs);
                list = new ArrayList<>(Math.min(maxFailures, 8));
                buckets.put(key, list);
            }
            var slot = new AttemptSlot(nowMs);
            list.add(slot);
            return () -> releaseSlot(key, slot);
        }

        private synchronized void releaseSlot(String key, AttemptSlot slot) {
            List<AttemptSlot> list = buckets.get(key);
            if (list == null) {
                return;
            }
            list.remove(slot);
            long nowMs = clock.instant().toEpochMilli();
            list.removeIf(s -> nowMs - s.timestampMs >= windowMs);
            if (list.isEmpty()) {
                buckets.remove(key);
            }
        }

        private void evictIfNeeded(long nowMs) {
            if (buckets.size() < maxEntries) {
                return;
            }
            buckets.entrySet().removeIf(e -> {
                e.getValue().removeIf(slot -> nowMs - slot.timestampMs >= windowMs);
                return e.getValue().isEmpty();
            });
            var it = buckets.keySet().iterator();
            while (buckets.size() >= maxEntries && it.hasNext()) {
                it.next();
                it.remove();
            }
        }
    }
}
