package com.yifulu.market;
import org.junit.jupiter.api.Test;
import com.yifulu.market.verification.MySqlVerification;
class MySqlIT {
    @Test
    void persistentTransactions() throws Exception {
        MySqlVerification.main(new String[0]);
    }
}
