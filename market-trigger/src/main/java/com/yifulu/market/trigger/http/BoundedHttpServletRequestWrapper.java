package com.yifulu.market.trigger.http;

import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

/**
 * 将预检阶段已读取的有界请求体字节数组封装为可重入的 {@link ServletInputStream} 与 UTF-8 {@link BufferedReader}，
 * 供 Spring MVC {@code @RequestBody} 正常反序列化且绝不触发底层输入流二次读取。
 */
public final class BoundedHttpServletRequestWrapper extends HttpServletRequestWrapper {
    private final byte[] body;

    public BoundedHttpServletRequestWrapper(HttpServletRequest request, byte[] boundedBody) {
        super(request);
        this.body = boundedBody == null ? new byte[0] : boundedBody.clone();
    }

    public byte[] bodyBytes() {
        return body.clone();
    }

    public String bodyUtf8() {
        return new String(body, StandardCharsets.UTF_8);
    }

    @Override
    public int getContentLength() {
        return body.length;
    }

    @Override
    public long getContentLengthLong() {
        return body.length;
    }

    @Override
    public String getCharacterEncoding() {
        String existing = super.getCharacterEncoding();
        return existing != null && !existing.isBlank() ? existing : StandardCharsets.UTF_8.name();
    }

    @Override
    public ServletInputStream getInputStream() {
        return new ByteArrayServletInputStream(body);
    }

    @Override
    public BufferedReader getReader() {
        return new BufferedReader(new InputStreamReader(getInputStream(), StandardCharsets.UTF_8));
    }

    private static final class ByteArrayServletInputStream extends ServletInputStream {
        private final ByteArrayInputStream delegate;

        private ByteArrayServletInputStream(byte[] bytes) {
            this.delegate = new ByteArrayInputStream(bytes);
        }

        @Override
        public int read() {
            return delegate.read();
        }

        @Override
        public int read(byte[] b, int off, int len) {
            return delegate.read(b, off, len);
        }

        @Override
        public int available() {
            return delegate.available();
        }

        @Override
        public boolean isFinished() {
            return delegate.available() == 0;
        }

        @Override
        public boolean isReady() {
            return true;
        }

        @Override
        public void setReadListener(ReadListener readListener) {
            throw new UnsupportedOperationException("Async ReadListener is not supported on bounded body buffer");
        }
    }
}
