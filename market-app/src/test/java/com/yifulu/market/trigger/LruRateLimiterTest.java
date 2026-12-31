package com.yifulu.market.trigger;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class LruRateLimiterTest {
    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current;

        MutableClock(Instant initial) {
            this.current = new AtomicReference<>(initial);
        }

        void advance(Duration delta) {
            current.updateAndGet(t -> t.plus(delta));
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }
    }

    @Test
    void fullBucketEvictsLeastRecentlyUsedAndResetsAtMinuteBoundary() {
        var clock = new MutableClock(Instant.parse("2026-12-31T04:00:00Z"));
        var limiter = new LruRateLimiter(clock, 3);

        // Fill capacity with k1, k2, k3 (each count = 1, limit = 2)
        limiter.acquire("k1", 2);
        limiter.acquire("k2", 2);
        limiter.acquire("k3", 2);

        // Touch k1 -> k1 count becomes 2 (at limit), LRU order is now k2 (eldest), k3, k1
        limiter.acquire("k1", 2);

        // Insert k4 -> evicts eldest live entry k2; k1 and k3 remain
        limiter.acquire("k4", 2);

        // k1 was NOT evicted, so its 3rd call in the same minute must be rate-limited
        var limited = assertThrows(BusinessException.class, () -> limiter.acquire("k1", 2));
        assertEquals(CommonErrorCode.RATE_LIMITED, limited.errorCode().orElseThrow());

        // k2 WAS evicted, so it starts fresh with count = 1 and succeeds twice
        assertDoesNotThrow(() -> limiter.acquire("k2", 2));
        assertDoesNotThrow(() -> limiter.acquire("k2", 2));

        // Still inside the same minute (59s elapsed) -> k2 3rd call is rate-limited
        clock.advance(Duration.ofSeconds(59));
        assertThrows(BusinessException.class, () -> limiter.acquire("k2", 2));

        // Cross epoch-minute boundary (+1s = 60s total) -> window resets
        clock.advance(Duration.ofSeconds(1));
        assertDoesNotThrow(() -> limiter.acquire("k2", 2));
        assertDoesNotThrow(() -> limiter.acquire("k2", 2));
        assertThrows(BusinessException.class, () -> limiter.acquire("k2", 2));
    }

    @Test
    void expiredHeadEntriesAreEvictedBeforeLiveEntriesWhenBucketIsFull() {
        var clock = new MutableClock(Instant.parse("2026-12-31T04:10:00Z"));
        var limiter = new LruRateLimiter(clock, 2);

        limiter.acquire("stale-key", 1);
        clock.advance(Duration.ofSeconds(60));
        // live-key is recorded in minute M+1, while stale-key is expired (minute M)
        limiter.acquire("live-key", 1);

        // Inserting fresh-key when full evicts expired stale-key first, preserving live-key
        limiter.acquire("fresh-key", 1);
        assertThrows(BusinessException.class, () -> limiter.acquire("live-key", 1));
    }

    @Test
    void slidingFailureBucketRespectsWindowBoundaryAndMaxEntriesEviction() {
        var clock = new MutableClock(Instant.parse("2026-12-31T04:20:00Z"));
        var bucket = new LruRateLimiter.SlidingFailureBucket(clock, 5_000L, 2);

        var p1 = bucket.reserve("acct-a", 1);
        assertThrows(BusinessException.class, () -> bucket.reserve("acct-a", 1));
        // Releasing a permit frees the reserved slot immediately
        p1.release();
        assertDoesNotThrow(() -> bucket.reserve("acct-a", 1));

        // Still within 5000ms window (4999ms) -> rejected
        clock.advance(Duration.ofMillis(4_999));
        assertThrows(BusinessException.class, () -> bucket.reserve("acct-a", 1));

        // At exact window boundary (5000ms) -> expired and allowed again
        clock.advance(Duration.ofMillis(1));
        assertDoesNotThrow(() -> bucket.reserve("acct-a", 1));

        // Max entries = 2: insert acct-b and acct-c -> eldest acct-a is evicted
        bucket.reserve("acct-b", 1);
        bucket.reserve("acct-c", 1);
        assertDoesNotThrow(() -> bucket.reserve("acct-a", 1));
    }
}
