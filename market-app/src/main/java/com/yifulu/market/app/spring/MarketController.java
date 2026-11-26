package com.yifulu.market.app.spring;
import com.yifulu.market.app.*;
import com.yifulu.market.api.Transport.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.*;
@RestController
public class MarketController {
    private final RuntimeWiring runtime;
    public MarketController(RuntimeWiring runtime) {
        this.runtime = runtime;
    }
    private static final int DEFAULT_MAX_BODY_BYTES = 262_144;
    private static final int UPLOAD_MAX_BODY_BYTES = 4_000_000;
    @RequestMapping("/api/**")
    public ResponseEntity<byte[]> handle(HttpServletRequest servlet) throws IOException {
        String auth = servlet.getHeader("Authorization");
        boolean isAuthorizedUpload = "POST".equalsIgnoreCase(servlet.getMethod())
                && "/api/commands/evidence.upload".equals(servlet.getRequestURI())
                && auth != null
                && auth.startsWith("Bearer ");
        int maxBytes = isAuthorizedUpload ? UPLOAD_MAX_BODY_BYTES : DEFAULT_MAX_BODY_BYTES;
        byte[] body = servlet.getInputStream().readNBytes(maxBytes + 1);
        if (body.length > maxBytes)
            return ResponseEntity.status(413).build();
        Map<String, String> query;
        try {
            query = LocalServer.query(servlet.getQueryString());
        } catch (IllegalArgumentException e) {
            String rid = UUID.randomUUID().toString();
            byte[] err = ("{\"requestId\":\"" + rid
                    + "\",\"code\":\"INVALID_REQUEST\",\"message\":\"INVALID_REQUEST\"}")
                    .getBytes(StandardCharsets.UTF_8);
            return ResponseEntity.status(400)
                    .header("X-Request-Id", rid)
                    .contentType(MediaType.parseMediaType("application/json; charset=utf-8"))
                    .body(err);
        }
        var headers = new TreeMap<String, String>();
        var names = servlet.getHeaderNames();
        while (names.hasMoreElements()) {
            String name = names.nextElement();
            headers.put(name.toLowerCase(Locale.ROOT), servlet.getHeader(name));
        }
        var response = runtime.router.handle(
                new Request(servlet.getMethod(), servlet.getRequestURI(), query,
                        headers, new String(body, StandardCharsets.UTF_8), servlet.getRemoteAddr()));
        var result = ResponseEntity.status(response.status())
                .contentType(MediaType.parseMediaType(response.contentType()));
        response.headers().forEach(result::header);
        return result.body(response.body());
    }
}
