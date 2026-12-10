package com.yifulu.market;

import com.yifulu.market.app.MarketRuntimeConfig;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Live mode must fail closed when the plaintext-read flag is absent. */
class PiiPlaintextDefaultTest {

    @Test
    void liveModeWithoutFlagIsFailClosed() {
        assertFalse(MarketRuntimeConfig.parseAllowPlaintextRead(Map.of(), true));
    }

    @Test
    void devModeWithoutFlagKeepsPlaintextForLocalMigration() {
        assertTrue(MarketRuntimeConfig.parseAllowPlaintextRead(Map.of(), false));
    }

    @Test
    void explicitFlagWinsInBothModes() {
        assertTrue(MarketRuntimeConfig.parseAllowPlaintextRead(Map.of("PII_ALLOW_PLAINTEXT_READ", "true"), true));
        assertFalse(MarketRuntimeConfig.parseAllowPlaintextRead(Map.of("PII_ALLOW_PLAINTEXT_READ", "false"), false));
        assertThrows(
                IllegalArgumentException.class,
                () -> MarketRuntimeConfig.parseAllowPlaintextRead(Map.of("PII_ALLOW_PLAINTEXT_READ", "maybe"), true));
    }
}
