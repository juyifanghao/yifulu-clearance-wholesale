package com.yifulu.market.verification;

import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class MaintenanceRouteContractTest {
    @Test
    void adminRoutesConstrainFieldsAndRejectOrdinaryAndRevokedSessions() {
        try (var fixture = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(fixture);
            fixture.identity.bootstrap("contract_admin", "ContractAdmin#12345");
            String admin = fixture.identity.login("contract_admin", "ContractAdmin#12345").token();
            String buyer = fixture.identity.register("contract_buyer", "ContractBuyer#12345").token();
            var routes = Map.of("run-jobs",
                    Set.of("expiredOrders", "deliveredEvents", "wechatSweep", "wechatShippingSweep"),
                    "pii-encryption-status",
                    Set.of("sensitiveTypeCount", "unencryptedCount", "staleKeyCount", "activeKeyId",
                            "allowPlaintextRead", "fullyEncrypted"),
                    "reencrypt-pii",
                    Set.of("reencrypted", "activeKeyId", "batchLimit", "remainingUnencrypted", "remainingStaleKey"));
            for (var route : routes.entrySet()) {
                var body = invoke(fixture, router, route.getKey(), admin, 200);
                assertEquals(Set.of("requestId", "data"), body.keySet());
                var data = assertInstanceOf(Map.class, body.get("data"));
                assertEquals(route.getValue(), data.keySet(), route.getKey());
                if (route.getKey().equals("run-jobs")) {
                    assertEquals(Set.of("checked", "failures", "abnormalRefunds"),
                            assertInstanceOf(Map.class, data.get("wechatSweep")).keySet());
                    assertEquals(Set.of("synced", "failed", "skipped"),
                            assertInstanceOf(Map.class, data.get("wechatShippingSweep")).keySet());
                }
                assertDenied(invoke(fixture, router, route.getKey(), buyer, 403), "FORBIDDEN");
            }
            fixture.identity.logout(admin);
            for (String route : routes.keySet())
                assertDenied(invoke(fixture, router, route, admin, 401), "UNAUTHORIZED");
        }
    }

    private static Map<?, ?> invoke(MarketTestWorld fixture, MockMvcApiDriver api, String route, String token,
            int status) {
        String method = route.equals("pii-encryption-status") ? "GET" : "POST";
        var response = api.send(method, "/api/admin/" + route, Map.of(),
                Map.of("authorization", "Bearer " + token), "", "local");
        assertEquals(status, response.status(), route);
        return (Map<?, ?>) fixture.json.parse(response.bodyText());
    }

    private static void assertDenied(Map<?, ?> response, String code) {
        assertEquals(code, response.get("code"));
        assertFalse(response.containsKey("data"));
    }
}
