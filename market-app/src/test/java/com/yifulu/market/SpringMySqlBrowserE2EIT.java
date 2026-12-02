package com.yifulu.market;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.MissingNode;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.ConnectException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 随 CI `mvn -B -ntp -Pmysql-it verify` 强制执行的真实 Spring Boot fat-jar + HikariCP + Flyway
 * + MySQL 8 + 无头 Chrome (Playwright) 多角色全链路 E2E 门禁（B001-B011），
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
        // Protocol/debug output can include headers, cookies and bodies, even before Node starts the runner.
        Files.createDirectories(summaryFile.getParent());
        pb.redirectOutput(ProcessBuilder.Redirect.DISCARD);
        pb.redirectError(ProcessBuilder.Redirect.DISCARD);
        var env = pb.environment();
        env.put("ALLOW_TEST_DATABASE", "true");
        env.put("MYSQL_TEST_URL", baseJdbcUrl);
        env.put("MYSQL_TEST_USER", user);
        env.put("MYSQL_TEST_PASSWORD", password == null ? "" : password);

        String runId = UUID.randomUUID().toString();
        env.put("BROWSER_SUPERVISOR_ID", runId);
        Path diagnostics = summaryFile.resolveSibling("browser-spring-mysql-failure-" + runId + ".json");
        Process proc = pb.start();
        awaitRunner(proc, diagnostics, TimeUnit.MINUTES.toMillis(8));
        if (proc.exitValue() != 0)
            printCheckpointStatus(diagnostics);
        assertEquals(0, proc.exitValue(), "Spring Boot + MySQL + Chrome E2E failed with exit code " + proc.exitValue());

        assertTrue(Files.isRegularFile(summaryFile), "Missing summary file: " + summaryFile);
        String summaryJson = Files.readString(summaryFile, StandardCharsets.UTF_8);
        assertTrue(summaryJson.contains("\"mode\": \"spring-mysql\""), "Summary must record mode=spring-mysql");
        assertTrue(summaryJson.contains("\"failed\": 0"), "Summary must record failed=0");
        assertTrue(summaryJson.matches("(?s).*\"passed\"\\s*:\\s*(?:1[1-9]|[2-9]\\d+).*"),
                "Summary must record passed >= 11");
        try {
            Files.deleteIfExists(diagnostics);
        } catch (IOException ignored) {
            System.err.println("Unable to remove successful browser run checkpoint");
        }
    }

    static void awaitRunner(Process proc, Path diagnostics, long deadlineMs) throws InterruptedException {
        boolean finished;
        try {
            finished = proc.waitFor(deadlineMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException first) {
            try {
                stopRunner(proc, diagnostics, "interrupted");
            } catch (RuntimeException cleanupFailure) {
                first.addSuppressed(cleanupFailure);
            } finally {
                Thread.currentThread().interrupt();
            }
            throw first;
        }
        if (!finished) {
            var first = new IllegalStateException(
                    "live-behavioral-e2e.cjs --spring-mysql timed out after " + deadlineMs + " ms");
            try {
                stopRunner(proc, diagnostics, "deadline");
            } catch (RuntimeException cleanupFailure) {
                first.addSuppressed(cleanupFailure);
            }
            throw first;
        }
    }

    private static void printCheckpointStatus(Path diagnostics) {
        // The filename is assigned by this supervisor, never derived from Node output.
        try {
            var checkpoint = new ObjectMapper().readTree(diagnostics.toFile());
            if (checkpoint != null && checkpoint.isObject()) {
                System.err.println(
                        "Browser checkpoint " + diagnostics.getFileName() + " " + checkpointStatus(checkpoint));
                return;
            }
        } catch (IOException unavailable) {
            // A parser exception can contain arbitrary fragments of the checkpoint.
        }
        System.err.println("Browser checkpoint " + diagnostics.getFileName() + " unavailable");
    }

    private static final Set<String> FAILURE_EVENTS = Set.of("case-failed", "runner-failed", "supervisor-closed",
            "browser-close-failed", "java-stop-failed", "log-close-failed", "schema-drop-failed", "temp-remove-failed");
    private static final Set<String> FAULT_MARKERS = Set.of("Timeout", "ERR_CONNECTION_REFUSED", "ECONNREFUSED",
            "B010_NO_TOKEN", "B010_NO_HANDLE", "B010_NOT_STOREFRONT", "B010_NO_USER", "B010_BANNER_HIDDEN",
            "B010_ME_ERROR", "B010_HEALTH_ERROR", "B010_PAGE_ERROR");
    private static final Set<String> CLEANUP_SAMPLES = Set.of("before-cleanup", "before-temp-remove",
            "resources-retained");
    private static final Set<String> LISTENERS = Set.of("accepted", "refused", "timeout", "error", "not-assigned");

    static String checkpointStatus(JsonNode checkpoint) {
        JsonNode lastStart = checkpoint.path("lastCaseStart");
        JsonNode lastSample = lastStart;
        JsonNode first = MissingNode.getInstance();
        JsonNode firstCaseFailure = MissingNode.getInstance();
        JsonNode javaExit = MissingNode.getInstance();
        String lastSource = lastStart.isObject() ? "case-start" : "unknown";
        String browser = connected(lastStart);
        boolean retained = false;
        for (var event : checkpoint.path("events")) {
            String kind = event.path("event").asText();
            boolean failure = FAILURE_EVENTS.contains(kind);
            if (failure && first.isMissingNode())
                first = event;
            if ("case-failed".equals(kind) && firstCaseFailure.isMissingNode())
                firstCaseFailure = event;
            retained |= "resources-retained".equals(kind);
            // Case starts are stored outside the ordered events array (both use Node's ISO UTC timestamps).
            boolean sinceLastStart = event.path("at").asText().compareTo(lastStart.path("at").asText()) >= 0;
            if ((failure || CLEANUP_SAMPLES.contains(kind)) && sinceLastStart) {
                if (LISTENERS.contains(event.path("listener").asText())) {
                    lastSample = event;
                    lastSource = kind;
                }
                if (event.path("browserConnected").isBoolean())
                    browser = connected(event);
            }
            if ("java-exit".equals(kind))
                javaExit = event;
            if (sinceLastStart && ("browser-connected".equals(kind) || "browser-disconnected".equals(kind)))
                browser = Boolean.toString("browser-connected".equals(kind));
        }
        var markers = new LinkedHashSet<String>();
        var reported = first.path("failure").path("markers");
        if (reported.isArray())
            for (var marker : reported)
                if (FAULT_MARKERS.contains(marker.asText()))
                    markers.add(marker.asText());
        String source = "unknown";
        var locations = first.path("failure").path("runnerLocations");
        if (locations.isArray()) {
            for (var location : locations) {
                if (location.isTextual() && location.textValue().matches("[0-9]{1,6}:[0-9]{1,5}")) {
                    source = location.textValue();
                    break;
                }
            }
        }
        return "lastCase=" + caseId(lastStart) + " firstFailedCase=" + caseId(firstCaseFailure) + " resourcesRetained="
                + retained
                + " firstFailure=" + first.path("event").asText("unknown") + " markers=" + markers + " "
                + sampleState(first) + " source=" + source
                + " | lastCaseStart=" + caseId(lastStart) + " " + sampleState(lastStart)
                + " | lastHost listenerSample=" + lastSource + " "
                + hostState(lastSample, javaExit.isMissingNode() ? lastSample.path("exitCode") : javaExit.path("code"),
                        javaExit.isMissingNode() ? lastSample.path("signal") : javaExit.path("signal"),
                        browser);
    }

    private static String caseId(JsonNode sample) {
        String id = sample.path("caseId").asText();
        return id.matches("B\\d{3}") ? id : "unknown";
    }

    private static String connected(JsonNode sample) {
        var value = sample.path("browserConnected");
        return value.isBoolean() ? Boolean.toString(value.booleanValue()) : "unknown";
    }

    private static String sampleState(JsonNode sample) {
        return hostState(sample, sample.path("exitCode"), sample.path("signal"), connected(sample));
    }

    private static String hostState(JsonNode sample, JsonNode exit, JsonNode signal, String browser) {
        String listener = sample.path("listener").asText();
        if (!LISTENERS.contains(listener))
            listener = "unknown";
        String exitCode = exit.isIntegralNumber() && exit.canConvertToInt()
                ? "javaExitCode=" + exit.intValue()
                : exit.isNull() ? "javaExit=unobserved" : "javaExit=unknown";
        String observedSignal = signal.asText();
        if (!Set.of("SIGTERM", "SIGKILL", "SIGINT", "SIGHUP", "SIGQUIT", "SIGABRT", "SIGSEGV", "SIGBUS")
                .contains(observedSignal))
            observedSignal = signal.isNull() ? "unobserved" : "unknown";
        return "listener=" + listener + " " + exitCode + " javaSignal=" + observedSignal
                + " browserConnected=" + browser;
    }

    private static String listener(Path diagnostics) {
        try (Socket socket = new Socket()) {
            var checkpoint = new ObjectMapper().readTree(diagnostics.toFile());
            int port = checkpoint == null ? 0 : checkpoint.path("port").asInt();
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

    // An interrupt requests cancellation of the test. Once cleanup owns a process it must
    // still complete its bounded waits and persist the first stop reason before returning.
    private static final class CleanupWaits {
        private String firstInterrupt;

        void await(String phase, long millis, BooleanSupplier done) {
            long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(millis);
            while (!done.getAsBoolean()) {
                long remaining = end - System.nanoTime();
                if (remaining <= 0)
                    return;
                try {
                    TimeUnit.NANOSECONDS.sleep(Math.min(remaining, TimeUnit.MILLISECONDS.toNanos(100)));
                } catch (InterruptedException interrupted) {
                    if (firstInterrupt == null)
                        firstInterrupt = phase;
                }
            }
        }
    }

    private static void stopRunner(Process proc, Path diagnostics, String reason) {
        var waits = new CleanupWaits();
        try {
            stopRunner(proc, diagnostics, reason, waits);
        } finally {
            if (waits.firstInterrupt != null)
                Thread.currentThread().interrupt();
        }
    }

    private static void stopRunner(Process proc, Path diagnostics, String reason, CleanupWaits waits) {
        long started = System.currentTimeMillis();
        String beforeStop = listener(diagnostics);
        var descendants = new LinkedHashSet<>(proc.descendants().toList());
        try {
            proc.getOutputStream().close(); // EOF asks Node to capture evidence, close Chrome, stop Java and drop the schema.
        } catch (IOException ignored) {
            // The child may already have exited.
        }
        waits.await("node-grace", 15_000, () -> !proc.isAlive());
        boolean exitedDuringGrace = !proc.isAlive();
        descendants.addAll(proc.descendants().toList());
        if (!exitedDuringGrace) {
            proc.destroyForcibly();
            waits.await("node-force", 5_000, () -> !proc.isAlive());
        }
        for (ProcessHandle child : descendants) {
            if (child.isAlive())
                child.destroyForcibly();
        }
        waits.await("descendants", 3_000, () -> descendants.stream().noneMatch(ProcessHandle::isAlive));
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
            waits.await("listener", 100, () -> false);
        }
        String report = "{\"reason\":\"" + reason + "\",\"startedMs\":" + started
                + ",\"listenerBeforeStop\":\"" + beforeStop + "\",\"listenerAfterStop\":\"" + afterStop
                + "\",\"postExitSamples\":" + samples
                + ",\"firstCleanupInterrupt\":"
                + (waits.firstInterrupt == null ? "null" : "\"" + waits.firstInterrupt + "\"")
                + ",\"finishedMs\":" + System.currentTimeMillis() + ",\"nodePid\":" + proc.pid() + ",\"nodeExitCode\":"
                + (proc.isAlive() ? "null" : proc.exitValue()) + ",\"exitedDuringGrace\":" + exitedDuringGrace
                + ",\"observedDescendants\":" + descendants.stream().map(ProcessHandle::pid).toList()
                + ",\"survivors\":"
                + descendants.stream().filter(ProcessHandle::isAlive).map(ProcessHandle::pid).toList() + "}";
        System.err.println("BROWSER_SUPERVISOR_STOP " + report);
        printCheckpointStatus(diagnostics);
        // A concurrent interrupt must not close the report channel before it has been written.
        try (var file = new FileOutputStream(
                diagnostics.resolveSibling(diagnostics.getFileName() + ".supervisor.json").toFile())) {
            file.write(report.getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            System.err.println("Unable to persist browser supervisor stop report");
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
