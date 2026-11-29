package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.AggregateTypes;
import com.yifulu.market.infrastructure.persistence.FileUnitOfWork;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.TreeMap;
import java.util.HashSet;
import java.util.Set;
import java.sql.DriverManager;
import java.sql.SQLException;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;

import static com.yifulu.market.verification.CoreVerification.*;

/** Run write and replay in separate JVMs, each with classes compiled from its own revision. */
public final class ModelMigrationProbe {
    public static void main(String[] args) throws Exception {
        if (args.length != 2 && args.length != 3)
            throw new IllegalArgumentException("Expected write|rotate|replay and a test directory");
        Path dir = Path.of(args[1]);
        Path database = dir.resolve("market.json");
        boolean write = args[0].equals("write");
        boolean mysql = args.length == 3 && args[2].equals("--mysql");
        if (args.length == 3 && !mysql)
            throw new IllegalArgumentException("Unknown storage option");
        boolean rotate = mysql && args[0].equals("rotate");
        if ((!write && !rotate && !args[0].equals("replay")) || write == Files.exists(dir.resolve("expected-order.json"))
                || (!mysql && write == Files.exists(database)))
            throw new IllegalArgumentException("write requires a fresh database, replay requires the original database");

        var codec = new RecordJsonCodec();
        if (mysql)
            checkSchema(write);
        var storage = mysql
                ? new JdbcUnitOfWork(System.getenv("MYSQL_TEST_URL"), System.getenv("MYSQL_TEST_USER"),
                        System.getenv("MYSQL_TEST_PASSWORD"), codec, AggregateEnvelopeCipher.fromKeyringSpec(
                                System.getenv("PII_KEYS"), System.getenv("PII_ACTIVE_KEY_ID"), codec, false))
                : new FileUnitOfWork(database, codec);
        try (var f = new Fixture(storage)) {
            if (rotate) {
                var status = storage.piiEncryptionStatus();
                eq(status.activeKeyId(), "rotated");
                eq(status.unencryptedCount(), 0L);
                yes(status.staleKeyCount() > 0L);
                eq(snapshot(f), Files.readString(dir.resolve("expected-state.json")));
                eq(encryptedSnapshotDigests(codec, "interop"), Files.readString(dir.resolve("encrypted-snapshots.json")));
                long changed = 0L;
                while (changed < status.staleKeyCount()) {
                    int batch = storage.reencryptSensitiveAggregates(7);
                    yes(batch > 0 && batch <= 7);
                    changed += batch;
                }
                eq(changed, status.staleKeyCount());
                yes(storage.piiEncryptionStatus().fullyEncrypted());
                eq(storage.reencryptSensitiveAggregates(7), 0);
                eq(snapshot(f), Files.readString(dir.resolve("expected-state.json")));
                Files.writeString(dir.resolve("rotated-snapshots.json"), encryptedSnapshotDigests(codec, "rotated"));
                System.out.printf("rotate rows=%d remaining=0 secondPass=0%n", changed);
                return;
            }
            Path quoteId = dir.resolve("quote-id");
            if (write) {
                var offer = f.offer(1, 1, 5);
                Files.writeString(quoteId, f.preview(BUYER, offer.id(), 2).id());
            }
            var command = new PlaceOrder(Files.readString(quoteId));
            var stateBefore = snapshot(f);
            var order = f.checkout.place(BUYER, "migration-order", command);
            verifyAppointment(f, dir, write, true);
            verifyAppointment(f, dir, write, false);
            verifyPayment(f, dir, write, true);
            verifyPayment(f, dir, write, false);
            Path result = dir.resolve("expected-order.json");
            Path stored = dir.resolve("expected-state.json");
            Path schema = dir.resolve("payload-schema");
            if (write) {
                yes(!snapshot(f).equals(stateBefore));
                Files.writeString(result, f.json.encode(order));
                Files.writeString(stored, snapshot(f));
                Files.writeString(schema, Integer.toString(AggregateTypes.PAYLOAD_SCHEMA_VERSION));
            } else {
                eq(Integer.toString(AggregateTypes.PAYLOAD_SCHEMA_VERSION), Files.readString(schema));
                eq(f.json.encode(order), Files.readString(result));
                eq(stateBefore, Files.readString(stored));
                eq(snapshot(f), stateBefore);
            }
            if (mysql) {
                String kid = storage.activeEncryptionKeyId();
                Path fingerprints = dir.resolve(kid.equals("rotated") ? "rotated-snapshots.json" : "encrypted-snapshots.json");
                String actual = encryptedSnapshotDigests(codec, kid);
                if (write)
                    Files.writeString(fingerprints, actual);
                else
                    eq(actual, Files.readString(fingerprints));
            }
            System.out.printf("%s %s; schema=%d, registered codes=%d%n", args[0], order.getClass().getName(),
                    AggregateTypes.PAYLOAD_SCHEMA_VERSION, AggregateTypes.ALL.size());
        }
    }

