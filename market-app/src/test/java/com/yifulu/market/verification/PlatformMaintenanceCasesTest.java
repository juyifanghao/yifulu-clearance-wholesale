package com.yifulu.market.verification;

import com.yifulu.market.cases.operations.PlatformMaintenanceCases;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.shared.Repository;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class PlatformMaintenanceCasesTest {
    @Test
    void directUseCaseReportsAndAuditsEffectiveLimits() {
        try (var fixture = new MarketTestWorld()) {
            var maintenance = new PlatformMaintenanceCases(fixture.s);
            assertEquals(1, maintenance.reencrypt(ADMIN, 0).batchLimit());
            assertEquals(1000, maintenance.reencrypt(ADMIN, 1001).batchLimit());
            var auditEntries = fixture.db.readOnly(
                    tx -> fixture.s.auditLogStore().listKeyset(null, null, 200).items())
                    .stream().filter(entry -> entry.command().equals("ReencryptSensitiveAggregates")).toList();
            assertEquals(2, auditEntries.size());
            assertTrue(auditEntries.stream().anyMatch(entry -> entry.requestKey().startsWith("batchLimit=1,")));
            assertTrue(auditEntries.stream().anyMatch(entry -> entry.requestKey().startsWith("batchLimit=1000,")));
        }
    }
}
