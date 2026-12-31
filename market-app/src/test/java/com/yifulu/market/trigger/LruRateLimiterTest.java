package com.yifulu.market.trigger;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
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
    void boundedCachePreservesHotRateLimitedKeysEvictsColdKeysAndRefillsDeterministically() {
        var clock = new MutableClock(Instant.parse("2026-12-31T04:00:00Z"));
        var limiter = new LruRateLimiter(clock, 3);

        // Fill capacity = 3 with cold-key (1 hit) and hot keys k1, k2 (touched twice -> at limit = 2)
        limiter.acquire("cold-key", 2);
        limiter.acquire("k1", 2);
        limiter.acquire("k2", 2);
        limiter.acquire("k1", 2);
        limiter.acquire("k2", 2);

        // Insert and heat k3 -> bounded size stays <= 3, cold-key is evicted while hot k1 & k2 stay protected
        limiter.acquire("k3", 2);
        limiter.acquire("k3", 2);
        assertTrue(limiter.estimatedSizeForTest() <= 3, "Bounded cache size must never exceed maxEntries");

        var limited = assertThrows(BusinessException.class, () -> limiter.acquire("k1", 2));
        assertEquals(CommonErrorCode.RATE_LIMITED, limited.errorCode().orElseThrow());
        assertThrows(BusinessException.class, () -> limiter.acquire("k2", 2));

        // cold-key WAS evicted, so it starts fresh with full capacity = 2
        assertDoesNotThrow(() -> limiter.acquire("cold-key", 2));
        assertDoesNotThrow(() -> limiter.acquire("cold-key", 2));
        assertThrows(BusinessException.class, () -> limiter.acquire("cold-key", 2));

        // Greedy refill (2 tokens / 60s = 1 token / 30s): at +29s still 0 tokens, at +30s exactly 1 token
        clock.advance(Duration.ofSeconds(29));
        assertThrows(BusinessException.class, () -> limiter.acquire("cold-key", 2));
        clock.advance(Duration.ofSeconds(1));
        assertDoesNotThrow(() -> limiter.acquire("cold-key", 2));
        assertThrows(BusinessException.class, () -> limiter.acquire("cold-key", 2));

        // After a full 60s idle interval, full capacity (2 tokens) is restored
        clock.advance(Duration.ofSeconds(60));
        assertDoesNotThrow(() -> limiter.acquire("cold-key", 2));
        assertDoesNotThrow(() -> limiter.acquire("cold-key", 2));
        assertThrows(BusinessException.class, () -> limiter.acquire("cold-key", 2));
    }

    @Test
    void greedyRefillPreventsDoubleBurstAcrossMinuteBoundary() {
        // Start at 00:59 (1 second before epoch-minute rollover)
        var clock = new MutableClock(Instant.parse("2026-12-31T04:00:59Z"));
        var limiter = new LruRateLimiter(clock, 16);

        // Exhaust all 10 tokens at 00:59 (greedy refill rate = 1 token every 6 seconds)
        for (int i = 0; i < 10; i++) {
            limiter.acquire("burst-ip", 10);
        }
        assertThrows(BusinessException.class, () -> limiter.acquire("burst-ip", 10));

        // Cross minute boundary 00:59 -> 01:00 (+1s): fixed-window bug would allow 10 more (2x burst),
        // whereas Bucket4j greedy token bucket still has 0 tokens (< 6s elapsed) and MUST reject!
        clock.advance(Duration.ofSeconds(1));
        var boundaryRejected = assertThrows(BusinessException.class, () -> limiter.acquire("burst-ip", 10));
        assertEquals(CommonErrorCode.RATE_LIMITED, boundaryRejected.errorCode().orElseThrow());

        // Still 0 tokens at 01:04 (+5s since exhaustion)
        clock.advance(Duration.ofSeconds(4));
        assertThrows(BusinessException.class, () -> limiter.acquire("burst-ip", 10));

        // At 01:05 (+6s since exhaustion), exactly 1 token is greedily refilled (not 10!)
        clock.advance(Duration.ofSeconds(1));
        assertDoesNotThrow(() -> limiter.acquire("burst-ip", 10));
        assertThrows(BusinessException.class, () -> limiter.acquire("burst-ip", 10));
    }

    @Test
    void expiredHeadEntriesAreEvictedBeforeLiveEntriesWhenBucketIsFull() {
        var clock = new MutableClock(Instant.parse("2026-12-31T04:10:00Z"));
        var limiter = new LruRateLimiter(clock, 2);

        limiter.acquire("stale-key", 1);
        clock.advance(Duration.ofSeconds(60));
        // live-key is recorded at +60s, while stale-key has reached 60s idle expiration
        limiter.acquire("live-key", 1);

        // Inserting fresh-key when full evicts expired stale-key first, preserving live-key
        limiter.acquire("fresh-key", 1);
        assertThrows(BusinessException.class, () -> limiter.acquire("live-key", 1));
    }

    @Test
    void handlesDynamicQuotaChangesNonPositiveLimitsAndBoundsOverlongKeys() {
        var clock = new MutableClock(Instant.parse("2026-12-31T04:15:00Z"));
        var limiter = new LruRateLimiter(clock, 8);

        assertThrows(BusinessException.class, () -> limiter.acquire("zero-limit", 0));
        assertThrows(BusinessException.class, () -> limiter.acquire("negative-limit", -3));

        limiter.acquire("dynamic-key", 4);
        limiter.acquire("dynamic-key", 4);
        // Reconfiguring same key to maxPerMinute = 1 rebuilds bucket with capacity = 1
        assertDoesNotThrow(() -> limiter.acquire("dynamic-key", 1));
        assertThrows(BusinessException.class, () -> limiter.acquire("dynamic-key", 1));

        String overlongKey = "ip-prefix-" + "x".repeat(400);
        limiter.acquire(overlongKey, 2);
        assertTrue(
                limiter.maxStoredKeyLengthForTest() <= LruRateLimiter.MAX_KEY_LENGTH,
                "Stored key length must be bounded <= " + LruRateLimiter.MAX_KEY_LENGTH);
    }

    @Test
    void slidingFailureBucketRespectsWindowBoundaryReleaseSemanticsAndBoundedEviction() {
        var clock = new MutableClock(Instant.parse("2026-12-31T04:20:00Z"));
        var bucket = new LruRateLimiter.SlidingFailureBucket(clock, 5_000L, 2);

        assertThrows(BusinessException.class, () -> bucket.reserve("acct-zero", 0));

        var p1 = bucket.reserve("acct-a", 1);
        assertThrows(BusinessException.class, () -> bucket.reserve("acct-a", 1));
        // Releasing a permit frees ONLY that reserved slot immediately (and double-release is idempotent)
        p1.release();
        p1.release();
        assertDoesNotThrow(() -> bucket.reserve("acct-a", 1));

        // Historical failure must NOT be cleared when a later attempt succeeds and releases its own permit
        var retainedFailure = bucket.reserve("acct-history", 2);
        assertTrue(retainedFailure != null);
        var transientSuccess = bucket.reserve("acct-history", 2);
        transientSuccess.release();
        bucket.reserve("acct-history", 2);
        assertThrows(BusinessException.class, () -> bucket.reserve("acct-history", 2));

        // Verify exact millisecond window boundary (4999ms rejected, 5000ms expired & allowed)
        var boundaryBucket = new LruRateLimiter.SlidingFailureBucket(clock, 5_000L, 2);
        boundaryBucket.reserve("window-acct", 1);
        clock.advance(Duration.ofMillis(4_999));
        assertThrows(BusinessException.class, () -> boundaryBucket.reserve("window-acct", 1));
        clock.advance(Duration.ofMillis(1));
        assertDoesNotThrow(() -> boundaryBucket.reserve("window-acct", 1));

        // Verify maxEntries = 2 bounded eviction: 1-hit cold-acct is evicted when hotter accounts take over,
        // and cache size stays strictly <= 2 even under multi-key churn
        var evictionBucket = new LruRateLimiter.SlidingFailureBucket(clock, 5_000L, 2);
        evictionBucket.reserve("cold-acct", 1);
        evictionBucket.reserve("hot-acct-1", 3);
        evictionBucket.reserve("hot-acct-1", 3);
        evictionBucket.reserve("hot-acct-1", 3);
        assertThrows(BusinessException.class, () -> evictionBucket.reserve("hot-acct-1", 3));

        // Repeated failures on hot-acct-2 evict 1-hit cold-acct and lock hot-acct-2 at maxFailures = 2
        evictionBucket.reserve("hot-acct-2", 2);
        evictionBucket.reserve("hot-acct-2", 2);
        assertEquals(2L, evictionBucket.estimatedSizeForTest());
        assertThrows(BusinessException.class, () -> evictionBucket.reserve("hot-acct-1", 3));
        assertThrows(BusinessException.class, () -> evictionBucket.reserve("hot-acct-2", 2));
        assertDoesNotThrow(() -> evictionBucket.reserve("cold-acct", 1));
        assertEquals(2L, evictionBucket.estimatedSizeForTest());
    }

    @Test
    void concurrentAcquireAndSlidingFailureReserveHaveZeroLostUpdates() throws Exception {
        var clock = new MutableClock(Instant.parse("2026-12-31T05:00:00Z"));
        var limiter = new LruRateLimiter(clock, 64);
        var failureBucket = new LruRateLimiter.SlidingFailureBucket(clock, 60_000L, 64);

        int threads = 24;
        int attemptsPerThread = 20;
        int totalAttempts = threads * attemptsPerThread;
        int allowedPerMinute = 35;
        int maxFailures = 18;

        var executor = Executors.newFixedThreadPool(threads);
        try {
            // 1. Concurrent token-bucket acquire on a single contended key: exact 35 pass, exact 445 reject
            var startGate1 = new CountDownLatch(1);
            var passedAcquire = new AtomicInteger();
            var rejectedAcquire = new AtomicInteger();
            List<Future<?>> acquireFutures = new ArrayList<>(threads);
            for (int t = 0; t < threads; t++) {
                acquireFutures.add(executor.submit(() -> {
                    await(startGate1);
                    for (int i = 0; i < attemptsPerThread; i++) {
                        try {
                            limiter.acquire("contended-ip", allowedPerMinute);
                            passedAcquire.incrementAndGet();
                        } catch (BusinessException ex) {
                            assertEquals(CommonErrorCode.RATE_LIMITED.code(), ex.code());
                            rejectedAcquire.incrementAndGet();
                        }
                    }
                }));
            }
            startGate1.countDown();
            for (Future<?> f : acquireFutures) {
                f.get(15, TimeUnit.SECONDS);
            }
            assertEquals(allowedPerMinute, passedAcquire.get(), "Exact capacity tokens must be granted");
            assertEquals(totalAttempts - allowedPerMinute, rejectedAcquire.get());

            // 2. Pre-seed 10 historical failures, then 24 threads x 25 iterations hammer reserve + release:
            //    concurrent releases must NEVER wipe or lose any of the 10 historical failures.
            int historicalFailures = 10;
            for (int i = 0; i < historicalFailures; i++) {
                failureBucket.reserve("contended-account", maxFailures);
            }
            var startGate2 = new CountDownLatch(1);
            var releasedSuccesses = new AtomicInteger();
            var inFlightRejections = new AtomicInteger();
            List<Future<?>> failureFutures = new ArrayList<>(threads);
            for (int t = 0; t < threads; t++) {
                failureFutures.add(executor.submit(() -> {
                    await(startGate2);
                    for (int i = 0; i < 25; i++) {
                        LruRateLimiter.SlidingFailureBucket.Permit permit;
                        try {
                            permit = failureBucket.reserve("contended-account", maxFailures);
                        } catch (BusinessException ex) {
                            assertEquals(CommonErrorCode.RATE_LIMITED.code(), ex.code());
                            inFlightRejections.incrementAndGet();
                            continue;
                        }
                        Thread.yield();
                        permit.release();
                        releasedSuccesses.incrementAndGet();
                    }
                }));
            }
            startGate2.countDown();
            for (Future<?> f : failureFutures) {
                f.get(15, TimeUnit.SECONDS);
            }
            assertEquals(threads * 25, releasedSuccesses.get() + inFlightRejections.get());
            // Exact (maxFailures - historicalFailures) = 8 slots remain available; 9th must reject
            for (int i = 0; i < maxFailures - historicalFailures; i++) {
                assertDoesNotThrow(() -> failureBucket.reserve("contended-account", maxFailures));
            }
            assertThrows(
                    BusinessException.class,
                    () -> failureBucket.reserve("contended-account", maxFailures));

            // 3. Empty/re-insert race stress (0 <-> 4 oscillation): zero leaked or lost slots
            int smallCap = 4;
            var startGate3 = new CountDownLatch(1);
            List<Future<?>> oscillationFutures = new ArrayList<>(threads);
            for (int t = 0; t < threads; t++) {
                oscillationFutures.add(executor.submit(() -> {
                    await(startGate3);
                    for (int i = 0; i < 25; i++) {
                        try {
                            var permit = failureBucket.reserve("oscillating-account", smallCap);
                            permit.release();
                        } catch (BusinessException ex) {
                            assertEquals(CommonErrorCode.RATE_LIMITED.code(), ex.code());
                        }
                    }
                }));
            }
            startGate3.countDown();
            for (Future<?> f : oscillationFutures) {
                f.get(15, TimeUnit.SECONDS);
            }
            for (int i = 0; i < smallCap; i++) {
                assertDoesNotThrow(() -> failureBucket.reserve("oscillating-account", smallCap));
            }
            assertThrows(
                    BusinessException.class,
                    () -> failureBucket.reserve("oscillating-account", smallCap));
        } finally {
            executor.shutdownNow();
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting for concurrency gate");
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(ex);
        }
    }
}
