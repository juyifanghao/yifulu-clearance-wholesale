package com.yifulu.market.verification;

import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.zaxxer.hikari.HikariDataSource;
import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class InvoiceClaimConcurrencyIT {
    private static String pdf(MarketTestWorld f, Actor owner, String label) {
        String content = new String(Base64.getDecoder().decode(PDF), StandardCharsets.US_ASCII)
                .replace("%%EOF", "% " + label + "\n%%EOF");
        return f.evidenceCases.upload(owner, f.key(), new EvidenceUploadRequestDTO("application/pdf",
                Base64.getEncoder().encodeToString(content.getBytes(StandardCharsets.US_ASCII)), "INVOICE")).id();
    }

    private static InvoiceRequest invoice(MarketTestWorld f) {
        var order = f.order(f.offer(1, 1, 12).id(), 3);
        f.paid(order);
        return f.invoices.request(BUYER, f.key(),
                new InvoiceRequestCreateRequestDTO(order.id(), null, "NORMAL", "PERSONAL",
                        "Invoice concurrency", "", "", "", "", "", ""));
    }

    private static String attempt(Callable<InvoiceRequest> command, CyclicBarrier start) throws Exception {
        start.await(10, TimeUnit.SECONDS);
        try {
            return command.call().state();
        } catch (BusinessException rejection) {
            return rejection.code();
        }
    }

    private static List<String> race(Callable<InvoiceRequest> a, Callable<InvoiceRequest> b) throws Exception {
        var pool = Executors.newFixedThreadPool(2);
        var start = new CyclicBarrier(2);
        try {
            var first = pool.submit(() -> attempt(a, start));
            var second = pool.submit(() -> attempt(b, start));
            return List.of(first.get(45, TimeUnit.SECONDS), second.get(45, TimeUnit.SECONDS));
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(10, TimeUnit.SECONDS));
        }
    }

    private static void competingDeliveries(MarketTestWorld f, boolean sharedNumber) throws Exception {
        var invoices = List.of(invoice(f), invoice(f));
        var actors = List.of(FINANCE, FINANCE_CHECKER);
        var files = List.of(pdf(f, FINANCE, sharedNumber ? "left" : "same bytes"),
                pdf(f, FINANCE_CHECKER, sharedNumber ? "right" : "same bytes"));
        assertNotEquals(files.get(0), files.get(1));
        var numbers = sharedNumber ? List.of("SHARED-NUMBER", "SHARED-NUMBER") : List.of("LEFT", "RIGHT");
        var keys = List.of(f.key(), f.key());
        var calls = new ArrayList<Callable<InvoiceRequest>>();
        for (int i = 0; i < 2; i++) {
            int slot = i;
            calls.add(() -> f.invoices.issue(actors.get(slot), keys.get(slot),
                    new InvoiceIssueRequestDTO(invoices.get(slot).id(), numbers.get(slot), files.get(slot))));
        }
        var outcomes = race(calls.get(0), calls.get(1));
        assertEquals(1, Collections.frequency(outcomes, "ISSUED"), outcomes.toString());
        assertEquals(1, Collections.frequency(outcomes, "UNIQUE_CLAIM_CONFLICT"), outcomes.toString());
        int winner = outcomes.indexOf("ISSUED");
        int loser = 1 - winner;
        var issued = f.get(InvoiceRequest.class, invoices.get(winner).id());
        assertEquals(files.get(winner), issued.evidenceId());
        assertEquals(issued, calls.get(winner).call());
        assertEquals(invoices.get(loser), f.get(InvoiceRequest.class, invoices.get(loser).id()));
        // The losing transaction must not consume its other unique input or its command key.
        String retryFile = sharedNumber ? files.get(loser) : pdf(f, actors.get(loser), "replacement PDF");
        String retryNumber = sharedNumber ? "REPLACEMENT-NUMBER" : numbers.get(loser);
        assertEquals("ISSUED", f.invoices.issue(actors.get(loser), keys.get(loser),
                new InvoiceIssueRequestDTO(invoices.get(loser).id(), retryNumber, retryFile)).state());
    }

    @Test
    void competingInvoiceNumbersAndPdfContentsHaveOneCommittedOwner() throws Exception {
        String url = Objects.toString(System.getenv("MYSQL_TEST_URL"), "");
        var parts = Pattern.compile("^(jdbc:mysql://[^/]+/)([A-Za-z0-9_]+_test)(\\?.*)?$").matcher(url);
        assertEquals("true", System.getenv("ALLOW_TEST_DATABASE"));
        assertTrue(parts.matches(), "requires dedicated MYSQL_TEST_URL");
        String user = System.getenv("MYSQL_TEST_USER"), password = System.getenv("MYSQL_TEST_PASSWORD");
        String schema = "invoice_claim_" + UUID.randomUUID().toString().replace("-", "") + "_test";
        try (var admin = DriverManager.getConnection(url, user, password); var statement = admin.createStatement()) {
            statement.execute("CREATE DATABASE " + schema + " CHARACTER SET utf8mb4");
            try {
                String jdbc = RelationalEngineFactory.ensureUtcJdbcUrl(
                        parts.group(1) + schema + Objects.toString(parts.group(3), ""));
                var engineEnv = Map.of(
                        "LIVE_MODE", "false",
                        "STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2,
                        "PICKUP_SECRET", "invoice-claim-concurrency-it-secret-0123456789");
                try (var pool = new HikariDataSource()) {
                    pool.setJdbcUrl(jdbc);
                    pool.setUsername(user);
                    pool.setPassword(password);
                    MarketFlywayMigrator.migrateRelationalV2(pool, DiagnosticLogPort.NOOP, "classpath:db/migration-v2");
                    try (var f = new MarketTestWorld(RelationalEngineFactory.createUnitOfWork(pool, engineEnv))) {
                        f.makeSelfOperated();
                        competingDeliveries(f, true);
                        competingDeliveries(f, false);
                    }
                }
            } finally {
                statement.execute("DROP DATABASE " + schema);
            }
        }
    }
}
