package com.yifulu.market.trigger;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.TxOutcome;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.http.BoundedHttpServletRequestWrapper;
import com.yifulu.market.trigger.http.RequestContext;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletInputStream;
import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class BoundedHttpServletRequestWrapperTest {

    @Test
    void supportsReentrantStreamAndReaderWithUtf8FidelityWithoutTouchingUnderlyingStream() throws IOException {
        AtomicInteger underlyingStreamReads = new AtomicInteger();
        MockHttpServletRequest rawRequest = new MockHttpServletRequest("POST", "/api/commands/order.place") {
            @Override
            public ServletInputStream getInputStream() {
                underlyingStreamReads.incrementAndGet();
                throw new AssertionError("Underlying servlet InputStream must never be read again");
            }
        };

        String payload = "{\"note\":\"清仓尾货·多字节UTF-8测试✅🚀\",\"qty\":42}";
        byte[] originalBytes = payload.getBytes(StandardCharsets.UTF_8);
        byte[] mutableCopy = originalBytes.clone();

        var wrapper = new BoundedHttpServletRequestWrapper(rawRequest, mutableCopy);
        // 修改外部数组不得污染内部缓冲区
        mutableCopy[0] = 'X';

        assertEquals(originalBytes.length, wrapper.getContentLength());
        assertEquals(originalBytes.length, wrapper.getContentLengthLong());
        assertEquals(StandardCharsets.UTF_8.name(), wrapper.getCharacterEncoding());
        assertArrayEquals(originalBytes, wrapper.bodyBytes());
        assertEquals(payload, wrapper.bodyUtf8());

        // 多次重入 getInputStream() 均完整返回相同 UTF-8 字节
        ServletInputStream stream1 = wrapper.getInputStream();
        assertTrue(stream1.isReady());
        assertFalse(stream1.isFinished());
        assertEquals(originalBytes.length, stream1.available());
        byte[] read1 = stream1.readAllBytes();
        assertTrue(stream1.isFinished());
        assertEquals(-1, stream1.read());
        assertArrayEquals(originalBytes, read1);

        ServletInputStream stream2 = wrapper.getInputStream();
        assertArrayEquals(originalBytes, stream2.readAllBytes());

        // getReader() 严格按 UTF-8 保真解码中文与 Emoji
        try (BufferedReader reader = wrapper.getReader()) {
            assertEquals(payload, reader.readLine());
        }

        // 零次触碰底层请求输入流
        assertEquals(0, underlyingStreamReads.get());

        assertThrows(UnsupportedOperationException.class, () -> wrapper.getInputStream().setReadListener(
                new ReadListener() {
                    @Override
                    public void onDataAvailable() {
                    }

                    @Override
                    public void onAllDataRead() {
                    }

                    @Override
                    public void onError(Throwable t) {
                    }
                }));
    }

    @Test
    void handlesEmptyAndNullBodySafelyAndPreservesExplicitCharacterEncoding() throws IOException {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/commands/cart.clear");
        req.setCharacterEncoding("UTF-8");

        var nullWrapper = new BoundedHttpServletRequestWrapper(req, null);
        assertEquals(0, nullWrapper.getContentLength());
        assertEquals(0L, nullWrapper.getContentLengthLong());
        assertEquals("", nullWrapper.bodyUtf8());
        assertEquals("UTF-8", nullWrapper.getCharacterEncoding());

        ServletInputStream emptyStream = nullWrapper.getInputStream();
        assertTrue(emptyStream.isReady());
        assertTrue(emptyStream.isFinished());
        assertEquals(0, emptyStream.available());
        assertEquals(-1, emptyStream.read());
        assertEquals(0, emptyStream.readAllBytes().length);
    }

    @Test
    void requestContextManagesAttributesRequestIdAndBearerExtraction() {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/commands/order.place");
        req.addHeader("X-Request-Id", "req-ctx-valid-001");
        req.addHeader("Authorization", "Bearer tok_abc_123");

        assertEquals("req-ctx-valid-001", RequestContext.resolveOrAssignRequestId(req));
        assertEquals("req-ctx-valid-001", RequestContext.getRequestId(req));

        RequestContext.setClientIp(req, "198.51.100.10");
        assertEquals("198.51.100.10", RequestContext.getClientIp(req));

        assertFalse(RequestContext.isPreflightVerified(req));
        RequestContext.setPreflightVerified(req, true);
        assertTrue(RequestContext.isPreflightVerified(req));

        assertTrue(RequestContext.getActor(req).isEmpty());
        Actor actor = new Actor("u_1");
        RequestContext.setActor(req, actor);
        assertEquals(actor, RequestContext.getActor(req).orElseThrow());

        RequestContext.setCommandOutcome(req, CommandExecutionOutcome.committed(true));
        CommandExecutionOutcome outcome = RequestContext.getCommandOutcome(req);
        assertEquals(TxOutcome.COMMITTED, outcome.txOutcome());
        assertTrue(outcome.replayed());

        assertEquals("tok_abc_123", RequestContext.extractBearerToken(req));

        // 非法或过短 X-Request-Id 自动生成 UUID
        MockHttpServletRequest badIdReq = new MockHttpServletRequest("GET", "/api/me");
        badIdReq.addHeader("X-Request-Id", "bad id!");
        String generated = RequestContext.resolveOrAssignRequestId(badIdReq);
        assertNotEquals("bad id!", generated);
        assertEquals(36, generated.length());

        // 缺少或非 Bearer 凭证抛 UNAUTHORIZED
        BusinessException unauth = assertThrows(
                BusinessException.class, () -> RequestContext.extractBearerToken(badIdReq));
        assertEquals(CommonErrorCode.UNAUTHORIZED.code(), unauth.code());
    }
}
