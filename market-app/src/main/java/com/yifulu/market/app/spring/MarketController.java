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
    @RequestMapping("/api/**")
    public ResponseEntity<byte[]> handle(HttpServletRequest servlet) throws IOException {
        byte[] body = servlet.getInputStream().readNBytes(4_000_001);
        if (body.length > 4_000_000)
            return ResponseEntity.status(413).build();
        var headers = new TreeMap<String, String>();
        var names = servlet.getHeaderNames();
        while (names.hasMoreElements()) {
            String name = names.nextElement();
            headers.put(name.toLowerCase(Locale.ROOT), servlet.getHeader(name));
        }
        var response = runtime.router.handle(
                new Request(servlet.getMethod(), servlet.getRequestURI(), LocalServer.query(servlet.getQueryString()),
                        headers, new String(body, StandardCharsets.UTF_8), servlet.getRemoteAddr()));
        var result = ResponseEntity.status(response.status())
                .contentType(MediaType.parseMediaType(response.contentType()));
        response.headers().forEach(result::header);
        return result.body(response.body());
    }
}
