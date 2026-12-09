package com.yifulu.market.domain;

import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.valobj.AppointmentState;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.domain.operations.model.valobj.ReconciliationStatus;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class OperationsRecordsAndEnumTest {
    private static final Instant NOW = Instant.parse("2026-12-02T10:00:00Z");

    private static void assertRejects(String expectedCode, Runnable action) {
        BusinessException exception = assertThrows(BusinessException.class, action::run);
        assertEquals(expectedCode, exception.code());
    }

    @Test
    void allEightOperationsRecordsAreTopLevelImmutableWithExpectedAggregateSplit() {
        Map<Class<? extends Aggregate>, String> remainingAggregates = Map.of(
                CommandReceipt.class, "CommandReceipt",
                OutboxEvent.class, "OutboxEvent",
                Appointment.class, "Appointment",
                Reconciliation.class, "Reconciliation");

        remainingAggregates.forEach((type, expectedCode) -> {
            assertFalse(type.isMemberClass(), () -> type.getName() + " must be a top-level class");
            assertNull(type.getEnclosingClass(), () -> type.getName() + " must not have an enclosing class");
            assertTrue(type.isRecord(), () -> type.getName() + " must remain an immutable record");
            AggregateCode annotation = type.getAnnotation(AggregateCode.class);
            assertNotNull(annotation, () -> type.getName() + " must declare @AggregateCode");
            assertEquals(expectedCode, annotation.value());
            assertEquals(expectedCode, Aggregate.typeCode(type));
        });

        for (Class<?> infraRecord : List.of(AuditEntry.class, InboxEntry.class, Evidence.class, ReviewRecord.class)) {
            assertFalse(infraRecord.isMemberClass(), () -> infraRecord.getName() + " must be a top-level class");
            assertNull(infraRecord.getEnclosingClass(),
                    () -> infraRecord.getName() + " must not have an enclosing class");
            assertTrue(infraRecord.isRecord(), () -> infraRecord.getName() + " must remain an immutable record");
            assertFalse(Aggregate.class.isAssignableFrom(infraRecord),
                    () -> infraRecord.getName() + " must no longer implement Aggregate");
        }
        assertEquals("Evidence", Aggregate.typeCode(Evidence.class));

        assertThrows(ClassNotFoundException.class,
                () -> Class.forName("com.yifulu.market.domain.operations.model.aggregate.Records"));
    }

    @Test
    void outboxEventStateParsesValidValuesAndRejectsCounterexamples() {
        assertEquals(3, OutboxEventState.values().length);
        for (OutboxEventState value : OutboxEventState.values()) {
            assertSame(value, OutboxEventState.parse(value.name()));
            assertSame(value, OutboxEventState.parse("  " + value.name() + "  "));
            assertEquals(Optional.of(value), OutboxEventState.tryParse(value.name()));
        }

        assertTrue(OutboxEventState.NEW.isNew());
        assertTrue(OutboxEventState.NEW.isDeliverable());
        assertFalse(OutboxEventState.NEW.isSent());
        assertFalse(OutboxEventState.NEW.isDead());

        assertTrue(OutboxEventState.SENT.isSent());
        assertFalse(OutboxEventState.SENT.isDeliverable());
        assertFalse(OutboxEventState.SENT.isNew());
        assertFalse(OutboxEventState.SENT.isDead());

        assertTrue(OutboxEventState.DEAD.isDead());
        assertTrue(OutboxEventState.DEAD.isDeliverable());
        assertFalse(OutboxEventState.DEAD.isNew());
        assertFalse(OutboxEventState.DEAD.isSent());

        for (String invalid : new String[]{null, "", "   ", "new", "PENDING", "FAILED"}) {
            assertEquals(Optional.empty(), OutboxEventState.tryParse(invalid));
            assertThrows(IllegalArgumentException.class, () -> OutboxEventState.parse(invalid));
        }
    }

    @Test
    void appointmentStateParsesValidValuesAndRejectsCounterexamples() {
        assertEquals(4, AppointmentState.values().length);
        for (AppointmentState value : AppointmentState.values()) {
            assertSame(value, AppointmentState.parse(value.name()));
            assertSame(value, AppointmentState.parse(" " + value.name() + " "));
            assertEquals(Optional.of(value), AppointmentState.tryParse(value.name()));
            assertEquals("INVALID_APPOINTMENT_STATE", value.invalidCode());
        }

        assertTrue(AppointmentState.REQUESTED.isRequested());
        assertTrue(AppointmentState.REQUESTED.isCancellable());
        assertFalse(AppointmentState.REQUESTED.isTerminal());
        assertTrue(AppointmentState.isRequested("REQUESTED"));
        assertTrue(AppointmentState.isRequested(" REQUESTED "));

        assertTrue(AppointmentState.ACCEPTED.isAccepted());
        assertTrue(AppointmentState.ACCEPTED.isCancellable());
        assertFalse(AppointmentState.ACCEPTED.isTerminal());
        assertFalse(AppointmentState.isRequested("ACCEPTED"));

        assertTrue(AppointmentState.DECLINED.isDeclined());
        assertFalse(AppointmentState.DECLINED.isCancellable());
        assertTrue(AppointmentState.DECLINED.isTerminal());

        assertTrue(AppointmentState.CANCELLED.isCancelled());
        assertFalse(AppointmentState.CANCELLED.isCancellable());
        assertTrue(AppointmentState.CANCELLED.isTerminal());

        for (String invalid : new String[]{null, "", "   ", "requested", "REJECTED", "CONFIRMED"}) {
            assertEquals(Optional.empty(), AppointmentState.tryParse(invalid));
            assertFalse(AppointmentState.isRequested(invalid));
            assertRejects("INVALID_APPOINTMENT_STATE", () -> AppointmentState.parse(invalid));
        }
    }

    @Test
    void reconciliationStatusParsesValidValuesAndDerivesFromMismatches() {
        assertEquals(2, ReconciliationStatus.values().length);
        for (ReconciliationStatus value : ReconciliationStatus.values()) {
            assertSame(value, ReconciliationStatus.parse(value.name()));
            assertSame(value, ReconciliationStatus.parse("\t" + value.name() + "\n"));
            assertEquals(Optional.of(value), ReconciliationStatus.tryParse(value.name()));
        }

        assertSame(ReconciliationStatus.MATCHED, ReconciliationStatus.fromMismatches(null));
        assertSame(ReconciliationStatus.MATCHED, ReconciliationStatus.fromMismatches(List.of()));
        assertSame(ReconciliationStatus.MISMATCH_DETECTED, ReconciliationStatus.fromMismatches(List.of("diff-1")));
        assertTrue(ReconciliationStatus.MATCHED.isMatched());
        assertFalse(ReconciliationStatus.MATCHED.isMismatchDetected());
        assertFalse(ReconciliationStatus.MISMATCH_DETECTED.isMatched());
        assertTrue(ReconciliationStatus.MISMATCH_DETECTED.isMismatchDetected());

        for (String invalid : new String[]{null, "", "   ", "matched", "MISMATCH", "FAILED"}) {
            assertEquals(Optional.empty(), ReconciliationStatus.tryParse(invalid));
            assertThrows(IllegalArgumentException.class, () -> ReconciliationStatus.parse(invalid));
        }
    }

    @Test
    void evidencePurposeParsesValidValuesAndEnforcesPolicyPredicates() {
        assertEquals(6, EvidencePurpose.values().length);
        for (EvidencePurpose value : EvidencePurpose.values()) {
            assertSame(value, EvidencePurpose.parse(value.name()));
            assertSame(value, EvidencePurpose.parse(" " + value.name() + " "));
            assertEquals(Optional.of(value), EvidencePurpose.tryParse(value.name()));
            assertEquals("INVALID_EVIDENCE_PURPOSE", value.invalidCode());
        }

        assertTrue(EvidencePurpose.QUALIFICATION.isQualification());
        assertTrue(EvidencePurpose.QUALIFICATION.isOwnerReadable());
        assertFalse(EvidencePurpose.QUALIFICATION.allowsPdf());

        assertTrue(EvidencePurpose.PRODUCT.isProduct());
        assertTrue(EvidencePurpose.PRODUCT.isOwnerReadable());
        assertFalse(EvidencePurpose.PRODUCT.allowsPdf());

        assertTrue(EvidencePurpose.PAYMENT.isPayment());
        assertTrue(EvidencePurpose.PAYMENT.isOwnerReadable());
        assertFalse(EvidencePurpose.PAYMENT.allowsPdf());

        assertTrue(EvidencePurpose.AFTERSALES.isAfterSales());
        assertTrue(EvidencePurpose.AFTERSALES.isOwnerReadable());
        assertFalse(EvidencePurpose.AFTERSALES.allowsPdf());

        assertTrue(EvidencePurpose.INVOICE.isInvoice());
        assertFalse(EvidencePurpose.INVOICE.isOwnerReadable());
        assertTrue(EvidencePurpose.INVOICE.allowsPdf());
        assertTrue(EvidencePurpose.INVOICE.requiresPdf());

        assertTrue(EvidencePurpose.WAREHOUSE_RECEIPT.isWarehouseReceipt());
        assertFalse(EvidencePurpose.WAREHOUSE_RECEIPT.isOwnerReadable());
        assertTrue(EvidencePurpose.WAREHOUSE_RECEIPT.allowsPdf());
        assertFalse(EvidencePurpose.WAREHOUSE_RECEIPT.requiresPdf());

        for (String invalid : new String[]{null, "", "   ", "product", "RECEIPT", "OTHER"}) {
            assertEquals(Optional.empty(), EvidencePurpose.tryParse(invalid));
            assertRejects("INVALID_EVIDENCE_PURPOSE", () -> EvidencePurpose.parse(invalid));
        }
    }

    @Test
    void outboxEventStateTransitionsAndRetryBackoffMatchContract() {
        var event = new OutboxEvent(
                "evt_1", 0, "mer_1", "OrderPaid", "TradeOrder", "ord_1", 1L, "usr_1",
                NOW, Map.of("ownerId", "usr_1"), " NEW ", 0, NOW);
        assertEquals("NEW", event.state());
        assertSame(OutboxEventState.NEW, event.stateEnum());
        assertTrue(event.isDeliverable());

        var sent = event.sent();
        assertEquals(1L, sent.version());
        assertEquals("SENT", sent.state());
        assertSame(OutboxEventState.SENT, sent.stateEnum());
        assertFalse(sent.isDeliverable());

        OutboxEvent retrying = event;
        for (int attempt = 1; attempt <= 7; attempt++) {
            retrying = retrying.failed(NOW);
            assertEquals(attempt, retrying.attempts());
            assertSame(OutboxEventState.NEW, retrying.stateEnum());
            assertEquals("NEW", retrying.state());
            assertTrue(retrying.isDeliverable());
            assertEquals(NOW.plusSeconds(1L << attempt), retrying.nextAttemptAt());
        }

        var dead = retrying.failed(NOW);
        assertEquals(8, dead.attempts());
        assertSame(OutboxEventState.DEAD, dead.stateEnum());
        assertEquals("DEAD", dead.state());
        assertTrue(dead.isDeliverable());
        assertEquals(NOW.plusSeconds(256L), dead.nextAttemptAt());

        var capped = new OutboxEvent(
                "evt_cap", 0, "mer_1", "OrderPaid", "TradeOrder", "ord_1", 1L, "usr_1",
                NOW, Map.of(), "DEAD", 12, NOW).failed(NOW);
        assertEquals(NOW.plusSeconds(3600L), capped.nextAttemptAt());

        assertThrows(IllegalArgumentException.class, () -> new OutboxEvent(
                "evt_bad", 0, "mer_1", "OrderPaid", "TradeOrder", "ord_1", 1L, "usr_1",
                NOW, Map.of(), "FAILED", 0, NOW));
    }

    @Test
    void appointmentTransitionsAndErrorCodesMatchContract() {
        var requested = new Appointment(
                "apt_1", 0, "usr_buyer", "mer_1", "lot_1", NOW.plusSeconds(3600), "现场看货", " REQUESTED ", "");
        assertEquals("REQUESTED", requested.state());
        assertSame(AppointmentState.REQUESTED, requested.stateEnum());

        var accepted = requested.respond(true, "周三下午两点接待");
        assertEquals(1L, accepted.version());
        assertEquals("ACCEPTED", accepted.state());
        assertSame(AppointmentState.ACCEPTED, accepted.stateEnum());
        assertEquals("周三下午两点接待", accepted.reply());

        var declined = requested.respond(false, "当天仓库盘点");
        assertEquals(1L, declined.version());
        assertEquals("DECLINED", declined.state());
        assertSame(AppointmentState.DECLINED, declined.stateEnum());

        assertRejects("APPOINTMENT_ALREADY_REPLIED", () -> accepted.respond(false, "反悔"));
        assertRejects("APPOINTMENT_ALREADY_REPLIED", () -> declined.respond(true, "补同意"));

        var cancelledFromRequested = requested.cancel();
        assertEquals("CANCELLED", cancelledFromRequested.state());
        assertSame(AppointmentState.CANCELLED, cancelledFromRequested.stateEnum());

        var cancelledFromAccepted = accepted.cancel();
        assertEquals("CANCELLED", cancelledFromAccepted.state());
        assertSame(AppointmentState.CANCELLED, cancelledFromAccepted.stateEnum());

        assertRejects("APPOINTMENT_ALREADY_REPLIED", () -> cancelledFromRequested.respond(true, "已取消不能回复"));
        assertRejects("INVALID_APPOINTMENT_STATE", declined::cancel);
        assertRejects("INVALID_APPOINTMENT_STATE", cancelledFromAccepted::cancel);
        assertRejects("INVALID_APPOINTMENT_STATE", () -> new Appointment(
                "apt_bad", 0, "usr_buyer", "mer_1", "lot_1", NOW, "看货", "REJECTED", ""));
    }

    @Test
    void reconciliationStatusDerivationLegacyOverloadAndEvidencePurposeValidation() {
        var legacyMatched = new Reconciliation("rec_1", 0, "usr_fin", "mer_1", NOW, "bill-1", List.of(), 5);
        assertEquals("MATCHED", legacyMatched.status());
        assertEquals("MATCHED", legacyMatched.state());
        assertSame(ReconciliationStatus.MATCHED, legacyMatched.statusEnum());
        assertEquals(5, legacyMatched.comparedPayments());
        assertEquals(0, legacyMatched.comparedRefunds());

        var legacyMismatch = new Reconciliation("rec_2", 0, "usr_fin", "mer_1", NOW, "bill-2", List.of("missing:p1"),
                5);
        assertEquals("MISMATCH_DETECTED", legacyMismatch.status());
        assertEquals("MISMATCH_DETECTED", legacyMismatch.state());
        assertSame(ReconciliationStatus.MISMATCH_DETECTED, legacyMismatch.statusEnum());

        var blankDefaulted = new Reconciliation(
                "rec_3", 0, "usr_fin", "mer_1", NOW, "bill-3", List.of(), 3,
                NOW.minusSeconds(3600), NOW, "WECHAT", "payee_1", 2, 1, "   ");
        assertSame(ReconciliationStatus.MATCHED, blankDefaulted.statusEnum());
        assertEquals("MATCHED", blankDefaulted.status());

        assertThrows(IllegalArgumentException.class, () -> new Reconciliation(
                "rec_bad", 0, "usr_fin", "mer_1", NOW, "bill-4", List.of(), 1,
                NOW.minusSeconds(3600), NOW, "WECHAT", "payee_1", 1, 0, "UNKNOWN"));

        var evidence = new Evidence(
                "file_1", 0, "usr_1", "application/pdf", "abc123", 512L, "file_1.bin", " INVOICE ", NOW);
        assertEquals("INVOICE", evidence.purpose());
        assertSame(EvidencePurpose.INVOICE, evidence.purposeEnum());
        assertRejects("INVALID_EVIDENCE_PURPOSE", () -> new Evidence(
                "file_bad", 0, "usr_1", "image/png", "abc123", 512L, "file_bad.bin", "BOGUS", NOW));

        var review = new ReviewRecord(
                "rev_1", 0, "usr_rev", "mer_1", "Listing", "lot_1", 1L, "APPROVED", "核验通过", "{}", NOW);
        assertEquals("APPROVED", review.state());
    }
}