    private static void verifyAppointment(Fixture f, Path dir, boolean write, boolean accept) throws Exception {
        String key = accept ? "migration-accepted" : "migration-declined";
        Path id = dir.resolve(key + ".id");
        Path response = dir.resolve(key + ".json");
        if (write) {
            var lot = f.lot("PIECE", 5);
            var appointment = f.appointments.appointment(BUYER, f.key(),
                    new AppointmentCreate(lot.id(), f.time.instant().plusSeconds(3600), "request"));
            Files.writeString(id, appointment.id());
        }
        var command = new AppointmentReply(Files.readString(id), "  historical reply  ", accept);
        var reply = f.appointments.appointmentReply(SELLER, key, command);
        eq(reply.version(), 1L);
        eq(reply.state(), accept ? "ACCEPTED" : "DECLINED");
        eq(reply.reply(), command.reply());
        if (write) {
            Files.writeString(response, f.json.encode(reply));
            if (accept)
                f.appointments.cancelAppointment(BUYER, f.key(), new AppointmentId(reply.id()));
        } else {
            eq(f.json.encode(reply), Files.readString(response));
            reject("FORBIDDEN", () -> f.appointments.appointmentReply(OTHER, key, command));
            reject("IDEMPOTENCY_CONFLICT", () -> f.appointments.appointmentReply(SELLER, key,
                    new AppointmentReply(reply.id(), "changed", !accept)));
        }
    }

    private static java.sql.Connection connection() throws SQLException {
        return DriverManager.getConnection(System.getenv("MYSQL_TEST_URL"), System.getenv("MYSQL_TEST_USER"),
                System.getenv("MYSQL_TEST_PASSWORD"));
    }

    private static void verifyPayment(Fixture f, Path dir, boolean write, boolean timely) throws Exception {
        String key = timely ? "migration-at-deadline" : "migration-late";
        Path factFile = dir.resolve(key + ".fact");
        Path resultFile = dir.resolve(key + ".response");
        if (write) {
            var offer = f.offer(1, 1, 5);
            var order = f.order(offer.id(), 2);
            var payment = f.pay.create(BUYER, f.key(), new PaymentCreate(order.id(), "TEST"));
            eq(f.pay.cancel(BUYER, f.key(), new OrderId(order.id())).state(), "CLOSING");
            f.time.value = timely ? order.expiresAt() : order.expiresAt().plusNanos(1);
            var fact = new TestPayment(payment.id(), payment.amountCents(), payment.payeeRef(), key);
            var captured = f.pay.testConfirm(FINANCE, key, fact);
            eq(captured.state(), "SUCCEEDED");
            var updated = f.get(order.getClass(), order.id());
            if (timely) {
                eq(updated.paymentState(), "PAID");
            } else {
                eq(updated.state(), "PAYMENT_EXCEPTION");
                var refund = f.after.resolveLatePayment(FINANCE, f.key(), new LatePaymentRefund(order.id(), "late"));
                var confirm = new RefundConfirm(refund.id(), key + "-refund", refund.amountCents());
                f.after.confirmRefund(FINANCE_CHECKER, f.key(), confirm);
                eq(f.get(payment.getClass(), payment.id()).refundedCents(), order.totalCents());
            }
            Files.writeString(factFile, f.json.encode(fact));
            Files.writeString(resultFile, f.json.encode(captured));
        } else {
            var fact = f.json.decode(Files.readString(factFile), TestPayment.class);
            eq(f.json.encode(f.pay.testConfirm(FINANCE, key, fact)), Files.readString(resultFile));
        }
    }

    private static void checkSchema(boolean write) throws SQLException {
        try (var connection = connection(); var query = connection.createStatement();
                var rows = query.executeQuery("SELECT DATABASE(), (SELECT COUNT(*) FROM aggregate_snapshot), "
                        + "(SELECT COUNT(*) FROM unique_claim)")) {
            yes(rows.next());
            yes(rows.getString(1).endsWith("_test"));
            if (write) {
                eq(rows.getLong(2), 0L);
                eq(rows.getLong(3), 0L);
            } else {
                yes(rows.getLong(2) > 0);
            }
        }
    }

    private static String encryptedSnapshotDigests(RecordJsonCodec codec, String kid) throws SQLException {
        var digests = new TreeMap<String, String>();
        var encryptedTypes = new HashSet<String>();
        try (var connection = connection(); var query = connection.createStatement();
                var rows = query.executeQuery("SELECT aggregate_type,aggregate_id,SHA2(payload,256),"
                        + "JSON_UNQUOTE(JSON_EXTRACT(payload,'$._enc')),JSON_UNQUOTE(JSON_EXTRACT(payload,'$.kid')),version "
                        + "FROM aggregate_snapshot")) {
            while (rows.next()) {
                String type = rows.getString(1);
                digests.put(type + "/" + rows.getString(2), rows.getLong(6) + ":" + rows.getString(3));
                if (AggregateEnvelopeCipher.SENSITIVE_TYPES.contains(type)) {
                    eq(rows.getString(4), "AES-256-GCM");
                    eq(rows.getString(5), kid);
                    encryptedTypes.add(type);
                }
            }
        }
        yes(encryptedTypes.containsAll(Set.of("TradeOrder", "CheckoutQuote", "CommandReceipt")));
        var claims = new TreeMap<String, String>();
        try (var connection = connection(); var query = connection.createStatement();
                var rows = query.executeQuery("SELECT claim_namespace,claim_key,owner_id FROM unique_claim")) {
            while (rows.next())
                claims.put(codec.encode(java.util.List.of(rows.getString(1), rows.getString(2))), rows.getString(3));
        }
        yes(!claims.isEmpty());
        return codec.encode(java.util.List.of(digests, claims));
    }

    private static String snapshot(Fixture f) {
        return f.db.readOnly(tx -> {
            var rows = new TreeMap<String, Object>();
            for (var type : AggregateTypes.ALL) {
                rows.put(AggregateTypes.name(type), tx.query(type, Repository.Query.all()));
            }
            return f.json.encode(rows);
        });
    }
}
