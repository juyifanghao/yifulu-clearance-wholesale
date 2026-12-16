package com.yifulu.market;

import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.operations.ReadView;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Locks the declared read-authorization matrix and its deliberate list/resource divergence. */
class ReadAccessMatrixTest {

    @Test
    void everyReadViewHasARule() {
        var matrix = ReadAccessPolicy.matrix();
        List<String> missing = new ArrayList<>();
        for (var view : ReadView.values()) {
            if (!matrix.containsKey(view.view())) {
                missing.add(view.view());
            }
        }
        assertTrue(missing.isEmpty(), "ReadView entries without an access rule: " + missing);
    }

    @Test
    void permissionSetsUseTheirScopePrefix() {
        for (var entry : ReadAccessPolicy.matrix().entrySet()) {
            var rule = entry.getValue();
            for (String permission : rule.platformList()) {
                assertTrue(permission.startsWith("platform."), entry.getKey() + " platformList has " + permission);
            }
            for (String permission : rule.platformResource()) {
                assertTrue(permission.startsWith("platform."), entry.getKey() + " platformResource has " + permission);
            }
            for (String permission : rule.merchant()) {
                assertTrue(permission.startsWith("merchant."), entry.getKey() + " merchant has " + permission);
            }
        }
    }

    @Test
    void shipmentListAndResourcePermissionsAreAligned() {
        var shipments = ReadAccessPolicy.matrix().get("shipments");
        assertEquals(Set.of("platform.order.read", "platform.aftersales.decide"), shipments.platformList());
        assertEquals(Set.of("platform.order.read", "platform.aftersales.decide"), shipments.platformResource());
        assertFalse(shipments.merchant().isEmpty());
    }

    @Test
    void criticalViewsKeepTheirExpectedPermissions() {
        var matrix = ReadAccessPolicy.matrix();
        assertEquals(Set.of("platform.order.read", "platform.aftersales.decide", "platform.payment.verify"),
                matrix.get("orders").platformList());
        assertEquals(Set.of("platform.payment.verify", "platform.reconciliation.read"),
                matrix.get("payments").platformList());
        assertEquals(Set.of("platform.aftersales.decide", "platform.payment.verify"),
                matrix.get("aftersales").platformList());
        assertEquals(Set.of("merchant.aftersales.read", "merchant.aftersales.review", "merchant.refund.request"),
                matrix.get("aftersales").merchant());
        assertEquals(Set.of("merchant.quote.read", "merchant.quote.reply", "merchant.clearance.edit"),
                matrix.get("appointments").merchant());
        assertEquals(Set.of("merchant.clearance.create", "merchant.clearance.edit", "merchant.inventory.read",
                "merchant.quote.read", "merchant.quote.reply"),
                matrix.get("lots").merchant());
        assertEquals(Set.of("platform.merchant.review"), matrix.get("storefronts").platformList());
        assertEquals(Set.of("platform.merchant.review"), matrix.get("storefronts").platformResource());
        assertEquals(PermissionCatalog.merchantAll(), matrix.get("storefronts").merchant());
    }
}
