package com.yifulu.market.verification;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.types.BusinessException;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class LegacyClearanceRestockIT {
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void conflictingUnitOrTagCanReleaseOnlyOnce(boolean sameSourceUnit) throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var history = LegacyClearanceRestockTest.prepare(f);
            var pool = Executors.newFixedThreadPool(2);
            var start = new CyclicBarrier(2);
            var results = new ArrayList<Future<String>>();
            try {
                String batchPhoto = LegacyClearanceRestockTest.photo(f, 1);
                for (int i = 0; i < 2; i++) {
                    var command = history.unit(sameSourceUnit ? 1 : i + 1, sameSourceUnit ? "TAG-" + i : "TAG",
                            batchPhoto);
                    String key = f.key();
                    results.add(pool.submit(() -> {
                        start.await(10, TimeUnit.SECONDS);
                        try {
                            f.inventory.verifyLegacyRestockUnit(SUPPORT, key, command);
                            return "APPLIED";
                        } catch (BusinessException ex) {
                            return ex.code();
                        }
                    }));
                }
                assertEquals(Set.of("APPLIED", "UNIQUE_CLAIM_CONFLICT"),
                        Set.of(results.get(0).get(30, TimeUnit.SECONDS), results.get(1).get(30, TimeUnit.SECONDS)));
                var stock = f.get(InventoryItem.class, history.stock());
                assertEquals(1, stock.frozenLegacyRestockQuota());
                assertEquals(1, stock.refundRestockQuota());
            } finally {
                pool.shutdownNow();
            }
        });
    }
}
