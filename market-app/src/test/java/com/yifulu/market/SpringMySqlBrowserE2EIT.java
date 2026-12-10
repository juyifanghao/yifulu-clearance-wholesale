package com.yifulu.market;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.MissingNode;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.ConnectException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 随 CI `mvn -B -ntp -Pmysql-it verify` 执行的真实 Spring Boot fat-jar + HikariCP + Flyway
 * + MySQL 8 + 无头浏览器 (playwright-core) 五条黄金主链路冒烟门禁（G01-G05），
 * 调用 `clients/admin-web/e2e/run-golden-e2e.mjs` 并输出证据文件
 * `verification/results/browser-spring-mysql-e2e-summary.json`。
 */
class SpringMySqlBrowserE2EIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");
    private static final String GOLDEN_RUNNER_REL = "clients/admin-web/e2e/run-golden-e2e.mjs";

    @Test
    void fullStackSpringFatJarMySqlAndHeadlessChromeBehavioralE2E() throws Exception {
        String baseJdbcUrl = System.getenv("MYSQL_TEST_URL");
        String allow = System.getenv("ALLOW_TEST_DATABASE");
        String user = System.getenv("MYSQL_TEST_USER");
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        if (!"true".equals(allow)
                || baseJdbcUrl == null
                || !baseJdbcUrl.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?")
                || user == null
                || user.isBlank()) {
            throw new IllegalArgumentException(
                    "Set ALLOW_TEST_DATABASE=true, MYSQL_TEST_URL (*_test), and MYSQL_TEST_USER");
        }

        Path repoRoot = resolveRepoRoot();
        Path script = repoRoot.resolve(GOLDEN_RUNNER_REL);
        assertTrue(Files.isRegularFile(script), "Missing golden E2E runner: " + script);

        ensureConsoleBuilt(repoRoot);
        Path fatJar = resolveFatJar(repoRoot);
        assertTrue(
                Files.isRegularFile(fatJar) && Files.size(fatJar) > 1_000_000L,
                "Missing repackaged Spring Boot fat-jar: " + fatJar);

        Matcher matcher = JDBC_DB_PATTERN.matcher(baseJdbcUrl);
        assertTrue(matcher.matches(), "Unexpected JDBC URL shape: " + baseJdbcUrl);
        String prefixUrl = matcher.group(1);
        String querySuffix = matcher.group(3) == null
                ? "?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC"
                : matcher.group(3);
        String tempSchema = "yifulu_e2e_" + randomHex(6) + "_test";

        Path summaryFile = repoRoot.resolve("verification/results/browser-spring-mysql-e2e-summary.json");
        Files.createDirectories(summaryFile.getParent());
        Files.deleteIfExists(summaryFile);

        Path workDir = Files.createTempDirectory("yifulu-spring-e2e-");
        try (Connection adminConn = DriverManager.getConnection(baseJdbcUrl, user, password == null ? "" : password)) {
            try (Statement st = adminConn.createStatement()) {
                st.execute("DROP DATABASE IF EXISTS `" + tempSchema + "`");
                st.execute(
                        "CREATE DATABASE `" + tempSchema
                                + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
            }
            try {
                int port;
                try (ServerSocket sock = new ServerSocket(0)) {
                    port = sock.getLocalPort();
                }
                String adminLogin = "e2e_spring_admin_" + randomHex(3);
                String adminPassword = "E2eSpring#Passw0rd!2026_" + randomHex(8);
                Path springLog = workDir.resolve("spring-e2e.log");
                String staticUri = repoRoot.resolve("market-app/src/main/resources/static")
                        .toAbsolutePath()
                        .toString()
                        .replace('\\', '/')
                        .replaceFirst("^/+", "");

                ProcessBuilder springPb = new ProcessBuilder(
                        resolveJavaBinary(),
                        "-Dfile.encoding=UTF-8",
                        "-jar",
                        fatJar.toAbsolutePath().toString(),
                        "--spring.web.resources.static-locations=file:///" + staticUri + "/,classpath:/static/");
                springPb.directory(workDir.toFile());
                springPb.redirectErrorStream(true);
                springPb.redirectOutput(springLog.toFile());
                var springEnv = springPb.environment();
                springEnv.put("PORT", String.valueOf(port));
                springEnv.put("STORE_BACKEND", "mysql-v2");
                springEnv.put("JDBC_URL", prefixUrl + tempSchema + querySuffix);
                springEnv.put("DB_USER", user);
                springEnv.put("DB_PASSWORD", password == null ? "" : password);
                springEnv.put("FLYWAY_ENABLED", "true");
                springEnv.put("DATA_DIR", workDir.resolve("data").toAbsolutePath().toString());
                springEnv.put("DISK_MIN_FREE_BYTES", "1024");
                springEnv.put("PICKUP_SECRET", randomHex(32));
                springEnv.put("PII_KEYS", "k1:" + randomHex(32));
                springEnv.put("PII_ACTIVE_KEY_ID", "k1");
                springEnv.put("PII_BLIND_INDEX_KEY", randomHex(32));
                springEnv.put("PII_ALLOW_PLAINTEXT_READ", "false");
                springEnv.put("BOOTSTRAP_ADMIN_LOGIN", adminLogin);
                springEnv.put("BOOTSTRAP_ADMIN_PASSWORD", adminPassword);
                springEnv.put("LIVE_MODE", "false");
                springEnv.put("TEST_PAYMENTS_ENABLED", "true");
                springEnv.put("BANK_TRANSFER_ENABLED", "true");
                springEnv.put("WECHAT_PAY_ENABLED", "false");
                springEnv.put("WECHAT_PAY_SIMULATOR_ENABLED", "true");
                springEnv.put("WECHAT_SHIPPING_SIMULATOR_ENABLED", "true");
                springEnv.put("LOGISTICS_TRACKING_PROVIDER", "SIMULATOR");
                springEnv.put("WAYBILL_PROVIDER", "SIMULATOR");
                springEnv.put(
                        "ALLOWED_CATEGORIES", "GENERAL,HARDWARE,APPAREL,OFFICE,PACKAGING,EQUIPMENT,DISPLAY");
                springEnv.put("ENABLED_SCENES", "CLEARANCE,WHOLESALE");
                springEnv.put("ALLOWED_SELLER_TYPES", "SELF_OPERATED,FACTORY,MERCHANT");
                springEnv.put("PC_STOREFRONT_ENABLED", "true");

                Process springProc = springPb.start();
                try {
                    String baseUrl = "http://127.0.0.1:" + port;
                    waitForSpringReadiness(springProc, baseUrl, springLog);

                    ProcessBuilder nodePb = new ProcessBuilder(
                            "node", script.toAbsolutePath().toString(), "--spring-mysql", "--supervised");
                    nodePb.directory(repoRoot.toFile());
                    nodePb.redirectOutput(ProcessBuilder.Redirect.DISCARD);
                    nodePb.redirectError(ProcessBuilder.Redirect.DISCARD);
                    var nodeEnv = nodePb.environment();
                    nodeEnv.put("BASE_URL", baseUrl);
                    nodeEnv.put("E2E_MODE", "spring-mysql");
                    nodeEnv.put("E2E_ADMIN_LOGIN", adminLogin);
                    nodeEnv.put("E2E_ADMIN_PASSWORD", adminPassword);
                    nodeEnv.put("E2E_SUMMARY_FILE", summaryFile.toAbsolutePath().toString());

                    String runId = UUID.randomUUID().toString();
                    nodeEnv.put("BROWSER_SUPERVISOR_ID", runId);
                    Path diagnostics = summaryFile.resolveSibling("browser-spring-mysql-failure-" + runId + ".json");
                    Process nodeProc = nodePb.start();
                    awaitRunner(nodeProc, diagnostics, TimeUnit.MINUTES.toMillis(6));
                    if (nodeProc.exitValue() != 0) {
                        printCheckpointStatus(diagnostics);
                    }
                    assertEquals(
                            0,
                            nodeProc.exitValue(),
                            "Playwright golden E2E suite failed with exit code " + nodeProc.exitValue());

                    assertTrue(Files.isRegularFile(summaryFile), "Missing summary file: " + summaryFile);
                    String summaryJson = Files.readString(summaryFile, StandardCharsets.UTF_8);
                    assertTrue(
                            summaryJson.contains("\"mode\": \"spring-mysql\""),
                            "Summary must record mode=spring-mysql");
                    assertTrue(summaryJson.contains("\"failed\": 0"), "Summary must record failed=0");
                    assertTrue(
                            summaryJson.matches("(?s).*\"passed\"\\s*:\\s*(?:[5-9]|[1-9]\\d+).*"),
                            "Summary must record passed >= 5 golden flows");
                    try {
                        Files.deleteIfExists(diagnostics);
                    } catch (IOException ignored) {
                        System.err.println("Unable to remove successful browser run checkpoint");
                    }
                } finally {
                    springProc.destroy();
                    if (!springProc.waitFor(10, TimeUnit.SECONDS)) {
                        springProc.destroyForcibly();
                        springProc.waitFor(5, TimeUnit.SECONDS);
                    }
                }
            } finally {
                try (Statement st = adminConn.createStatement()) {
                    st.execute("DROP DATABASE IF EXISTS `" + tempSchema + "`");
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

    private static void ensureConsoleBuilt(Path repoRoot) throws Exception {
        Path consoleIndex = repoRoot.resolve("market-app/src/main/resources/static/console/index.html");
        if (Files.isRegularFile(consoleIndex)) {
            return;
        }
        String pythonExe = System.getProperty("os.name", "").toLowerCase().contains("win") ? "python" : "python3";
        ProcessBuilder pb = new ProcessBuilder(
                pythonExe, repoRoot.resolve("tools/build_console.py").toString(), "--skip-install");
        pb.directory(repoRoot.toFile());
        pb.inheritIO();
        Process proc = pb.start();
        if (!proc.waitFor(3, TimeUnit.MINUTES) || proc.exitValue() != 0) {
            throw new IllegalStateException("Failed to build static/console via tools/build_console.py");
        }
    }

    private static Path resolveFatJar(Path repoRoot) throws IOException {
        Path targetDir = repoRoot.resolve("market-app/target");
        if (!Files.isDirectory(targetDir)) {
            throw new IllegalStateException("Missing market-app/target; run mvn package first");
        }
        try (var stream = Files.list(targetDir)) {
            return stream.filter(Files::isRegularFile)
                    .filter(p -> {
                        String name = p.getFileName().toString();
                        return name.startsWith("market-app-")
                                && name.endsWith(".jar")
                                && !name.endsWith("-sources.jar")
                                && !name.endsWith("-javadoc.jar");
                    })
                    .filter(p -> {
                        try {
                            return Files.size(p) > 1_000_000L;
                        } catch (IOException e) {
                            return false;
                        }
                    })
                    .max(Comparator.comparingLong(p -> p.toFile().lastModified()))
                    .orElseThrow(() -> new IllegalStateException("No executable market-app-*.jar in " + targetDir));
        }
    }

    private static void waitForSpringReadiness(Process proc, String baseUrl, Path logFile) throws Exception {
        HttpClient client = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(2))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        for (int i = 0; i < 240; i++) {
            if (!proc.isAlive()) {
                String tail = Files.exists(logFile) ? Files.readString(logFile, StandardCharsets.UTF_8) : "";
                throw new IllegalStateException(
                        "Spring Boot fat-jar exited early (code=" + proc.exitValue() + "):\n" + tail);
            }
            try {
                var health = client.send(
                        HttpRequest.newBuilder(URI.create(baseUrl + "/api/health"))
                                .timeout(Duration.ofMillis(1500))
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString());
                var ready = client.send(
                        HttpRequest.newBuilder(URI.create(baseUrl + "/actuator/health/readiness"))
                                .timeout(Duration.ofMillis(1500))
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString());
                if (health.statusCode() == 200
                        && health.body().contains("\"status\":\"UP\"")
                        && health.body().contains("\"storageStatus\":\"UP\"")
                        && ready.statusCode() == 200
                        && ready.body().contains("\"status\":\"UP\"")) {
                    return;
                }
            } catch (Exception ignored) {
            }
            Thread.sleep(150L);
        }
        String tail = Files.exists(logFile) ? Files.readString(logFile, StandardCharsets.UTF_8) : "";
        throw new IllegalStateException("Spring Boot /api/health & readiness timed out:\n" + tail);
    }

    private static String resolveJavaBinary() {
        Path bin = Path.of(
                System.getProperty("java.home"),
                "bin",
                System.getProperty("os.name", "").toLowerCase().contains("win") ? "java.exe" : "java");
        return Files.isExecutable(bin) ? bin.toAbsolutePath().toString() : "java";
    }

    private static String randomHex(int numBytes) {
        byte[] bytes = new byte[numBytes];
        new SecureRandom().nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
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
                    "run-golden-e2e.mjs --spring-mysql timed out after " + deadlineMs + " ms");
            try {
                stopRunner(proc, diagnostics, "deadline");
            } catch (RuntimeException cleanupFailure) {
                first.addSuppressed(cleanupFailure);
            }
            throw first;
        }
    }

    private static void printCheckpointStatus(Path diagnostics) {
        try {
            var checkpoint = new ObjectMapper().readTree(diagnostics.toFile());
            if (checkpoint != null && checkpoint.isObject()) {
                System.err.println(
                        "Browser checkpoint " + diagnostics.getFileName() + " " + checkpointStatus(checkpoint));
                return;
            }
        } catch (IOException unavailable) {
            // Parser exception may contain untrusted fragments.
        }
        System.err.println("Browser checkpoint " + diagnostics.getFileName() + " unavailable");
    }

    private static final Set<String> FAILURE_EVENTS = Set.of(
            "case-failed",
            "runner-failed",
            "supervisor-closed",
            "browser-close-failed",
            "java-stop-failed",
            "log-close-failed",
            "schema-drop-failed",
            "temp-remove-failed");
    private static final Set<String> FAULT_MARKERS = Set.of(
            "Timeout",
            "ERR_CONNECTION_REFUSED",
            "ECONNREFUSED",
            "B010_NO_TOKEN",
            "B010_NO_HANDLE",
            "B010_NOT_STOREFRONT",
            "B010_NO_USER",
            "B010_BANNER_HIDDEN",
            "B010_ME_ERROR",
            "B010_HEALTH_ERROR",
            "B010_PAGE_ERROR");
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
            if (failure && first.isMissingNode()) {
                first = event;
            }
            if ("case-failed".equals(kind) && firstCaseFailure.isMissingNode()) {
                firstCaseFailure = event;
            }
            retained |= "resources-retained".equals(kind);
            boolean sinceLastStart = event.path("at").asText().compareTo(lastStart.path("at").asText()) >= 0;
            if ((failure || CLEANUP_SAMPLES.contains(kind)) && sinceLastStart) {
                if (LISTENERS.contains(event.path("listener").asText())) {
                    lastSample = event;
                    lastSource = kind;
                }
                if (event.path("browserConnected").isBoolean()) {
                    browser = connected(event);
                }
            }
            if ("java-exit".equals(kind)) {
                javaExit = event;
            }
            if (sinceLastStart && ("browser-connected".equals(kind) || "browser-disconnected".equals(kind))) {
                browser = Boolean.toString("browser-connected".equals(kind));
            }
        }
        var markers = new LinkedHashSet<String>();
        var reported = first.path("failure").path("markers");
        if (reported.isArray()) {
            for (var marker : reported) {
                if (FAULT_MARKERS.contains(marker.asText())) {
                    markers.add(marker.asText());
                }
            }
        }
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
                + hostState(
                        lastSample,
                        javaExit.isMissingNode() ? lastSample.path("exitCode") : javaExit.path("code"),
                        javaExit.isMissingNode() ? lastSample.path("signal") : javaExit.path("signal"),
                        browser);
    }

    private static String caseId(JsonNode sample) {
        String id = sample.path("caseId").asText();
        return id.matches("(?:B\\d{3}|G\\d{2})") ? id : "unknown";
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
        if (!LISTENERS.contains(listener)) {
            listener = "unknown";
        }
        String exitCode = exit.isIntegralNumber() && exit.canConvertToInt()
                ? "javaExitCode=" + exit.intValue()
                : exit.isNull() ? "javaExit=unobserved" : "javaExit=unknown";
        String observedSignal = signal.asText();
        if (!Set.of("SIGTERM", "SIGKILL", "SIGINT", "SIGHUP", "SIGQUIT", "SIGABRT", "SIGSEGV", "SIGBUS")
                .contains(observedSignal)) {
            observedSignal = signal.isNull() ? "unobserved" : "unknown";
        }
        return "listener=" + listener + " " + exitCode + " javaSignal=" + observedSignal + " browserConnected="
                + browser;
    }

    private static String listener(Path diagnostics) {
        try (Socket socket = new Socket()) {
            var checkpoint = new ObjectMapper().readTree(diagnostics.toFile());
            int port = checkpoint == null ? 0 : checkpoint.path("port").asInt();
            if (port < 1 || port > 65535) {
                return "unavailable";
            }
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

    private static final class CleanupWaits {
        private String firstInterrupt;

        void await(String phase, long millis, BooleanSupplier done) {
            long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(millis);
            while (!done.getAsBoolean()) {
                long remaining = end - System.nanoTime();
                if (remaining <= 0) {
                    return;
                }
                try {
                    TimeUnit.NANOSECONDS.sleep(Math.min(remaining, TimeUnit.MILLISECONDS.toNanos(100)));
                } catch (InterruptedException interrupted) {
                    if (firstInterrupt == null) {
                        firstInterrupt = phase;
                    }
                }
            }
        }
    }

    private static void stopRunner(Process proc, Path diagnostics, String reason) {
        var waits = new CleanupWaits();
        try {
            stopRunner(proc, diagnostics, reason, waits);
        } finally {
            if (waits.firstInterrupt != null) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private static void stopRunner(Process proc, Path diagnostics, String reason, CleanupWaits waits) {
        long started = System.currentTimeMillis();
        String beforeStop = listener(diagnostics);
        var descendants = new LinkedHashSet<>(proc.descendants().toList());
        try {
            proc.getOutputStream().close();
        } catch (IOException ignored) {
        }
        waits.await("node-grace", 15_000, () -> !proc.isAlive());
        boolean exitedDuringGrace = !proc.isAlive();
        descendants.addAll(proc.descendants().toList());
        if (!exitedDuringGrace) {
            proc.destroyForcibly();
            waits.await("node-force", 5_000, () -> !proc.isAlive());
        }
        for (ProcessHandle child : descendants) {
            if (child.isAlive()) {
                child.destroyForcibly();
            }
        }
        waits.await("descendants", 3_000, () -> descendants.stream().noneMatch(ProcessHandle::isAlive));
        var samples = new ArrayList<String>();
        String afterStop;
        long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (true) {
            afterStop = listener(diagnostics);
            samples.add("{\"atMs\":" + System.currentTimeMillis() + ",\"listener\":\"" + afterStop + "\"}");
            if ("refused".equals(afterStop) || "unavailable".equals(afterStop) || System.nanoTime() >= until) {
                break;
            }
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
        try (var file = new FileOutputStream(
                diagnostics.resolveSibling(diagnostics.getFileName() + ".supervisor.json").toFile())) {
            file.write(report.getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            System.err.println("Unable to persist browser supervisor stop report");
        }
    }

    private static Path resolveRepoRoot() {
        Path cwd = Path.of("").toAbsolutePath().normalize();
        if (Files.isRegularFile(cwd.resolve(GOLDEN_RUNNER_REL))) {
            return cwd;
        }
        Path parent = cwd.getParent();
        if (parent != null && Files.isRegularFile(parent.resolve(GOLDEN_RUNNER_REL))) {
            return parent;
        }
        throw new IllegalStateException("Cannot locate repository root from " + cwd);
    }
}
