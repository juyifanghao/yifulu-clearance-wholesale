package com.yifulu.market.verification;

import org.junit.jupiter.api.Test;

class HistoricalRefundSourceIT {
    @Test
    void twoIndependentCasesCannotAssignTheSameUnshippedUnit() throws Exception {
        IsolatedFulfillmentDatabase.verify(HistoricalRefundSourceTest::raceForOneUnit);
    }
}
