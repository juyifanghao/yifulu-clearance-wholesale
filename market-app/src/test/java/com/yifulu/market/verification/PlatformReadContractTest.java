package com.yifulu.market.verification;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.cases.ReadView;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class PlatformReadContractTest {
    private static final Set<String> AUDIT_FIELDS = Set.of("id", "version", "ownerId", "merchantId", "command",
            "targetType", "targetId", "requestKey", "occurredAt");
    private static final Set<String> RECONCILIATION_FIELDS = Set.of("id", "version", "ownerId", "merchantId",
            "createdAt", "sourceReference", "mismatches", "comparedRows", "periodStart", "periodEnd", "channel",
            "payeeRef",
            "comparedPayments", "comparedRefunds", "status");
    private static final Set<String> OUTBOX_FIELDS = Set.of("id", "version", "merchantId", "eventType", "aggregateType",
            "aggregateId", "aggregateVersion", "actorId", "occurredAt", "payload", "state", "attempts",
            "nextAttemptAt");

    @Test
    void auditAndReconciliationRecheckTheCurrentRoleForListAndDetail() {
        try (var fixture = new MarketTestWorld()) {
            var router = router(fixture);
            var reviewer = fixture.identity.register("ledger_reader", "LedgerReader#12345");
            var other = fixture.identity.register("ledger_buyer", "LedgerBuyer#12345");
            fixture.reconciliation.reconcile(FINANCE, fixture.key(), new ReconcileRequestDTO(fixture.merchant.id(),
                    "read-contract", List.of()));
            var role = fixture.authorization.create(ADMIN, fixture.key(), new RoleCreateRequestDTO("PLATFORM", "",
                    "STATEMENT_AUDITOR", "Statement auditor",
                    Set.of("platform.audit.read", "platform.reconciliation.read")));
            fixture.authorization.bind(ADMIN, fixture.key(), new RoleBindingChangeRequestDTO(reviewer.userId(),
                    role.id(), "PLATFORM", "", true));
            var ids = new LinkedHashMap<String, String>();
            for (var view : Map.of("audit", AUDIT_FIELDS, "reconciliation", RECONCILIATION_FIELDS).entrySet()) {
                Map<?, ?> row = firstRow(fixture, router, reviewer.token(), view.getKey(), view.getValue());
                String id = (String) row.get("id");
                ids.put(view.getKey(), id);
                assertEquals(row, ok(fixture, router, detail(reviewer.token(), view.getKey(), id)));
                denied(fixture, router, page(other.token(), view.getKey()), 403, "FORBIDDEN");
                denied(fixture, router, detail(other.token(), view.getKey(), id), 404, "NOT_FOUND");
            }
            fixture.authorization.bind(ADMIN, fixture.key(), new RoleBindingChangeRequestDTO(reviewer.userId(),
                    role.id(), "PLATFORM", "", false));
            for (var view : ids.entrySet()) {
                denied(fixture, router, page(reviewer.token(), view.getKey()), 403, "FORBIDDEN");
                denied(fixture, router, detail(reviewer.token(), view.getKey(), view.getValue()), 404, "NOT_FOUND");
            }
        }
    }

    @Test
    void outboxListAndDetailExposeOnlyTheAuthorizedEventShape() {
        try (var fixture = new MarketTestWorld()) {
            var router = router(fixture);
            fixture.identity.bootstrap("outbox_admin", "OutboxAdmin#12345");
            var admin = fixture.identity.login("outbox_admin", "OutboxAdmin#12345");
            var buyer = fixture.identity.register("outbox_customer", "OutboxBuyer#12345");
            var row = firstRow(fixture, router, admin.token(), "outbox", OUTBOX_FIELDS);
            String id = (String) row.get("id");
            assertEquals(row, ok(fixture, router, detail(admin.token(), "outbox", id)));
            assertEquals(Set.of("ownerId"), assertInstanceOf(Map.class, row.get("payload")).keySet());
            denied(fixture, router, page(buyer.token(), "outbox"), 403, "FORBIDDEN");
            denied(fixture, router, detail(buyer.token(), "outbox", id), 404, "NOT_FOUND");
            fixture.identity.logout(admin.token());
            denied(fixture, router, page(admin.token(), "outbox"), 401, "UNAUTHORIZED");
            denied(fixture, router, detail(admin.token(), "outbox", id), 401, "UNAUTHORIZED");
        }
    }

    @Test
    void allReadViewsRejectARevokedSessionBeforeReturningData() {
        try (var fixture = new MarketTestWorld()) {
            var router = router(fixture);
            var buyer = fixture.identity.register("revoked_reader", "RevokedReader#12345");
            fixture.identity.logout(buyer.token());
            for (var view : ReadView.values()) {
                denied(fixture, router, page(buyer.token(), view.view()), 401, "UNAUTHORIZED");
                denied(fixture, router, detail(buyer.token(), view.view(), "resource"), 401, "UNAUTHORIZED");
            }
        }
    }

    private static MockMvcApiDriver router(MarketTestWorld fixture) {
        return MockMvcApiDriver.of(fixture);
    }
    private record ReadCall(String path, Map<String, String> query, String token) {}
    private static ReadCall page(String token, String view) {
        return new ReadCall("/api/query", Map.of("view", view, "scope", "platform"), token);
    }
    private static ReadCall detail(String token, String view, String id) {
        return new ReadCall("/api/resources/" + view + "/" + id, Map.of(), token);
    }
    private static Map<?, ?> firstRow(MarketTestWorld fixture, MockMvcApiDriver api, String token, String view,
            Set<String> fields) {
        var result = ok(fixture, api, page(token, view));
        var items = assertInstanceOf(List.class, result.get("items"));
        assertFalse(items.isEmpty(), view);
        for (Object item : items)
            assertEquals(fields, assertInstanceOf(Map.class, item).keySet(), view);
        return (Map<?, ?>) items.get(0);
    }
    private static Map<?, ?> ok(MarketTestWorld fixture, MockMvcApiDriver api, ReadCall request) {
        return assertInstanceOf(Map.class, envelope(fixture, api, request, 200).get("data"));
    }
    private static void denied(MarketTestWorld fixture, MockMvcApiDriver api, ReadCall request, int status,
            String code) {
        var response = envelope(fixture, api, request, status);
        assertEquals(code, response.get("code"), request.path());
        assertFalse(response.containsKey("data"), request.path());
    }
    private static Map<?, ?> envelope(MarketTestWorld fixture, MockMvcApiDriver api, ReadCall request, int status) {
        var response = api.get(request.path(), request.query(), request.token());
        assertEquals(status, response.status(), request.path() + " " + request.query());
        return assertInstanceOf(Map.class, fixture.json.parse(response.bodyText()));
    }
}
