package com.yifulu.market.infrastructure.adapter.port.wechat;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager.CachedToken;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager.FailureReason;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager.TokenFetchException;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager.TokenStore;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class WechatAccessTokenManagerTest {
    private static final String APP_ID = "wx_test_singleflight";
    private static final String APP_SECRET = "secret_never_leak_abc123456";

    @Test
    void concurrentColdFetchesCoalesceIntoSingleStableTokenRequest() throws Exception {
        var clock = new MutableClock(Instant.parse("2026-12-23T01:00:00Z"));
        var manager = new WechatAccessTokenManager(clock);
        var codec = new StrictJacksonJsonCodec();
        var tokenCalls = new AtomicInteger();
        var firstRequestArrived = new CountDownLatch(1);
        var releaseFirstRequest = new CountDownLatch(1);

        int threads = 16;
        var startGate = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(threads);
        try {
            List<Future<String>> futures = new ArrayList<>();
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    startGate.await();
                    return manager.getAccessToken(APP_ID, APP_SECRET, codec, (url, body) -> {
                        int call = tokenCalls.incrementAndGet();
                        firstRequestArrived.countDown();
                        try {
                            assertTrue(releaseFirstRequest.await(5, TimeUnit.SECONDS));
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            throw new AssertionError(e);
                        }
                        return new GatewayHttpResponse(200,
                                "{\"access_token\":\"tok_single_" + call + "\",\"expires_in\":7200}");
                    });
                }));
            }
            startGate.countDown();
            assertTrue(firstRequestArrived.await(5, TimeUnit.SECONDS));
            Thread.sleep(60);
            releaseFirstRequest.countDown();

            for (Future<String> future : futures) {
                assertEquals("tok_single_1", future.get(5, TimeUnit.SECONDS));
            }
            assertEquals(1, tokenCalls.get(), "16 concurrent callers must share 1 stable_token fetch");
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void concurrentForceRefreshStormWithSameFailedTokenIssuesSingleRefresh() throws Exception {
        var clock = new MutableClock(Instant.parse("2026-12-23T02:00:00Z"));
        var manager = new WechatAccessTokenManager(clock);
        var codec = new StrictJacksonJsonCodec();
        var forceCalls = new AtomicInteger();

        // Prime cache with tok_old
        String initial = manager.getAccessToken(APP_ID, APP_SECRET, codec,
                (url, body) -> new GatewayHttpResponse(200, "{\"access_token\":\"tok_old\",\"expires_in\":7200}"));
        assertEquals("tok_old", initial);

        int threads = 12;
        var startGate = new CountDownLatch(1);
        var firstRefreshArrived = new CountDownLatch(1);
        var releaseRefresh = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(threads);
        try {
            List<Future<String>> futures = new ArrayList<>();
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    startGate.await();
                    return manager.forceRefreshAccessToken(APP_ID, APP_SECRET, "tok_old", codec, (url, body) -> {
                        @SuppressWarnings("unchecked")
                        var payload = (Map<String, Object>) codec.parse(body);
                        assertEquals(Boolean.TRUE, payload.get("force_refresh"));
                        int n = forceCalls.incrementAndGet();
                        firstRefreshArrived.countDown();
                        try {
                            assertTrue(releaseRefresh.await(5, TimeUnit.SECONDS));
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            throw new AssertionError(e);
                        }
                        return new GatewayHttpResponse(200,
                                "{\"access_token\":\"tok_refreshed_" + n + "\",\"expires_in\":7200}");
                    });
                }));
            }
            startGate.countDown();
            assertTrue(firstRefreshArrived.await(5, TimeUnit.SECONDS));
            Thread.sleep(60);
            releaseRefresh.countDown();

            for (Future<String> future : futures) {
                assertEquals("tok_refreshed_1", future.get(5, TimeUnit.SECONDS));
            }
            assertEquals(1, forceCalls.get(), "Concurrent 40001/42001 callers must execute only 1 force_refresh");
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void refreshesEarlyWithinSkewWindowSupportsCustomStoreAndNeverLeaksSecrets() {
        var clock = new MutableClock(Instant.parse("2026-12-23T03:00:00Z"));
        var storeEvents = Collections.synchronizedList(new ArrayList<String>());
        var backing = new ConcurrentHashMap<String, CachedToken>();
        var customStore = new TokenStore() {
            @Override
            public Optional<CachedToken> get(String cacheKey) {
                assertFalse(cacheKey.contains(APP_SECRET));
                storeEvents.add("get");
                return Optional.ofNullable(backing.get(cacheKey));
            }

            @Override
            public void put(String cacheKey, CachedToken token) {
                assertFalse(cacheKey.contains(APP_SECRET));
                storeEvents.add("put");
                backing.put(cacheKey, token);
            }

            @Override
            public void evict(String cacheKey) {
                storeEvents.add("evict");
                backing.remove(cacheKey);
            }
        };

        var manager = new WechatAccessTokenManager(clock, customStore);
        var codec = new StrictJacksonJsonCodec();
        var calls = new AtomicInteger();

        // expires_in=7200 -> valid until +7200s, early refresh at +7080s
        String t1 = manager.getAccessToken(APP_ID, APP_SECRET, codec, (url, body) -> new GatewayHttpResponse(200,
                "{\"access_token\":\"tok_v" + calls.incrementAndGet() + "\",\"expires_in\":7200}"));
        assertEquals("tok_v1", t1);
        assertEquals(1, calls.get());

        // 1s before refresh skew window -> still cached
        clock.advanceSeconds(7079);
        assertEquals("tok_v1", manager.getAccessToken(APP_ID, APP_SECRET, codec, (url, body) -> {
            throw new AssertionError("Should still hit cache before 120s skew window");
        }));

        // Exactly at refresh skew boundary -> proactively refreshes
        clock.advanceSeconds(1);
        String t2 = manager.getAccessToken(APP_ID, APP_SECRET, codec, (url, body) -> new GatewayHttpResponse(200,
                "{\"access_token\":\"tok_v" + calls.incrementAndGet() + "\",\"expires_in\":7200}"));
        assertEquals("tok_v2", t2);
        assertEquals(2, calls.get());
        assertTrue(storeEvents.contains("put"));

        // Force refresh failure must evict stale entry and never leak secret in exception message
        TokenFetchException ex = assertThrows(TokenFetchException.class, () -> manager.forceRefreshAccessToken(APP_ID,
                APP_SECRET, "tok_v2", codec,
                (url, body) -> new GatewayHttpResponse(200, "{\"errcode\":40013,\"errmsg\":\"invalid appid\"}")));
        assertEquals(FailureReason.TOKEN_ERROR_CODE, ex.reason());
        assertEquals(40013, ex.errCode());
        assertFalse(ex.getMessage().contains(APP_SECRET));
        assertFalse(ex.getMessage().contains("tok_v2"));
        assertTrue(storeEvents.contains("evict"));
    }

    @Test
    void forceRefreshFollowerUpgradesOnceAfterNonForcedStaleLeaderWithoutLooping() throws Exception {
        var clock = new MutableClock(Instant.parse("2026-12-23T04:00:00Z"));
        var manager = new WechatAccessTokenManager(clock);
        var codec = new StrictJacksonJsonCodec();
        var nonForcedArrived = new CountDownLatch(1);
        var releaseNonForced = new CountDownLatch(1);
        var forceFlags = Collections.synchronizedList(new ArrayList<Boolean>());

        var pool = Executors.newFixedThreadPool(2);
        try {
            Future<String> coldCaller = pool
                    .submit(() -> manager.getAccessToken(APP_ID, APP_SECRET, codec, (url, body) -> {
                        @SuppressWarnings("unchecked")
                        var payload = (Map<String, Object>) codec.parse(body);
                        forceFlags.add(Boolean.TRUE.equals(payload.get("force_refresh")));
                        nonForcedArrived.countDown();
                        try {
                            assertTrue(releaseNonForced.await(5, TimeUnit.SECONDS));
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            throw new AssertionError(e);
                        }
                        return new GatewayHttpResponse(200, "{\"access_token\":\"tok_stale\",\"expires_in\":7200}");
                    }));

            assertTrue(nonForcedArrived.await(5, TimeUnit.SECONDS));
            Future<String> forceCaller = pool.submit(
                    () -> manager.forceRefreshAccessToken(APP_ID, APP_SECRET, "tok_stale", codec, (url, body) -> {
                        @SuppressWarnings("unchecked")
                        var payload = (Map<String, Object>) codec.parse(body);
                        forceFlags.add(Boolean.TRUE.equals(payload.get("force_refresh")));
                        return new GatewayHttpResponse(200, "{\"access_token\":\"tok_fresh\",\"expires_in\":7200}");
                    }));

            Thread.sleep(60);
            releaseNonForced.countDown();

            assertEquals("tok_stale", coldCaller.get(5, TimeUnit.SECONDS));
            assertEquals("tok_fresh", forceCaller.get(5, TimeUnit.SECONDS));
            assertEquals(List.of(false, true), forceFlags);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void forceRefreshFollowerNeverReceivesStaleTokenAcrossRepeatedWakeups() throws Exception {
        var codec = new StrictJacksonJsonCodec();
        var pool = Executors.newFixedThreadPool(2);
        try {
            for (int iteration = 0; iteration < 50; iteration++) {
                var clock = new MutableClock(Instant.parse("2026-12-23T04:00:00Z").plusSeconds(iteration));
                var manager = new WechatAccessTokenManager(clock);
                var nonForcedArrived = new CountDownLatch(1);
                var releaseNonForced = new CountDownLatch(1);
                var forceStarted = new CountDownLatch(1);
                var forceThreadRef = new AtomicReference<Thread>();
                var forceFlags = Collections.synchronizedList(new ArrayList<Boolean>());

                Future<String> coldCaller = pool
                        .submit(() -> manager.getAccessToken(APP_ID, APP_SECRET, codec, (url, body) -> {
                            @SuppressWarnings("unchecked")
                            var payload = (Map<String, Object>) codec.parse(body);
                            forceFlags.add(Boolean.TRUE.equals(payload.get("force_refresh")));
                            nonForcedArrived.countDown();
                            try {
                                assertTrue(releaseNonForced.await(5, TimeUnit.SECONDS));
                            } catch (InterruptedException e) {
                                Thread.currentThread().interrupt();
                                throw new AssertionError(e);
                            }
                            return new GatewayHttpResponse(200,
                                    "{\"access_token\":\"tok_stale\",\"expires_in\":7200}");
                        }));

                assertTrue(nonForcedArrived.await(5, TimeUnit.SECONDS));
                Future<String> forceCaller = pool.submit(() -> {
                    forceThreadRef.set(Thread.currentThread());
                    forceStarted.countDown();
                    return manager.forceRefreshAccessToken(APP_ID, APP_SECRET, "tok_stale", codec, (url, body) -> {
                        @SuppressWarnings("unchecked")
                        var payload = (Map<String, Object>) codec.parse(body);
                        forceFlags.add(Boolean.TRUE.equals(payload.get("force_refresh")));
                        return new GatewayHttpResponse(200, "{\"access_token\":\"tok_fresh\",\"expires_in\":7200}");
                    });
                });

                try {
                    assertTrue(forceStarted.await(5, TimeUnit.SECONDS));
                    Thread forceThread = forceThreadRef.get();
                    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                    while (forceThread.getState() != Thread.State.WAITING
                            && !forceCaller.isDone()
                            && System.nanoTime() < deadline) {
                        Thread.onSpinWait();
                    }
                    assertEquals(Thread.State.WAITING, forceThread.getState(),
                            "iteration " + iteration + ": forceRefresh caller must wait on non-forced leader");
                } finally {
                    releaseNonForced.countDown();
                }

                assertEquals("tok_stale", coldCaller.get(5, TimeUnit.SECONDS),
                        "iteration " + iteration + ": non-forced leader must return tok_stale");
                assertEquals("tok_fresh", forceCaller.get(5, TimeUnit.SECONDS),
                        "iteration " + iteration
                                + ": forceRefresh follower must upgrade instead of returning tok_stale");
                assertEquals(List.of(false, true), forceFlags,
                        "iteration " + iteration + ": expected non-forced fetch followed by forced refresh");
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void shippingAndSubscriptionAdaptersShareSingleCachedAndRefreshedToken() {
        var clock = new MutableClock(Instant.parse("2026-12-23T05:00:00Z"));
        var sharedManager = new WechatAccessTokenManager(clock);
        var codec = new StrictJacksonJsonCodec();
        var tokenCalls = new AtomicInteger();
        var lastToken = new AtomicReference<>("tok_shared_1");

        var shipping = new WechatShippingAdapter(
                true, APP_ID, APP_SECRET, codec, clock, sharedManager,
                (method, url, headers, body) -> {
                    if (url.contains("stable_token")) {
                        int n = tokenCalls.incrementAndGet();
                        lastToken.set("tok_shared_" + n);
                        return new GatewayHttpResponse(200,
                                "{\"access_token\":\"" + lastToken.get() + "\",\"expires_in\":7200}");
                    }
                    if (url.endsWith("tok_shared_1")) {
                        return new GatewayHttpResponse(200, "{\"errcode\":40001,\"errmsg\":\"expired\"}");
                    }
                    return new GatewayHttpResponse(200, "{\"errcode\":0,\"errmsg\":\"ok\",\"rid\":\"rid_1\"}");
                });

        var notifier = ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                Map.of(
                        "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "true",
                        "WECHAT_APP_ID", APP_ID,
                        "WECHAT_APP_SECRET", APP_SECRET,
                        "WECHAT_TPL_QUOTATION_ISSUED", "tmpl_real_01"),
                true,
                codec,
                clock,
                DiagnosticLogPort.NOOP,
                sharedManager,
                (url, body) -> {
                    if (url.contains("stable_token")) {
                        int n = tokenCalls.incrementAndGet();
                        return "{\"access_token\":\"tok_shared_" + n + "\",\"expires_in\":7200}";
                    }
                    assertTrue(url.endsWith("tok_shared_2"),
                            "Notifier must reuse token refreshed by shipping adapter, got: " + url);
                    return "{\"errcode\":0,\"errmsg\":\"ok\"}";
                });

        var uploadResult = shipping.upload(new WechatShippingPort.UploadCommand(
                "ord_1", "ship_1", "wx_tx_1", "o_buyer_1",
                1, "SF", "SF1001", "批发商品", "139****2222", true, clock.instant()));
        assertTrue(uploadResult.accepted());
        assertEquals(2, tokenCalls.get(), "1 initial fetch + 1 forced refresh on 40001");

        var notifyResult = notifier.notifyEvent(
                "usr_1", "o_buyer_1", "QUOTATION_ISSUED", "Quotation", "quo_1", Map.of());
        assertTrue(notifyResult.dispatched());
        assertEquals("GATEWAY_DELIVERED", notifyResult.status());
        assertEquals(2, tokenCalls.get(), "Subscription notifier must reuse shared refreshed token");
    }

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant initial) {
            this.current = initial;
        }

        void advanceSeconds(long seconds) {
            this.current = this.current.plusSeconds(seconds);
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
            return current;
        }
    }
}
