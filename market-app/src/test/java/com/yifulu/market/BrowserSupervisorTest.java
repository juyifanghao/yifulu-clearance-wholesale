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
