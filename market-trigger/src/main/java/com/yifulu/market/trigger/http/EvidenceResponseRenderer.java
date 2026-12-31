package com.yifulu.market.trigger.http;

import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.ObjectByteStream;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.InputStream;
import java.util.Enumeration;
import java.util.Locale;
import java.util.Objects;
import java.util.function.Supplier;
import org.springframework.core.io.AbstractResource;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

/** 受控凭证与公开媒体响应渲染器：外部对象存储模式输出 302 CDN/预签名重定向（零堆字节读取），本地模式流式输出避免整块文件占用堆。 */
final class EvidenceResponseRenderer {
    static final String PUBLIC_MEDIA_CACHE_CONTROL = "public, max-age=300, must-revalidate";

    private EvidenceResponseRenderer() {
    }

    static String strongEtag(Evidence evidence) {
        return strongEtag(evidence, false);
    }

    static String strongEtag(Evidence evidence, boolean webpVariant) {
        Objects.requireNonNull(evidence, "evidence");
        String hash = evidence.sha256();
        String token = (hash == null || hash.isBlank()) ? evidence.id() : hash;
        return webpVariant ? "\"" + token + "-webp\"" : "\"" + token + "\"";
    }

    /** 按 RFC 9110 §13.1.2 弱比较规则匹配 {@code If-None-Match}（支持多值、多头、{@code W/} 前缀与 {@code *}）。 */
    static boolean matchesIfNoneMatch(HttpServletRequest request, String strongEtag) {
        if (request == null || strongEtag == null || strongEtag.isBlank()) {
            return false;
        }
        Enumeration<String> headers = request.getHeaders(HttpHeaders.IF_NONE_MATCH);
        if (headers != null && headers.hasMoreElements()) {
            while (headers.hasMoreElements()) {
                if (headerValueMatchesEtag(headers.nextElement(), strongEtag)) {
                    return true;
                }
            }
            return false;
        }
        return headerValueMatchesEtag(request.getHeader(HttpHeaders.IF_NONE_MATCH), strongEtag);
    }

    static ResponseEntity<Resource> renderNotModified(String etag, String cacheControl) {
        return renderNotModified(etag, cacheControl, false);
    }

    static ResponseEntity<Resource> renderNotModified(String etag, String cacheControl, boolean varyAccept) {
        var builder = ResponseEntity.status(HttpStatus.NOT_MODIFIED)
                .header(HttpHeaders.CACHE_CONTROL, cacheControl)
                .header("X-Content-Type-Options", "nosniff");
        if (etag != null && !etag.isBlank()) {
            builder.header(HttpHeaders.ETAG, etag);
        }
        if (varyAccept) {
            builder.header(HttpHeaders.VARY, HttpHeaders.ACCEPT);
        }
        return builder.build();
    }

    static ResponseEntity<Resource> render(
            EvidenceCases.EvidenceAccess access, String cacheControl, boolean pdfAttachment) {
        return render(access, cacheControl, pdfAttachment, null, false);
    }

    static ResponseEntity<Resource> render(
            EvidenceCases.EvidenceAccess access, String cacheControl, boolean pdfAttachment, String etag) {
        return render(access, cacheControl, pdfAttachment, etag, false);
    }

    static ResponseEntity<Resource> render(
            EvidenceCases.EvidenceAccess access,
            String cacheControl,
            boolean pdfAttachment,
            String etag,
            boolean varyAccept) {
        if (access instanceof EvidenceCases.EvidenceAccess.PublicRedirect redirect) {
            var builder = ResponseEntity.status(HttpStatus.FOUND)
                    .header(HttpHeaders.LOCATION, redirect.url())
                    .header(HttpHeaders.CACHE_CONTROL, cacheControl)
                    .header(HttpHeaders.VARY, HttpHeaders.ACCEPT)
                    .header("X-Content-Type-Options", "nosniff");
            if (etag != null && !etag.isBlank()) {
                builder.header(HttpHeaders.ETAG, etag);
            }
            return builder.build();
        }
        if (access instanceof EvidenceCases.EvidenceAccess.PresignedRedirect redirect) {
            return ResponseEntity.status(HttpStatus.FOUND)
                    .header(HttpHeaders.LOCATION, redirect.url())
                    .header(HttpHeaders.CACHE_CONTROL, cacheControl)
                    .header("X-Content-Type-Options", "nosniff")
                    .build();
        }
        if (access instanceof EvidenceCases.EvidenceAccess.LocalStream stream) {
            return buildLocalResponse(
                    stream.evidence(),
                    cacheControl,
                    pdfAttachment,
                    etag,
                    varyAccept,
                    stream.contentLength(),
                    new EvidenceStreamResource(stream.evidence().id(), stream.contentLength(),
                            stream.streamSupplier()));
        }
        var local = (EvidenceCases.EvidenceAccess.LocalBinary) access;
        return buildLocalResponse(
                local.evidence(),
                cacheControl,
                pdfAttachment,
                etag,
                varyAccept,
                local.bytes().length,
                new ByteArrayResource(local.bytes()));
    }

