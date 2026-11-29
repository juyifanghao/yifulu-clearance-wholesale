package com.yifulu.market;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.net.ConnectException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.UUID;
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

        ProcessBuilder pb = new ProcessBuilder("node", script.toString(), "--spring-mysql", "--supervised");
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

        String runId = UUID.randomUUID().toString();
        env.put("BROWSER_SUPERVISOR_ID", runId);
        Path diagnostics = transcript.resolveSibling("browser-spring-mysql-failure-" + runId + ".json");
        Process proc = pb.start();
        try {
            if (!proc.waitFor(8, TimeUnit.MINUTES)) {
                stopRunner(proc, diagnostics, "deadline");
                printLogTail(transcript);
                throw new IllegalStateException("live-behavioral-e2e.cjs --spring-mysql timed out after 8 minutes");
            }
        } catch (InterruptedException interrupted) {
            stopRunner(proc, diagnostics, "interrupted");
            throw interrupted;
        }
        if (proc.exitValue() != 0) {
            printLogTail(transcript);
            if (Files.isRegularFile(diagnostics))
                printLogTail(diagnostics);
        }
        assertEquals(0, proc.exitValue(), "Spring Boot + MySQL + Chrome E2E failed with exit code " + proc.exitValue());

        assertTrue(Files.isRegularFile(summaryFile), "Missing summary file: " + summaryFile);
        String summaryJson = Files.readString(summaryFile, StandardCharsets.UTF_8);
        assertTrue(summaryJson.contains("\"mode\": \"spring-mysql\""), "Summary must record mode=spring-mysql");
        assertTrue(summaryJson.contains("\"failed\": 0"), "Summary must record failed=0:\n" + summaryJson);
        assertTrue(summaryJson.matches("(?s).*\"passed\"\\s*:\\s*(?:9|[1-9]\\d+).*"),
                "Summary must record passed >= 9:\n" + summaryJson);
        try {
            Files.deleteIfExists(diagnostics);
        } catch (IOException ignored) {
            System.err.println("Unable to remove successful browser run checkpoint");
        }
    }

    private static String listener(Path diagnostics) {
        try (Socket socket = new Socket()) {
            int port = new ObjectMapper().readTree(diagnostics.toFile()).path("port").asInt();
            if (port < 1 || port > 65535)
                return "unavailable";
            socket.connect(new InetSocketAddress("127.0.0.1", port), 350);
            return "accepted";
        } catch (ConnectException refused) {
            return "refused";
        } catch (SocketTimeoutException timeout) {
            return "timeout";
        } catch (IOException unavailable) {
            return "unavailable";
        }
    }

    private static void stopRunner(Process proc, Path diagnostics, String reason) throws InterruptedException {
        long started = System.currentTimeMillis();
        String beforeStop = listener(diagnostics);
        var descendants = new LinkedHashSet<>(proc.descendants().toList());
        try {
            proc.getOutputStream().close(); // EOF asks Node to capture evidence, close Chrome, stop Java and drop the schema.
        } catch (IOException ignored) {
            // The child may already have exited.
        }
        boolean exitedDuringGrace = proc.waitFor(15, TimeUnit.SECONDS);
        descendants.addAll(proc.descendants().toList());
        if (!exitedDuringGrace) {
            proc.destroyForcibly();
            proc.waitFor(5, TimeUnit.SECONDS);
        }
        for (ProcessHandle child : descendants) {
            if (child.isAlive())
                child.destroyForcibly();
        }
        var survivors = descendants.stream().filter(ProcessHandle::isAlive).toList();
        if (!survivors.isEmpty()) {
            try {
                java.util.concurrent.CompletableFuture.allOf(survivors.stream()
                        .map(ProcessHandle::onExit).toArray(java.util.concurrent.CompletableFuture[]::new))
                        .get(3, TimeUnit.SECONDS);
            } catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException ignored) {
                // Report processes still alive at the end of the bounded wait.
            }
        }
        // On Windows the listener can briefly accept connections after the last process exits.
        // Keep every sample, including the first one, and bound the post-exit observation window.
        var samples = new ArrayList<String>();
        String afterStop;
        long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (true) {
            afterStop = listener(diagnostics);
            samples.add("{\"atMs\":" + System.currentTimeMillis() + ",\"listener\":\"" + afterStop + "\"}");
            if ("refused".equals(afterStop) || "unavailable".equals(afterStop) || System.nanoTime() >= until)
                break;
            Thread.sleep(100);
        }
        String report = "{\"reason\":\"" + reason + "\",\"startedMs\":" + started
                + ",\"listenerBeforeStop\":\"" + beforeStop + "\",\"listenerAfterStop\":\"" + afterStop
                + "\",\"postExitSamples\":" + samples
                + ",\"finishedMs\":" + System.currentTimeMillis() + ",\"nodePid\":" + proc.pid() + ",\"nodeExitCode\":"
                + (proc.isAlive() ? "null" : proc.exitValue()) + ",\"exitedDuringGrace\":" + exitedDuringGrace
                + ",\"observedDescendants\":" + descendants.stream().map(ProcessHandle::pid).toList()
                + ",\"survivors\":"
                + descendants.stream().filter(ProcessHandle::isAlive).map(ProcessHandle::pid).toList() + "}";
        System.err.println("BROWSER_SUPERVISOR_STOP " + report);
        if (Files.isRegularFile(diagnostics))
            printLogTail(diagnostics);
        try {
            Files.writeString(diagnostics.resolveSibling(diagnostics.getFileName() + ".supervisor.json"),
                    report);
        } catch (IOException ignored) {
            System.err.println("Unable to persist browser supervisor stop report");
        }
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
