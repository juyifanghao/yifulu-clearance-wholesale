package com.yifulu.market.verification;

import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class PickupCountIT {
    @Test
    void countsOnlyActivePointsOnThePageAcrossJdbcChunks() throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            f.db.transact(tx -> {
                for (String merchant : List.of("page", "other", "outside")) {
                    String owner = "owner-" + merchant;
                    tx.save(new UserAccount(owner, 0, owner, "", "", Set.of(), true), -1);
                    tx.save(new Merchant(
                            merchant, 0, owner, "Pickup Merchant " + merchant, "ev-" + merchant,
                            Set.of("GENERAL"), Map.of(), "ACTIVE", "test", "payee-" + merchant,
                            false, SellerType.MERCHANT), -1);
                }
                for (int i = 0; i < 5; i++) {
                    String merchant = i == 4 ? "outside" : i == 3 ? "other" : "page";
                    tx.save(new PickupPoint("pickup-" + i, 0, merchant, "test point", "test address",
                            "00000000000", "", i != 2, Instant.EPOCH), -1);
                }
                return null;
            });
            var page = new LinkedHashSet<String>();
            page.add("page");
            // JDBC binds IDs in iteration order, 200 per statement.
            for (int i = 1; i < 200; i++)
                page.add("missing-" + i);
            page.add("other");
            f.db.readOnly(tx -> {
                assertEquals(Map.of(), tx.countByMerchant(PickupPoint.class, Set.of(), "ACTIVE"));
                assertEquals(Map.of("page", 2L, "other", 1L), tx.countByMerchant(PickupPoint.class, page, "ACTIVE"));
                return null;
            });
        });
    }
}