    private static ResponseEntity<Resource> buildLocalResponse(
            Evidence evidence,
            String cacheControl,
            boolean pdfAttachment,
            String etag,
            boolean varyAccept,
            long contentLength,
            Resource body) {
        var builder = ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(evidence.mediaType()))
                .header(HttpHeaders.CACHE_CONTROL, cacheControl)
                .header("X-Content-Type-Options", "nosniff");
        if (etag != null && !etag.isBlank()) {
            builder.header(HttpHeaders.ETAG, etag);
        }
        if (varyAccept) {
            builder.header(HttpHeaders.VARY, HttpHeaders.ACCEPT);
        }
        if (contentLength >= 0L) {
            builder.contentLength(contentLength);
        }
        if (pdfAttachment && "application/pdf".equals(evidence.mediaType())) {
            builder.header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + evidence.id() + ".pdf\"");
        }
        return builder.body(body);
    }

    static boolean acceptsWebp(HttpServletRequest request) {
        String accept = request == null ? null : request.getHeader(HttpHeaders.ACCEPT);
        return accept != null && accept.toLowerCase(Locale.ROOT).contains("image/webp");
    }

    private static boolean headerValueMatchesEtag(String headerValue, String strongEtag) {
        if (headerValue == null || headerValue.isBlank()) {
            return false;
        }
        int len = headerValue.length();
        int i = 0;
        while (i < len) {
            while (i < len && (headerValue.charAt(i) == ',' || Character.isWhitespace(headerValue.charAt(i)))) {
                i++;
            }
            if (i >= len) {
                break;
            }
            if (headerValue.charAt(i) == '*') {
                int next = i + 1;
                while (next < len && Character.isWhitespace(headerValue.charAt(next))) {
                    next++;
                }
                if (next >= len || headerValue.charAt(next) == ',') {
                    return true;
                }
            }
            int tokenStart = i;
            if (i + 1 < len && headerValue.charAt(i) == 'W' && headerValue.charAt(i + 1) == '/') {
                tokenStart = i + 2;
                i = tokenStart;
            }
            if (i < len && headerValue.charAt(i) == '"') {
                int closeQuote = headerValue.indexOf('"', i + 1);
                if (closeQuote < 0) {
                    return false;
                }
                String opaqueTag = headerValue.substring(tokenStart, closeQuote + 1);
                if (strongEtag.equals(opaqueTag)) {
                    return true;
                }
                i = closeQuote + 1;
            } else {
                int comma = headerValue.indexOf(',', i);
                i = comma < 0 ? len : comma + 1;
            }
        }
        return false;
    }

    private static final class EvidenceStreamResource extends AbstractResource {
        private final String evidenceId;
        private final long contentLength;
        private final Supplier<ObjectByteStream> streamSupplier;

        private EvidenceStreamResource(
                String evidenceId, long contentLength, Supplier<ObjectByteStream> streamSupplier) {
            this.evidenceId = evidenceId;
            this.contentLength = contentLength;
            this.streamSupplier = Objects.requireNonNull(streamSupplier, "streamSupplier");
        }

        @Override
        public String getDescription() {
            return "evidence[" + evidenceId + "]";
        }

        @Override
        public boolean exists() {
            return true;
        }

        @Override
        public long contentLength() {
            return contentLength;
        }

        @Override
        public InputStream getInputStream() {
            ObjectByteStream delegate = Objects.requireNonNull(streamSupplier.get(), "objectByteStream");
            return new InputStream() {
                private final byte[] singleByte = new byte[1];
                private boolean closed;

                @Override
                public int read() throws IOException {
                    int n = read(singleByte, 0, 1);
                    return n < 0 ? -1 : (singleByte[0] & 0xFF);
                }

                @Override
                public int read(byte[] b, int off, int len) throws IOException {
                    if (closed) {
                        throw new IOException("Stream closed");
                    }
                    try {
                        return delegate.read(b, off, len);
                    } catch (RuntimeException ex) {
                        throw new IOException("Failed to read evidence stream", ex);
                    }
                }

                @Override
                public void close() throws IOException {
                    if (!closed) {
                        closed = true;
                        try {
                            delegate.close();
                        } catch (RuntimeException ex) {
                            throw new IOException("Failed to close evidence stream", ex);
                        }
                    }
                }
            };
        }
    }
}
