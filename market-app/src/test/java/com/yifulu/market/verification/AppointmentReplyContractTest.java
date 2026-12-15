package com.yifulu.market.verification;
import com.yifulu.market.api.dto.trade.AppointmentIdRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentReplyRequestDTO;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import java.util.List;
import java.util.HashMap;
import java.util.Map;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class AppointmentReplyContractTest {
    @Test
    void aggregateChecksReplyTextAndRejectsClosedStatesBeforeTextValidation() {
        var pending = new Appointment("a", 3, "buyer", "merchant", "lot", Instant.EPOCH, "request", "REQUESTED", "");
        reject("INVALID_REPLY", () -> pending.respond(true, null));
        reject("INVALID_REPLY", () -> pending.respond(false, "\0"));
        reject("INVALID_REPLY", () -> pending.respond(true, "x".repeat(1001)));
        var accepted = pending.respond(true, "x".repeat(1000));
        assertEquals(4, accepted.version());
        assertEquals("x".repeat(1000), accepted.reply());
        for (var closed : List.of(accepted, pending.respond(false, "declined"), accepted.cancel())) {
            reject("APPOINTMENT_ALREADY_REPLIED", () -> closed.respond(false, ""));
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void historicalRequestedRowKeepsItsReplyAndReceiptContract(boolean accept) {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 5);
            var requestedAt = f.clock.instant().plusSeconds(3600).toString();
            var fields = Map.of("id", "apt-history", "version", 0, "ownerId", BUYER.userId(),
                    "merchantId", f.merchant.id(), "lotId", lot.id(), "requestedAt", requestedAt,
                    "message", "original request", "state", "REQUESTED", "reply", "");
            var old = f.json.convertSnapshot(fields, Appointment.class);
            f.db.transact(tx -> {
                tx.save(old, -1);
                return null;
            });

            var key = f.key();
            var command = new AppointmentReplyRequestDTO(old.id(), "  original reply  ", accept);
            reject("FORBIDDEN", () -> f.appointments.appointmentReply(OTHER, key, command));
            reject("INVALID_REPLY", () -> f.appointments.appointmentReply(SELLER, key,
                    new AppointmentReplyRequestDTO(old.id(), " ", accept)));
            var result = f.appointments.appointmentReply(SELLER, key, command);
            var expected = new HashMap<String, Object>(fields);
            expected.put("version", 1);
            expected.put("state", accept ? "ACCEPTED" : "DECLINED");
            expected.put("reply", "  original reply  ");
            expected.put("contactPhone", "");
            assertEquals(f.json.encode(expected), f.json.encode(result));
            assertEquals(result, f.get(Appointment.class, old.id()));

            var receiptId = f.s.security.hash(SELLER.userId() + "\nReplyViewingAppointment\n" + key);
            var receipt = f.get(CommandReceipt.class, receiptId);
            assertEquals("Appointment", receipt.resultType());
            assertEquals("ReplyViewingAppointment", receipt.command());
            assertEquals(f.json.encode(expected), receipt.resultJson());
            assertEquals(f.s.security.hash(f.json.encode(command)), receipt.fingerprint());
            long receipts = f.count(CommandReceipt.class);
            long audits = f.count(AuditEntry.class);
            long events = f.count(InboxEntry.class);
            boolean replyEvent = ((MemoryUnitOfWork) f.db).allInboxEntries().stream()
                    .anyMatch(e -> e.eventType().equals("ViewingAppointmentReplied")
                            && e.targetId().equals(old.id())
                            && e.ownerId().equals(BUYER.userId()));
            assertTrue(replyEvent);
            reject("APPOINTMENT_ALREADY_REPLIED", () -> f.appointments.appointmentReply(SELLER, f.key(),
                    new AppointmentReplyRequestDTO(old.id(), "", !accept)));
            reject("IDEMPOTENCY_CONFLICT", () -> f.appointments.appointmentReply(SELLER, key,
                    new AppointmentReplyRequestDTO(old.id(), "changed", !accept)));
            assertEquals(result, f.appointments.appointmentReply(SELLER, key, command));
            assertEquals(receipts, f.count(CommandReceipt.class));
            assertEquals(audits, f.count(AuditEntry.class));
            assertEquals(events, f.count(InboxEntry.class));
            if (accept) {
                f.appointments.cancelAppointment(BUYER, f.key(), new AppointmentIdRequestDTO(old.id()));
                assertEquals(result, f.appointments.appointmentReply(SELLER, key, command));
                assertEquals("CANCELLED", f.get(Appointment.class, old.id()).state());
            }
        }
    }

    @Test
    void staleHistoricalRequestedRowCanBeDeclinedButNotAccepted() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 5);
            var fields = Map.of("id", "apt-stale", "version", 0, "ownerId", BUYER.userId(),
                    "merchantId", f.merchant.id(), "lotId", lot.id(), "requestedAt", "2026-04-01T09:00:00Z",
                    "message", "expired request", "state", "REQUESTED", "reply", "");
            var old = f.json.convertSnapshot(fields, Appointment.class);
            f.db.transact(tx -> {
                tx.save(old, -1);
                return null;
            });

            reject("INVALID_REPLY", () -> f.appointments.appointmentReply(SELLER, f.key(),
                    new AppointmentReplyRequestDTO(old.id(), " ", true)));
            reject("INVALID_APPOINTMENT_TIME", () -> f.appointments.appointmentReply(SELLER, f.key(),
                    new AppointmentReplyRequestDTO(old.id(), "同意过往预约", true)));
            var declined = f.appointments.appointmentReply(SELLER, f.key(),
                    new AppointmentReplyRequestDTO(old.id(), "预约时间已过，无法接待", false));
            assertEquals("DECLINED", declined.state());
            assertEquals(1L, declined.version());
        }
    }
}
