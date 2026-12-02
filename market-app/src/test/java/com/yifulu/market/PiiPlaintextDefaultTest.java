package com.yifulu.market;

import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Live mode must fail closed when the plaintext-read flag is absent. */
class PiiPlaintextDefaultTest {

    // SHA-256("test"), a non-constant 32-byte key that is not derived from any dev secret.
    private static final String KEY = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
    private final RecordJsonCodec codec = new RecordJsonCodec();

    private AggregateEnvelopeCipher cipher(boolean liveMode, Map<String, String> extra) {
        var env = new HashMap<String, String>();
        env.put("PII_KEYS", "prod:" + KEY);
        env.put("PII_ACTIVE_KEY_ID", "prod");
        env.putAll(extra);
        return AggregateEnvelopeCipher.fromEnvironment(env, liveMode, null, codec);
    }

    @Test
    void liveModeWithoutFlagIsFailClosed() {
        assertFalse(cipher(true, Map.of()).allowPlaintextRead());
    }

    @Test
    void devModeWithoutFlagKeepsPlaintextForLocalMigration() {
        assertTrue(cipher(false, Map.of()).allowPlaintextRead());
    }

    @Test
    void explicitFlagWinsInBothModes() {
        assertTrue(cipher(true, Map.of("PII_ALLOW_PLAINTEXT_READ", "true")).allowPlaintextRead());
        assertFalse(cipher(false, Map.of("PII_ALLOW_PLAINTEXT_READ", "false")).allowPlaintextRead());
    }
}
