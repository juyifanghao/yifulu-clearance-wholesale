package com.yifulu.market.trigger.http;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.payment.ReconciliationCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.TrustedProxyResolver;
import com.yifulu.market.types.Codec;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class ApiRequestPreflightBehaviorTest {
    private static final String TEST_SECRET = "preflight-behavior-test-secret-0123456789abcdef";
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-12-31T04:00:00Z"), ZoneOffset.UTC);

    @Test
    void preflight429And401RejectionsReuseCachedWireCodecEncodeTo() throws Exception {
        var countingCodec = new CountingCodec(new StrictJacksonJsonCodec());
        try (var db = new MemoryUnitOfWork()) {
            var support = new CaseSupport(
                    db, countingCodec, new SecurityAdapter(TEST_SECRET), FIXED_CLOCK, Settings.local());
            var identity = new IdentityCases(support, code -> "wx_" + code, new AuthorizationCases(support));
            var reconciliation = new ReconciliationCases(support);
            var rateLimiters = new ApiRateLimiters(FIXED_CLOCK);
            var proxyResolver = new TrustedProxyResolver("127.0.0.1/32");

            var filter = new ApiRequestPreflightFilter(support, identity, reconciliation, rateLimiters, proxyResolver);
            var converter = new StrictRecordJsonHttpMessageConverter(countingCodec);
            assertSame(
                    StrictRecordJsonHttpMessageConverter.wireCodecFor(countingCodec),
                    StrictRecordJsonHttpMessageConverter.wireCodecFor(countingCodec),
                    "wireCodecFor must reuse cached wire codec per base Codec instance");
            assertEquals(1, countingCodec.omittingCalls.get(),
                    "Both filter and converter must share one omittingNullFieldsFor(wireCodec) instance");
            assertTrue(converter != null);

            FilterChain okChain = (req, res) -> ((MockHttpServletResponse) res).setStatus(200);

            // 1. 401 preflight rejection on upload route without Bearer token
            var unauthReq = new MockHttpServletRequest("POST", "/api/evidence/upload");
            unauthReq.setRemoteAddr("127.0.0.1");
            var unauthRes = new MockHttpServletResponse();
            filter.doFilter(unauthReq, unauthRes, okChain);
            assertEquals(401, unauthRes.getStatus());
            assertEquals("close", unauthRes.getHeader(HttpHeaders.CONNECTION));
            assertEquals("no-store", unauthRes.getHeader(HttpHeaders.CACHE_CONTROL));
            assertTrue(unauthRes.getContentAsString(StandardCharsets.UTF_8).contains("\"code\":\"UNAUTHORIZED\""));
            assertEquals(1, countingCodec.encodeToCalls.get(),
                    "401 preflight rejection must write via wireCodec.encodeTo");

            // 2. 429 preflight rejection after exhausting auth IP limit (60 req/min)
            String attackerIp = "198.51.100.77";
            for (int i = 0; i < 60; i++) {
                var req = new MockHttpServletRequest("POST", "/api/auth/login");
                req.setRemoteAddr("127.0.0.1");
                req.addHeader("X-Forwarded-For", attackerIp);
                req.setContent("{\"login\":\"a\",\"password\":\"b\"}".getBytes(StandardCharsets.UTF_8));
                var res = new MockHttpServletResponse();
                filter.doFilter(req, res, okChain);
                assertEquals(200, res.getStatus());
            }
            var limitedReq = new MockHttpServletRequest("POST", "/api/auth/login");
            limitedReq.setRemoteAddr("127.0.0.1");
            limitedReq.addHeader("X-Forwarded-For", attackerIp);
            var limitedRes = new MockHttpServletResponse();
            filter.doFilter(limitedReq, limitedRes, okChain);
            assertEquals(429, limitedRes.getStatus());
            assertEquals("close", limitedRes.getHeader(HttpHeaders.CONNECTION));
            assertEquals("no-store", limitedRes.getHeader(HttpHeaders.CACHE_CONTROL));
            assertTrue(limitedRes.getContentAsString(StandardCharsets.UTF_8).contains("\"code\":\"RATE_LIMITED\""));
            assertEquals(2, countingCodec.encodeToCalls.get(),
                    "429 preflight rejection must write via wireCodec.encodeTo");
        }
    }

    @Test
    void bodylessGetAndHeadSkipStreamReadWhileBodiedGetDoesNot() throws Exception {
        try (var db = new MemoryUnitOfWork()) {
            var support = new CaseSupport(
                    db,
                    new StrictJacksonJsonCodec(),
                    new SecurityAdapter(TEST_SECRET),
                    FIXED_CLOCK,
                    Settings.local());
            var identity = new IdentityCases(support, code -> "wx_" + code, new AuthorizationCases(support));
            var reconciliation = new ReconciliationCases(support);
            var filter = new ApiRequestPreflightFilter(
                    support, identity, reconciliation, new ApiRateLimiters(FIXED_CLOCK), new TrustedProxyResolver(""));

            // 1. Bodyless GET and HEAD must never touch getInputStream() and must pass original request downstream
            for (String method : new String[]{"GET", "HEAD"}) {
                var streamTouches = new AtomicInteger();
                var captured = new AtomicReference<HttpServletRequest>();
                var req = new MockHttpServletRequest(method, "/api/catalog") {
                    @Override
                    public ServletInputStream getInputStream() {
                        streamTouches.incrementAndGet();
                        throw new AssertionError("Bodyless " + method + " must skip getInputStream()");
                    }
                };
                var res = new MockHttpServletResponse();
                filter.doFilter(req, res, (downstream, response) -> {
                    captured.set((HttpServletRequest) downstream);
                    ((MockHttpServletResponse) response).setStatus(200);
                });
                assertEquals(200, res.getStatus());
                assertEquals(0, streamTouches.get(), "Bodyless " + method + " must not read stream");
                assertSame(req, captured.get(), "Bodyless " + method + " should bypass request wrapper");
            }

            // 2. GET with positive Content-Length must NOT skip stream read and must wrap request
            var bodiedTouches = new AtomicInteger();
            var bodiedCaptured = new AtomicReference<HttpServletRequest>();
            byte[] payload = "{}".getBytes(StandardCharsets.UTF_8);
            var bodiedGet = new MockHttpServletRequest("GET", "/api/catalog") {
                @Override
                public ServletInputStream getInputStream() {
                    bodiedTouches.incrementAndGet();
                    return super.getInputStream();
                }
            };
            bodiedGet.setContent(payload);
            bodiedGet.addHeader(HttpHeaders.CONTENT_LENGTH, String.valueOf(payload.length));
            var bodiedRes = new MockHttpServletResponse();
            filter.doFilter(bodiedGet, bodiedRes, (downstream, response) -> {
                bodiedCaptured.set((HttpServletRequest) downstream);
                ((MockHttpServletResponse) response).setStatus(200);
            });
            assertEquals(200, bodiedRes.getStatus());
            assertEquals(1, bodiedTouches.get(), "GET with Content-Length > 0 must read stream");
            assertInstanceOf(BoundedHttpServletRequestWrapper.class, bodiedCaptured.get());

            // 3. GET with Transfer-Encoding: chunked must NOT skip stream read
            var chunkedTouches = new AtomicInteger();
            var chunkedCaptured = new AtomicReference<HttpServletRequest>();
            var chunkedGet = new MockHttpServletRequest("GET", "/api/catalog") {
                @Override
                public ServletInputStream getInputStream() {
                    chunkedTouches.incrementAndGet();
                    return super.getInputStream();
                }
            };
            chunkedGet.setContent(payload);
            chunkedGet.addHeader(HttpHeaders.TRANSFER_ENCODING, "chunked");
            var chunkedRes = new MockHttpServletResponse();
            filter.doFilter(chunkedGet, chunkedRes, (downstream, response) -> {
                chunkedCaptured.set((HttpServletRequest) downstream);
                ((MockHttpServletResponse) response).setStatus(200);
            });
            assertEquals(200, chunkedRes.getStatus());
            assertEquals(1, chunkedTouches.get(), "GET with Transfer-Encoding must read stream");
            assertInstanceOf(BoundedHttpServletRequestWrapper.class, chunkedCaptured.get());
        }
    }

    private static final class CountingCodec implements Codec {
        private final Codec delegate;
        final AtomicInteger omittingCalls = new AtomicInteger();
        final AtomicInteger encodeToCalls = new AtomicInteger();

        CountingCodec(Codec delegate) {
            this.delegate = delegate;
        }

        @Override
        public String encode(Object value) {
            return delegate.encode(value);
        }

        @Override
        public void encodeTo(Object value, OutputStream out) throws IOException {
            encodeToCalls.incrementAndGet();
            delegate.encodeTo(value, out);
        }

        @Override
        public <T> T decode(String json, Class<T> type) {
            return delegate.decode(json, type);
        }

        @Override
        public Object parse(String json) {
            return delegate.parse(json);
        }

        @Override
        public <T> T convert(Object value, Class<T> type) {
            return delegate.convert(value, type);
        }

        @Override
        public Codec omittingNullFieldsFor(Class<?>... types) {
            omittingCalls.incrementAndGet();
            Codec view = delegate.omittingNullFieldsFor(types);
            return new Codec() {
                @Override
                public String encode(Object value) {
                    return view.encode(value);
                }

                @Override
                public void encodeTo(Object value, OutputStream out) throws IOException {
                    encodeToCalls.incrementAndGet();
                    view.encodeTo(value, out);
                }

                @Override
                public <T> T decode(String json, Class<T> type) {
                    return view.decode(json, type);
                }

                @Override
                public Object parse(String json) {
                    return view.parse(json);
                }

                @Override
                public <T> T convert(Object value, Class<T> type) {
                    return view.convert(value, type);
                }
            };
        }
    }
}
