package com.yifulu.market.infrastructure.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class GatewayHttpClientsTest {

    @Test
    void reusesSharedClientPerConnectTimeoutAndEnforcesNoRedirects() {
        HttpClient defaultFirst = GatewayHttpClients.sharedDefault();
        HttpClient defaultSecond = GatewayHttpClients.shared(Duration.ofSeconds(5));
        assertSame(defaultFirst, defaultSecond);
        assertEquals(Optional.of(Duration.ofSeconds(5)), defaultFirst.connectTimeout());
        assertEquals(HttpClient.Redirect.NEVER, defaultFirst.followRedirects());

        HttpClient wechatPayFirst = GatewayHttpClients.shared(GatewayHttpClients.WECHAT_PAY_CONNECT_TIMEOUT);
        HttpClient wechatPaySecond = GatewayHttpClients.shared(Duration.ofSeconds(8));
        assertSame(wechatPayFirst, wechatPaySecond);
        assertNotSame(defaultFirst, wechatPayFirst);
        assertEquals(Optional.of(Duration.ofSeconds(8)), wechatPayFirst.connectTimeout());
        assertEquals(HttpClient.Redirect.NEVER, wechatPayFirst.followRedirects());

        assertThrows(NullPointerException.class, () -> GatewayHttpClients.shared(null));
        assertThrows(IllegalArgumentException.class, () -> GatewayHttpClients.shared(Duration.ZERO));
        assertThrows(IllegalArgumentException.class, () -> GatewayHttpClients.shared(Duration.ofSeconds(-1)));
        assertThrows(IllegalArgumentException.class,
                () -> GatewayHttpClients.requestBuilder("https://example.com", Duration.ZERO));
    }

    @Test
    void noDirectHttpClientBuilderOutsideGatewayHttpClientsInInfrastructureMain() throws IOException {
        Path srcMain = resolveInfraMainDir();
        List<String> offenders = new ArrayList<>();
        try (var stream = Files.walk(srcMain)) {
            for (Path file : stream.filter(p -> p.toString().endsWith(".java")).toList()) {
                if (file.getFileName().toString().equals("GatewayHttpClients.java")) {
                    continue;
                }
                String content = Files.readString(file, StandardCharsets.UTF_8);
                if (content.contains("HttpClient.newBuilder()")) {
                    offenders.add(srcMain.relativize(file).toString().replace('\\', '/'));
                }
            }
        }
        assertTrue(offenders.isEmpty(),
                "Expected all HttpClient creation consolidated into GatewayHttpClients, found: " + offenders);
    }

    private static Path resolveInfraMainDir() {
        for (Path candidate : List.of(
                Path.of("src", "main", "java"),
                Path.of("market-infrastructure", "src", "main", "java"))) {
            if (Files.isDirectory(candidate)) {
                return candidate;
            }
        }
        throw new IllegalStateException("Cannot locate market-infrastructure/src/main/java");
    }
}
