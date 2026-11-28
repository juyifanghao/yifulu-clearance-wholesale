package com.yifulu.market;

import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 随 CI `mvn -B -ntp -Pmysql-it verify` 强制执行的真实 Spring Boot fat-jar + HikariCP + Flyway
 * + MySQL 8 + 无头 Chrome (Playwright) 多角色全链路 E2E 门禁（B001-B009），
 * 输出独立证据文件 `verification/results/browser-spring-mysql-e2e-summary.json`，不覆盖 `--spawn` 摘要。
 */
class SpringMySqlBrowserE2EIT {
    @Test
    void fullStackSpringFatJarMySqlAndHeadlessChromeBehavioralE2E() throws Exception {
        String baseJdbcUrl = System.getenv("MYSQL_TEST_URL");
        String allow = System.getenv("ALLOW_TEST_DATABASE");
        String user = System.getenv("MYSQL_TEST_USER");
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        if (!"true".equals(allow) || baseJdbcUrl == null
                || !baseJdbcUrl.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?")
                || user == null || user.isBlank()) {
            throw new IllegalArgumentException(
                    "Set ALLOW_TEST_DATABASE=true, MYSQL_TEST_URL (*_test), and MYSQL_TEST_USER");
        }

        Path repoRoot = resolveRepoRoot();
        Path script = repoRoot.resolve("verification/js/live-behavioral-e2e.cjs");
        assertTrue(Files.isRegularFile(script), "Missing E2E script: " + script);

        Path summaryFile = repoRoot.resolve("verification/results/browser-spring-mysql-e2e-summary.json");
        Files.deleteIfExists(summaryFile);

        ProcessBuilder pb = new ProcessBuilder("node", script.toString(), "--spring-mysql");
        pb.directory(repoRoot.toFile());
        // The forked Maven test runner uses its native streams for a binary control protocol.
        Path transcript = summaryFile.resolveSibling("browser-spring-mysql-e2e.log");
        Files.createDirectories(transcript.getParent());
        pb.redirectErrorStream(true);
        pb.redirectOutput(transcript.toFile());
        var env = pb.environment();
        env.put("ALLOW_TEST_DATABASE", "true");
        env.put("MYSQL_TEST_URL", baseJdbcUrl);
        env.put("MYSQL_TEST_USER", user);
        env.put("MYSQL_TEST_PASSWORD", password == null ? "" : password);

        Process proc = pb.start();
        proc.getOutputStream().close();
        boolean finished = proc.waitFor(8, TimeUnit.MINUTES);
        if (!finished) {
            proc.destroyForcibly();
            proc.waitFor(10, TimeUnit.SECONDS);
            printLogTail(transcript);
            throw new IllegalStateException("live-behavioral-e2e.cjs --spring-mysql timed out after 8 minutes");
        }
        if (proc.exitValue() != 0)
            printLogTail(transcript);
        assertEquals(0, proc.exitValue(), "Spring Boot + MySQL + Chrome E2E failed with exit code " + proc.exitValue());

        assertTrue(Files.isRegularFile(summaryFile), "Missing summary file: " + summaryFile);
        String summaryJson = Files.readString(summaryFile, StandardCharsets.UTF_8);
        assertTrue(summaryJson.contains("\"mode\": \"spring-mysql\""), "Summary must record mode=spring-mysql");
        assertTrue(summaryJson.contains("\"failed\": 0"), "Summary must record failed=0:\n" + summaryJson);
        assertTrue(summaryJson.matches("(?s).*\"passed\"\\s*:\\s*(?:9|[1-9]\\d+).*"),
                "Summary must record passed >= 9:\n" + summaryJson);
    }

    private static void printLogTail(Path transcript) {
        try (var log = new RandomAccessFile(transcript.toFile(), "r")) {
            long length = log.length();
            byte[] tail = new byte[(int) Math.min(length, 16 * 1024L)];
            log.seek(length - tail.length);
            log.readFully(tail);
            System.err.println(new String(tail, StandardCharsets.UTF_8));
        } catch (IOException failure) {
            System.err.println("Unable to read browser log: " + failure.getMessage());
        }
    }

    private static Path resolveRepoRoot() {
        Path cwd = Path.of("").toAbsolutePath().normalize();
        if (Files.isRegularFile(cwd.resolve("verification/js/live-behavioral-e2e.cjs"))) {
            return cwd;
        }
        Path parent = cwd.getParent();
        if (parent != null && Files.isRegularFile(parent.resolve("verification/js/live-behavioral-e2e.cjs"))) {
            return parent;
        }
        throw new IllegalStateException("Cannot locate repository root from " + cwd);
    }
}
