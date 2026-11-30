package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.FileUnitOfWork;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class InvoiceRoundHistoryTest {
    @Test
    void firstInvoiceWriteAdvancesLegacyFileFormatAndPreservesConfirmedAmountOnRestart(@TempDir Path directory)
            throws Exception {
        var codec = new RecordJsonCodec();
        var file = directory.resolve("market.json");
        var original = codec.encode(Map.of("schemaVersion", 3, "aggregates", List.of(), "claims", Map.of()));
        Files.writeString(file, original);
        var now = Instant.parse("2026-01-15T08:00:00Z");
        var invoice = InvoiceRequest.create("invoice", "owner", "shop", "order", 1200L, "NORMAL", "PERSONAL",
                "Buyer", "", "", "", "", "", "", now);
        var confirmed = invoice.issue("blue", "file", "finance", now).requireRedFlush("refund", now)
                .markRedFlushed("red", "", 1200L, "finance", now);
        try (var db = new FileUnitOfWork(file, codec)) {
            db.transact(tx -> tx.find(InvoiceRequest.class, invoice.id()));
            assertEquals(original, Files.readString(file));
            db.transact(tx -> {
                tx.save(invoice, -1);
                tx.save(confirmed, invoice.version());
                return null;
            });
        }
        var stored = (Map<?, ?>) codec.parse(Files.readString(file));
        assertTrue(((Number) stored.get("schemaVersion")).intValue() > 3);
        try (var db = new FileUnitOfWork(file, codec)) {
            assertEquals(confirmed, db.readOnly(tx -> tx.get(InvoiceRequest.class, invoice.id())));
        }
    }

    @Test
    void legacyRedRegistrationBlocksAccountDeletionUntilActualAmountIsVerified() {
        try (var fixture = new Fixture()) {
            var now = fixture.time.instant();
            var requested = InvoiceRequest.create("old-invoice", BUYER.userId(), fixture.merchant.id(),
                    "old-order", 2100L, "NORMAL", "PERSONAL", "Buyer", "", "", "", "", "", "", now);
            var registered = requested.issue("blue", "blue-file", FINANCE.userId(), now).requireRedFlush("refund", now)
                    .markRedFlushed("red", "", null, FINANCE.userId(), now);
            var snapshot = new LinkedHashMap<>((Map<?, ?>) fixture.json.parse(fixture.json.encode(registered)));
            snapshot.remove("history");
            snapshot.remove("tracksDocumentsFromCreation");
            var legacyJson = fixture.json.encode(snapshot).replace("RED_FLUSH_PENDING_VERIFICATION", "RED_FLUSHED");
            var old = fixture.json.decodeSnapshot(legacyJson, InvoiceRequest.class);
            fixture.db.transact(tx -> {
                tx.save(requested, -1);
                tx.save(old, requested.version());
                return null;
            });
            reject("ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                    () -> fixture.identity.deleteAccount(BUYER, fixture.key(), new AccountDelete("DELETE")));
            var verified = old.markRedFlushed("red", "", 2100L, FINANCE.userId(), now);
            fixture.db.transact(tx -> {
                tx.save(verified, old.version());
                return null;
            });
            assertFalse(fixture.identity.deleteAccount(BUYER, fixture.key(), new AccountDelete("DELETE")).enabled());
        }
    }

    private static String document(Fixture fixture, String number) {
        String body = new String(Base64.getDecoder().decode(PDF), StandardCharsets.US_ASCII)
                .replace("%%EOF", "% " + number + "\n%%EOF");
        return fixture.evidenceCases.upload(FINANCE, fixture.key(), new EvidenceUpload("application/pdf",
                Base64.getEncoder().encodeToString(body.getBytes(StandardCharsets.US_ASCII)), "INVOICE")).id();
    }

    private static long refundOne(Fixture fixture, TradeOrder order, String channelReference) {
        var application = fixture.refund(order, 1);
        fixture.after.review(SELLER, fixture.key(), new AfterSalesReview(application.id(), true, "确认退一件"));
        var refund = fixture.after.requestRefund(SELLER, fixture.key(), new AfterSalesId(application.id()));
        fixture.after.confirmRefund(FINANCE, fixture.key(),
                new RefundConfirm(refund.id(), channelReference, refund.amountCents()));
        return refund.amountCents();
    }

    @Test
    void buyerCanReadBothBlueAndRedDocumentsFromEachCompletedRound() {
        try (var fixture = new Fixture()) {
            fixture.makeSelfOperated();
            var order = fixture.order(fixture.offer(1, 1, 10).id(), 3);
            fixture.paid(order);
            var request = new InvoiceRequestCreate(order.id(), null, "NORMAL", "PERSONAL", "买家",
                    "", "", "", "", "", "");
            long netCents = order.totalCents();
            var documents = new ArrayList<String>();
            for (int round = 1; round <= 2; round++) {
                var invoice = fixture.invoices.request(BUYER, fixture.key(), request);
                assertEquals(netCents, invoice.amountCents());
                String blue = "BLUE-" + round;
                var blueFile = document(fixture, blue);
                fixture.invoices.issue(FINANCE, fixture.key(), new InvoiceIssue(invoice.id(), blue, blueFile));
                documents.add(blueFile);
                netCents -= refundOne(fixture, order, "REFUND-" + round);
                String red = "RED-" + round;
                var redFile = document(fixture, red);
                var legacyRequest = new InvoiceMarkRedFlushed(invoice.id(), red, redFile);
                var registrationKey = fixture.key();
                var registered = fixture.invoices.markRedFlushed(FINANCE, registrationKey, legacyRequest);
                assertEquals("RED_FLUSH_PENDING_VERIFICATION", registered.state());
                reject("INVOICE_ALREADY_EXISTS", () -> fixture.invoices.request(BUYER, fixture.key(), request));
                reject("RED_FLUSH_AMOUNT_MISMATCH", () -> fixture.invoices.markRedFlushed(FINANCE,
                        fixture.key(), new InvoiceMarkRedFlushed(invoice.id(), red, null, invoice.amountCents() - 1)));
                var confirmation = new InvoiceMarkRedFlushed(invoice.id(), red, null, invoice.amountCents());
                reject("IDEMPOTENCY_CONFLICT",
                        () -> fixture.invoices.markRedFlushed(FINANCE, registrationKey, confirmation));
                var flushed = fixture.invoices.markRedFlushed(FINANCE, fixture.key(), confirmation);
                assertEquals("RED_FLUSHED", flushed.state());
                assertEquals(registered, fixture.invoices.markRedFlushed(FINANCE, registrationKey, legacyRequest));
                documents.add(redFile);
            }
            assertEquals(4, Set.copyOf(documents).size());
            for (var documentId : documents) {
                var evidence = fixture.evidenceCases.authorizedEvidence(BUYER, documentId);
                assertEquals(documentId, evidence.id());
                assertEquals("application/pdf", evidence.mediaType());
                assertTrue(fixture.evidenceCases.readBlob(evidence).length > 0);
            }
        }
    }
}
