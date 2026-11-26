package com.yifulu.market;

import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.Duration;
import java.util.Comparator;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 随 CI `mvn -B -ntp -Pmysql-it verify` 自动执行的真实 Spring Boot fat-jar + HikariCP + Flyway
 * + Actuator + SLF4J JSON + MySQL 8 端到端进程级冒烟测试（使用独立临时 *_test 库并随用随删）。
 */
class SpringMySqlSmokeIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");

    @Test
    void fatJarColdStartFlywayActuatorStructuredLogsAndAdminSessionOnRealMySql() throws Exception {
        String baseJdbcUrl = System.getenv("MYSQL_TEST_URL");
        String allow = System.getenv("ALLOW_TEST_DATABASE");
        String user = System.getenv("MYSQL_TEST_USER");
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        if (!"true".equals(allow) || baseJdbcUrl == null
                || !baseJdbcUrl.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?")) {
            throw new IllegalArgumentException(
                    "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL pointing to a dedicated *_test database");
        }

        Path jar = resolveFatJar();
        assertTrue(Files.isRegularFile(jar) && Files.size(jar) > 1_000_000L, "Missing repackaged fat-jar: " + jar);

        Matcher matcher = JDBC_DB_PATTERN.matcher(baseJdbcUrl);
        assertTrue(matcher.matches(), "Unexpected JDBC URL shape: " + baseJdbcUrl);
        String prefixUrl = matcher.group(1);
        String querySuffix = matcher.group(3) == null ? "" : matcher.group(3);
        String coldDb = "yifulu_smoke_jar_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8) + "_test";

        Path workDir = Files.createTempDirectory("yifulu-spring-it-");
        try (Connection admin = DriverManager.getConnection(baseJdbcUrl, user, password)) {
            try (Statement st = admin.createStatement()) {
                st.execute("DROP DATABASE IF EXISTS `" + coldDb + "`");
                st.execute("CREATE DATABASE `" + coldDb + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
            }
            try {
                int port;
                try (ServerSocket sock = new ServerSocket(0)) {
                    port = sock.getLocalPort();
                }
                String adminLogin = "ci_smoke_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
                String adminPassword = "CiSmoke#Passw0rd!2026_" + UUID.randomUUID();
                String pickupSecret = "ci-smoke-pickup-secret-not-for-prod-0123456789abcdef";
                Path logFile = workDir.resolve("spring.log");

                ProcessBuilder pb = new ProcessBuilder(
                        resolveJavaBinary(), "-Dfile.encoding=UTF-8", "-jar", jar.toAbsolutePath().toString());
                pb.directory(workDir.toFile());
                pb.redirectErrorStream(true);
                pb.redirectOutput(logFile.toFile());
                var env = pb.environment();
                env.put("PORT", String.valueOf(port));
                env.put("STORE_BACKEND", "mysql");
                env.put("JDBC_URL", prefixUrl + coldDb + querySuffix);
                env.put("DB_USER", user);
                env.put("DB_PASSWORD", password);
                env.put("PICKUP_SECRET", pickupSecret);
                env.put("BOOTSTRAP_ADMIN_LOGIN", adminLogin);
                env.put("BOOTSTRAP_ADMIN_PASSWORD", adminPassword);
                env.put("DATA_DIR", workDir.resolve("data").toAbsolutePath().toString());
                env.put("DISK_MIN_FREE_BYTES", "1024");
                env.put("LIVE_MODE", "false");
                env.put("TEST_PAYMENTS_ENABLED", "true");

                Process proc = pb.start();
                try {
                    HttpClient client = HttpClient.newBuilder()
                            .connectTimeout(Duration.ofSeconds(2))
                            .followRedirects(HttpClient.Redirect.NEVER)
                            .build();
                    String base = "http://127.0.0.1:" + port;
                    HttpResponse<String> healthRes = waitForHealth(proc, client, base, logFile);

                    assertEquals(200, healthRes.statusCode());
                    assertEquals("ci-smoke-req-001", healthRes.headers().firstValue("X-Request-Id").orElse(""));
                    assertTrue(healthRes.body().contains("\"status\":\"UP\""));
                    assertTrue(healthRes.body().contains("\"storageStatus\":\"UP\""));
                    assertTrue(healthRes.body().contains("\"diskStatus\":\"UP\""));
                    assertTrue(healthRes.body().contains("\"schedulerStatus\":\"UP\""));
                    assertTrue(healthRes.headers().firstValue("Content-Security-Policy").orElse("")
                            .contains("default-src 'self'"));

                    for (String actPath : new String[]{
                            "/actuator/health", "/actuator/health/liveness", "/actuator/health/readiness"}) {
                        var act = client.send(
                                HttpRequest.newBuilder(URI.create(base + actPath)).GET().build(),
                                HttpResponse.BodyHandlers.ofString());
                        assertEquals(200, act.statusCode(), actPath);
                        assertTrue(act.body().contains("\"status\":\"UP\""), actPath);
                        assertEquals("no-store", act.headers().firstValue("Cache-Control").orElse(""), actPath);
                    }

                    var loginRes = client.send(
                            HttpRequest.newBuilder(URI.create(base + "/api/auth/login"))
                                    .header("Content-Type", "application/json")
                                    .header("X-Request-Id", "ci-smoke-login-002")
                                    .POST(HttpRequest.BodyPublishers.ofString(
                                            "{\"login\":\"" + adminLogin + "\",\"password\":\"" + adminPassword + "\"}",
                                            StandardCharsets.UTF_8))
                                    .build(),
                            HttpResponse.BodyHandlers.ofString());
                    assertEquals(200, loginRes.statusCode());
                    Matcher tokenMatcher = Pattern.compile("\"token\"\\s*:\\s*\"([^\"]+)\"").matcher(loginRes.body());
                    assertTrue(tokenMatcher.find(), "Missing session token in login response");
                    String token = tokenMatcher.group(1);

                    var meRes = client.send(
                            HttpRequest.newBuilder(URI.create(base + "/api/me"))
                                    .header("Authorization", "Bearer " + token)
                                    .GET()
                                    .build(),
                            HttpResponse.BodyHandlers.ofString());
                    assertEquals(200, meRes.statusCode());
                    assertTrue(meRes.body().contains("\"ADMIN\""));

                    String logs = Files.readString(logFile, StandardCharsets.UTF_8);
                    assertTrue(logs.contains("yifulu-clearance-wholesale-hikari"), "Hikari pool must start");
                    assertTrue(logs.contains("db.flyway.migrated"), "Flyway cold migration must log completion");
                    assertTrue(logs.contains("\"@timestamp\"") && logs.contains("\"ci-smoke-login-002\""),
                            "Structured JSON logs must include @timestamp and correlated requestId");
                    assertFalse(logs.contains(adminPassword), "Admin password must never appear in logs");
                    assertFalse(logs.contains(pickupSecret), "PICKUP_SECRET must never appear in logs");
                } finally {
                    proc.destroy();
                    if (!proc.waitFor(10, TimeUnit.SECONDS)) {
                        proc.destroyForcibly();
                        proc.waitFor(5, TimeUnit.SECONDS);
                    }
                }
            } finally {
                try (Statement st = admin.createStatement()) {
                    st.execute("DROP DATABASE IF EXISTS `" + coldDb + "`");
                } catch (Exception ignored) {
                }
            }
        } finally {
            try (var walk = Files.walk(workDir)) {
                walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                    try {
                        Files.deleteIfExists(p);
                    } catch (Exception ignored) {
                    }
                });
            } catch (Exception ignored) {
            }
        }
    }

    private static HttpResponse<String> waitForHealth(Process proc, HttpClient client, String base, Path logFile)
            throws Exception {
        for (int i = 0; i < 200; i++) {
            if (!proc.isAlive()) {
                String tail = Files.exists(logFile) ? Files.readString(logFile, StandardCharsets.UTF_8) : "";
                throw new IllegalStateException("Fat-jar exited early (code=" + proc.exitValue() + "):\n" + tail);
            }
            try {
                var res = client.send(
                        HttpRequest.newBuilder(URI.create(base + "/api/health"))
                                .timeout(Duration.ofMillis(1500))
                                .header("X-Request-Id", "ci-smoke-req-001")
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString());
                if (res.statusCode() == 200) {
                    return res;
                }
            } catch (Exception ignored) {
            }
            Thread.sleep(150L);
        }
        String tail = Files.exists(logFile) ? Files.readString(logFile, StandardCharsets.UTF_8) : "";
        throw new IllegalStateException("Spring Boot fat-jar /api/health timed out:\n" + tail);
    }

    private static Path resolveFatJar() {
        Path direct = Path.of("target/market-app-2.1.0-candidate.jar");
        if (Files.isRegularFile(direct)) {
            return direct;
        }
        return Path.of("market-app/target/market-app-2.1.0-candidate.jar");
    }

    private static String resolveJavaBinary() {
        Path bin = Path.of(System.getProperty("java.home"), "bin",
                System.getProperty("os.name", "").toLowerCase().contains("win") ? "java.exe" : "java");
        return Files.isExecutable(bin) ? bin.toAbsolutePath().toString() : "java";
    }
}
