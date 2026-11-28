package com.yifulu.market.verification;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Repository;

import com.yifulu.market.domain.operations.model.aggregate.Records.*;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class StableReceiptTypeTest {
    @AggregateCode("LegacyTradeFact")
    public record RenamedFact(String id, long version) implements Aggregate {}

    @Test
    void auditEventAndReceiptKeepTheirHistoricalIdentityWhenTheClassNameChanges() {
        try (var fixture = new CoreVerification.Fixture()) {
            var support = fixture.s;
            var actor = CoreVerification.BUYER;
            var payload = Map.of("quantity", 2);
            var result = support.write(actor, "FrozenCommand", "receipt-1", payload, RenamedFact.class, tx -> {
            }, tx -> {
                var fact = new RenamedFact("sample", 0);
                support.emit(tx, actor, "FactCreated", fact);
                return fact;
            });
            var receiptId = support.security.hash(actor.userId() + "\nFrozenCommand\nreceipt-1");
            var receipt = fixture.get(CommandReceipt.class, receiptId);
            assertEquals("LegacyTradeFact", receipt.resultType());
            assertEquals(support.security.hash(fixture.json.encode(payload)), receipt.fingerprint());
            fixture.db.readOnly(tx -> {
                assertTrue(tx.query(AuditEntry.class, Repository.Query.all()).stream()
                        .anyMatch(entry -> entry.command().equals("FrozenCommand")
                                && entry.targetType().equals("LegacyTradeFact")));
                assertTrue(tx.query(OutboxEvent.class, Repository.Query.all()).stream()
                        .anyMatch(event -> event.eventType().equals("FactCreated")
                                && event.aggregateType().equals("LegacyTradeFact")));
                return null;
            });
            var replay = support.write(actor, "FrozenCommand", "receipt-1", payload, RenamedFact.class, tx -> {
            },
                    tx -> {
                        throw new AssertionError("Existing receipt must replay");
                    });
            assertEquals(result, replay);
        }
    }
}
