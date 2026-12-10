package com.yifulu.market.verification;

import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.domain.shared.*;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class StableReceiptTypeTest {
    @AggregateCode("LegacyTradeFact")
    public record RenamedFact(String id, long version, String ownerId) implements Aggregate {}

    @Test
    void auditEventAndReceiptKeepTheirHistoricalIdentityWhenTheClassNameChanges() {
        try (var fixture = new MarketTestWorld()) {
            var support = fixture.s;
            var actor = MarketTestWorld.BUYER;
            var payload = Map.of("quantity", 2);
            var result = support.write(actor, "FrozenCommand", "receipt-1", payload, RenamedFact.class, tx -> {
            }, tx -> {
                var fact = new RenamedFact("sample", 0, actor.userId());
                support.emit(tx, actor, "FactCreated", fact);
                return fact;
            });
            var receiptId = support.security.hash(actor.userId() + "\nFrozenCommand\nreceipt-1");
            var receipt = fixture.get(CommandReceipt.class, receiptId);
            assertEquals("LegacyTradeFact", receipt.resultType());
            assertEquals(support.security.hash(fixture.json.encode(payload)), receipt.fingerprint());
            fixture.db.readOnly(tx -> {
                assertTrue(fixture.s.auditLogStore().listKeyset(null, null, 200).items().stream()
                        .anyMatch(entry -> entry.command().equals("FrozenCommand")
                                && entry.targetType().equals("LegacyTradeFact")));
                assertTrue(fixture.s.inboxStore().listByOwnerKeyset(actor.userId(), null, null, 200).items().stream()
                        .anyMatch(entry -> entry.eventType().equals("FactCreated")
                                && entry.targetId().equals("sample")));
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
