package com.yifulu.market.trigger.http;

import com.yifulu.market.cases.operations.EvidenceCases;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Locale;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

/** 受控凭证与公开媒体响应渲染器：外部对象存储模式输出 302 CDN/预签名重定向（零堆字节读取），本地模式回退受控二进制流。 */
final class EvidenceResponseRenderer {
    private EvidenceResponseRenderer() {
    }

    static ResponseEntity<byte[]> render(
            EvidenceCases.EvidenceAccess access, String cacheControl, boolean pdfAttachment) {
        if (access instanceof EvidenceCases.EvidenceAccess.PublicRedirect redirect) {
            return ResponseEntity.status(HttpStatus.FOUND)
                    .header(HttpHeaders.LOCATION, redirect.url())
                    .header(HttpHeaders.CACHE_CONTROL, cacheControl)
                    .header("X-Content-Type-Options", "nosniff")
                    .build();
        }
        if (access instanceof EvidenceCases.EvidenceAccess.PresignedRedirect redirect) {
            return ResponseEntity.status(HttpStatus.FOUND)
                    .header(HttpHeaders.LOCATION, redirect.url())
                    .header(HttpHeaders.CACHE_CONTROL, cacheControl)
                    .header("X-Content-Type-Options", "nosniff")
                    .build();
        }
        var local = (EvidenceCases.EvidenceAccess.LocalBinary) access;
        var evidence = local.evidence();
        var builder = ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(evidence.mediaType()))
                .header(HttpHeaders.CACHE_CONTROL, cacheControl)
                .header("X-Content-Type-Options", "nosniff");
        if (pdfAttachment && "application/pdf".equals(evidence.mediaType())) {
            builder.header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + evidence.id() + ".pdf\"");
        }
        return builder.body(local.bytes());
    }

    static boolean acceptsWebp(HttpServletRequest request) {
        String accept = request == null ? null : request.getHeader(HttpHeaders.ACCEPT);
        return accept != null && accept.toLowerCase(Locale.ROOT).contains("image/webp");
    }
}
