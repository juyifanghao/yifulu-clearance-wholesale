package com.yifulu.market;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.OutputStream;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class BrowserSupervisorTest {
    @TempDir
    Path results;

    @Test
    void deadlineSurvivesASecondInterruptDuringCleanup() throws Exception {
        Process node = interruptDuringCleanup();
        when(node.waitFor(1, TimeUnit.MILLISECONDS)).thenReturn(false);
        try {
            var failure = assertThrows(IllegalStateException.class,
                    () -> SpringMySqlBrowserE2EIT.awaitRunner(node, results.resolve("checkpoint.json"), 1));
            assertTrue(failure.getMessage().contains("timed out"));
            assertTrue(Thread.interrupted());
            assertReport("deadline");
        } finally {
            Thread.interrupted();
        }
    }

    @Test
    void initialInterruptIsRethrownAfterCleanup() throws Exception {
        Process node = interruptDuringCleanup();
        var first = new InterruptedException("initial wait");
        when(node.waitFor(1, TimeUnit.MILLISECONDS)).thenThrow(first);
        try {
            assertSame(first, assertThrows(InterruptedException.class,
                    () -> SpringMySqlBrowserE2EIT.awaitRunner(node, results.resolve("checkpoint.json"), 1)));
            assertTrue(Thread.interrupted());
            assertReport("interrupted");
        } finally {
            Thread.interrupted();
        }
    }

    @Test
    void consoleDistinguishesTheFirstFailureFromCleanupAndFiltersUntrustedFields() throws Exception {
        var checkpoint = new ObjectMapper().readTree("""
                {"lastCaseStart":{"at":"02","caseId":"B009","listener":"accepted","browserConnected":true},
                 "events":[
                   {"event":"case-failed","at":"01","caseId":"B008","listener":"accepted","exitCode":null,
                    "signal":null,"browserConnected":true,"log":{"message":"https://private-marker"},
                    "failure":{"markers":["private-marker","Timeout","Timeout","Timeout private-marker"],
                               "runnerLocations":["private-marker:42:7","1234567:99","42:7","12:4-private-marker"]}},
                   {"event":"runner-failed","at":"03","failure":{"markers":["ECONNREFUSED"]}},
                   {"event":"java-signal","signal":"SIGKILL","sent":false},{"event":"resources-retained","at":"04"},
                   {"event":"node-exit","code":17}]}
                """);
        assertEquals("lastCase=B009 firstFailedCase=B008 resourcesRetained=true firstFailure=case-failed "
                + "markers=[Timeout] listener=accepted javaExit=unobserved javaSignal=unobserved browserConnected=true"
                + " source=42:7 | lastCaseStart=B009 listener=accepted javaExit=unknown javaSignal=unknown browserConnected=true"
                + " | lastHost listenerSample=case-start listener=accepted javaExit=unknown javaSignal=unknown browserConnected=true",
                SpringMySqlBrowserE2EIT.checkpointStatus(checkpoint));
    }

    @Test
    void cleanupFailureAfterLastCaseDoesNotLabelItAsFailed() throws Exception {
        var checkpoint = new ObjectMapper().readTree("""
                {"lastCaseStart":{"caseId":"B009"},"events":[{"event":"schema-drop-failed","caseId":"B009"}]}
                """);
        String status = SpringMySqlBrowserE2EIT.checkpointStatus(checkpoint);
        assertTrue(status.startsWith(
                "lastCase=B009 firstFailedCase=unknown resourcesRetained=false firstFailure=schema-drop-failed "),
                status);
    }

    @Test
    void consoleOnlyAcceptsTypedValuesAndConfirmedJavaExit() throws Exception {
        var checkpoint = new ObjectMapper().readTree("""
                {"events":[{"event":"private-marker","code":17},
                  {"event":"runner-failed","caseId":"B008-private-marker","listener":"refused-private-marker",
                   "exitCode":"17","signal":"SIGKILL-private-marker","browserConnected":"true",
                   "failure":{"markers":["ERR_CONNECTION_REFUSED","ECONNREFUSED","private-marker"]}},
                  {"event":"java-exit","code":137,"signal":null},{"event":"browser-disconnected"},
                  {"event":"before-temp-remove","listener":"refused","browserConnected":false},
                  {"event":"node-exit","code":17}]}
                """);
        assertEquals("lastCase=unknown firstFailedCase=unknown resourcesRetained=false firstFailure=runner-failed "
                + "markers=[ERR_CONNECTION_REFUSED, ECONNREFUSED] listener=unknown javaExit=unknown javaSignal=unknown browserConnected=unknown"
                + " source=unknown | lastCaseStart=unknown listener=unknown javaExit=unknown javaSignal=unknown browserConnected=unknown"
                + " | lastHost listenerSample=before-temp-remove listener=refused javaExitCode=137 javaSignal=unobserved browserConnected=false",
                SpringMySqlBrowserE2EIT.checkpointStatus(checkpoint));
    }

    @Test
    void consoleReportsTwoDigitBrowserCaseIdsAndBoundedB010Markers() throws Exception {
        var checkpoint = new ObjectMapper().readTree("""
                {"lastCaseStart":{"at":"02","caseId":"B011","listener":"accepted","browserConnected":true},
                 "events":[
                   {"event":"case-failed","at":"01","caseId":"B010","listener":"accepted","exitCode":null,
                    "signal":null,"browserConnected":true,
                    "failure":{"markers":["Timeout","B010_NO_USER","private-marker"],
                               "runnerLocations":["2832:22"]}}]}
                """);
        String status = SpringMySqlBrowserE2EIT.checkpointStatus(checkpoint);
        assertTrue(status.contains("lastCase=B011 firstFailedCase=B010 "), status);
        assertTrue(status.contains("markers=[Timeout, B010_NO_USER]"), status);
        assertFalse(status.contains("private-marker"), status);
    }

    private Process interruptDuringCleanup() throws Exception {
        Process node = mock(Process.class);
        when(node.descendants()).thenAnswer(call -> Stream.empty());
        OutputStream control = mock(OutputStream.class);
        when(node.getOutputStream()).thenReturn(control);
        doAnswer(call -> {
            Thread.currentThread().interrupt();
            return null;
        }).when(control).close();
        when(node.isAlive()).thenReturn(true, false);
        return node;
    }

    private void assertReport(String reason) throws Exception {
        var report = new ObjectMapper().readTree(results.resolve("checkpoint.json.supervisor.json").toFile());
        assertEquals(reason, report.get("reason").asText());
        assertEquals("node-grace", report.get("firstCleanupInterrupt").asText());
        assertTrue(report.get("survivors").isEmpty());
    }
}
