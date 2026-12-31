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
import java.util.Map;

/**
 * 纯 JDK 有界真 LRU 限流器：默认按桶独立加锁，上限 10,000 键且单键长度强制收敛 <= 160 字符，
 * 先清理过期窗口再按访问顺序淘汰最久未用键；配置 {@link RateLimitBackend} 后优先走分布式后端并在后端异常时 Fail-Open 回退至本地桶。
 */
public final class LruRateLimiter {
    public static final int DEFAULT_MAX_ENTRIES = 10_000;
    public static final int MAX_KEY_LENGTH = 160;

    /**
     * 分布式限流后端 SPI（纯 JDK）：返回 {@code false} 或抛出 {@link BusinessException} 表示命中限流，
     * 抛出其他 {@link RuntimeException} 时由调用方 Fail-Open 回退至单机内存桶。
     */
    public interface RateLimitBackend {
        boolean tryAcquireMinuteWindow(
                String bucketNamespace, String boundedKey, long epochMinute, int maxPerMinute);

        SlidingFailureBucket.Permit tryReserveFailureSlot(
                String bucketNamespace, String boundedKey, long nowMs, long windowMs, int maxFailures);
    }

    private static final int MAX_EXPIRED_SCAN_PER_EVICT = 8;

    private final Clock clock;
    private final int maxEntries;
    private final String namespace;
    private final RateLimitBackend backend;
    private final LinkedHashMap<String, Window> entries;

    private static final class Window {
        long minute;
        int count;

        Window(long minute, int count) {
            this.minute = minute;
            this.count = count;
        }
    }

    public LruRateLimiter(Clock clock) {
        this(clock, DEFAULT_MAX_ENTRIES, null, null);
    }

    public LruRateLimiter(Clock clock, int maxEntries) {
        this(clock, maxEntries, null, null);
    }

    public LruRateLimiter(Clock clock, int maxEntries, String namespace, RateLimitBackend backend) {
        if (maxEntries < 1) {
            throw new IllegalArgumentException("maxEntries must be >= 1");
        }
        if (backend != null && (namespace == null || namespace.isBlank())) {
            throw new IllegalArgumentException("namespace must not be blank when backend is configured");
        }
        this.clock = clock;
        this.maxEntries = maxEntries;
        this.namespace = namespace;
        this.backend = backend;
        this.entries = new LinkedHashMap<>(Math.min(128, maxEntries), 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, Window> eldest) {
                return size() > LruRateLimiter.this.maxEntries;
            }
        };
    }

    public void acquire(String rawKey, int maxPerMinute) {
        String key = boundedKey(rawKey);
        long minute = clock.instant().getEpochSecond() / 60L;
        if (backend != null) {
            try {
                boolean allowed = backend.tryAcquireMinuteWindow(namespace, key, minute, maxPerMinute);
                if (!allowed) {
                    throw new BusinessException(CommonErrorCode.RATE_LIMITED);
                }
                return;
            } catch (BusinessException limited) {
                throw limited;
            } catch (RuntimeException unavailable) {
                // Fail-Open: 分布式后端异常时无缝回退至进程内有界 LRU 桶
            }
        }
        acquireLocal(key, minute, maxPerMinute);
    }

    private synchronized void acquireLocal(String key, long minute, int maxPerMinute) {
        Window existing = entries.get(key);
        if (existing != null) {
            if (existing.minute == minute) {
                existing.count++;
            } else {
                existing.minute = minute;
                existing.count = 1;
            }
            if (existing.count > maxPerMinute) {
                throw new BusinessException(CommonErrorCode.RATE_LIMITED);
            }
            return;
        }
        evictExpiredHeadIfFull(minute);
        entries.put(key, new Window(minute, 1));
        if (1 > maxPerMinute) {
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

    private void evictExpiredHeadIfFull(long currentMinute) {
        if (entries.size() < maxEntries) {
            return;
        }
        var it = entries.entrySet().iterator();
        int scanned = 0;
        while (it.hasNext() && scanned < MAX_EXPIRED_SCAN_PER_EVICT) {
            Map.Entry<String, Window> head = it.next();
            if (head.getValue().minute >= currentMinute) {
                break;
            }
            it.remove();
            scanned++;
        }
    }

    /**
     * 滑动窗口失败次数限流桶（支持并发原子预占槽位，仅在成功或非目标错误时释放本次预占槽位，绝不清空历史失败记录）。
     */
    public static final class SlidingFailureBucket {
        private final Clock clock;
        private final long windowMs;
        private final int maxEntries;
        private final String namespace;
        private final RateLimitBackend backend;
        private final LinkedHashMap<String, List<AttemptSlot>> buckets;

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
            this(clock, windowMs, DEFAULT_MAX_ENTRIES, null, null);
        }

        public SlidingFailureBucket(Clock clock, long windowMs, int maxEntries) {
            this(clock, windowMs, maxEntries, null, null);
        }

        public SlidingFailureBucket(
                Clock clock, long windowMs, int maxEntries, String namespace, RateLimitBackend backend) {
            if (windowMs < 1L || maxEntries < 1) {
                throw new IllegalArgumentException("Invalid sliding bucket parameters");
            }
            if (backend != null && (namespace == null || namespace.isBlank())) {
                throw new IllegalArgumentException("namespace must not be blank when backend is configured");
            }
            this.clock = clock;
            this.windowMs = windowMs;
            this.maxEntries = maxEntries;
            this.namespace = namespace;
            this.backend = backend;
            this.buckets = new LinkedHashMap<>(Math.min(128, maxEntries), 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, List<AttemptSlot>> eldest) {
                    return size() > SlidingFailureBucket.this.maxEntries;
                }
            };
        }

        public Permit reserve(String rawKey, int maxFailures) {
            String key = boundedKey(rawKey);
            long nowMs = clock.instant().toEpochMilli();
            if (backend != null) {
                try {
                    Permit permit = backend.tryReserveFailureSlot(namespace, key, nowMs, windowMs, maxFailures);
                    if (permit != null) {
                        return permit;
                    }
                } catch (BusinessException limited) {
                    throw limited;
                } catch (RuntimeException unavailable) {
                    // Fail-Open: 分布式后端异常时无缝回退至进程内滑动失败窗口
                }
            }
            return reserveLocal(key, nowMs, maxFailures);
        }

        private synchronized Permit reserveLocal(String key, long nowMs, int maxFailures) {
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
                evictExpiredHeadIfFull(nowMs);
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

        private void evictExpiredHeadIfFull(long nowMs) {
            if (buckets.size() < maxEntries) {
                return;
            }
            var it = buckets.entrySet().iterator();
            int scanned = 0;
            while (it.hasNext() && scanned < MAX_EXPIRED_SCAN_PER_EVICT) {
                List<AttemptSlot> slots = it.next().getValue();
                slots.removeIf(slot -> nowMs - slot.timestampMs >= windowMs);
                if (!slots.isEmpty()) {
                    break;
                }
                it.remove();
                scanned++;
            }
        }
    }
}
