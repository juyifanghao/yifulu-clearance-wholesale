package com.yifulu.market.infrastructure.security;

import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Behavior-locking tests for {@link AggregateEnvelopeCipher#fromEnvironment} and {@link BackupArchiveCipher#decryptStream}. */
class CipherGovernanceBehaviorTest {
    private static final String KEY_1 = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String KEY_2 = "f0e1d2c3b4a5968778695a4b3c2d1e0f0f1e2d3c4b5a69788796a5b4c3d2e1f0";
    private static final String BACKUP_KEY = "abcdef0123456789abcdef01234567890123456789abcdef0123456789abcdef";
    private static final String CONST_KEY = "aa".repeat(32);
    private static final String PICKUP_SECRET = "test-pickup-secret-material-do-not-leak-0001";
    private static final String DEFAULT_TEST_SECRET = "default-dev-pickup-secret-seed-00000000";

    private final RecordJsonCodec codec = new RecordJsonCodec();

    private static String hmacHex(String secret) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return HexFormat.of().formatHex(mac.doFinal("market-pii-envelope-v1".getBytes(StandardCharsets.UTF_8)));
    }

    private static void assertNoKeyMaterialLeaked(Throwable ex, String... secrets) {
        String msg = ex.getMessage() == null ? "" : ex.getMessage();
        for (String secret : secrets) {
            assertFalse(msg.contains(secret), "Exception message must never leak key material: " + msg);
        }
    }

    @Test
    void envelopeFromEnvironmentEnforcesDevFallbackLiveGuardsKeySeparationAndActiveKeyResolution() throws Exception {
        String derivedFromPickupHex = hmacHex(PICKUP_SECRET);
        String derivedFromDefaultHex = hmacHex(DEFAULT_TEST_SECRET);

        // Dev fallback: valid pickup secret with absent or explicit dev-derived active kid
        var dev = AggregateEnvelopeCipher.fromEnvironment(Map.of(), false, PICKUP_SECRET, codec);
        assertEquals(AggregateEnvelopeCipher.DEV_KEY_ID, dev.activeKeyId());
        assertTrue(dev.allowPlaintextRead());
        var devExplicit = AggregateEnvelopeCipher.fromEnvironment(
                Map.of("PII_ACTIVE_KEY_ID", " dev-derived "), false, PICKUP_SECRET, codec);
        assertEquals(AggregateEnvelopeCipher.DEV_KEY_ID, devExplicit.activeKeyId());

        // Dev fallback rejections
        assertTrue(assertThrows(IllegalArgumentException.class, () -> AggregateEnvelopeCipher.fromEnvironment(
                Map.of("PII_ACTIVE_KEY_ID", "k1"), false, PICKUP_SECRET, codec))
                .getMessage().contains("PII_ACTIVE_KEY_ID cannot be set without PII_KEYS"));
        assertTrue(assertThrows(IllegalArgumentException.class, () -> AggregateEnvelopeCipher.fromEnvironment(
                Map.of(), false, "too-short", codec))
                .getMessage().contains("PICKUP_SECRET must be at least 32 characters"));
        IllegalArgumentException devCollision = assertThrows(IllegalArgumentException.class,
                () -> AggregateEnvelopeCipher.fromEnvironment(
                        Map.of(BackupArchiveCipher.ENV_KEY_NAME, derivedFromPickupHex), false, PICKUP_SECRET, codec));
        assertTrue(devCollision.getMessage().contains("cryptographically separate"));
        assertNoKeyMaterialLeaked(devCollision, derivedFromPickupHex, PICKUP_SECRET);

        // Live mode & keyring material guards
        assertTrue(assertThrows(IllegalArgumentException.class, () -> AggregateEnvelopeCipher.fromEnvironment(
                Map.of(), true, PICKUP_SECRET, codec))
                .getMessage().contains("LIVE_MODE=true requires explicit PII_KEYS"));
        assertTrue(assertThrows(IllegalArgumentException.class, () -> AggregateEnvelopeCipher.fromEnvironment(
                Map.of("PII_KEYS", "dev-derived:" + KEY_1, "PII_ACTIVE_KEY_ID", "dev-derived"),
                true, PICKUP_SECRET, codec))
                .getMessage().contains("forbids reserved key ID"));

        IllegalArgumentException keyCollision = assertThrows(IllegalArgumentException.class,
                () -> AggregateEnvelopeCipher.fromEnvironment(
                        Map.of("PII_KEYS", "k1:" + KEY_1, BackupArchiveCipher.ENV_KEY_NAME, KEY_1),
                        false, PICKUP_SECRET, codec));
        assertTrue(keyCollision.getMessage().contains("must not reuse BACKUP_ENCRYPTION_KEY"));
        assertNoKeyMaterialLeaked(keyCollision, KEY_1);

        IllegalArgumentException constEx = assertThrows(IllegalArgumentException.class,
                () -> AggregateEnvelopeCipher.fromEnvironment(
                        Map.of("PII_KEYS", "k1:" + CONST_KEY, "PII_ACTIVE_KEY_ID", "k1"), true, PICKUP_SECRET, codec));
        assertTrue(constEx.getMessage().contains("constant-byte key"));
        assertNoKeyMaterialLeaked(constEx, CONST_KEY);

        IllegalArgumentException pickupDerivedEx = assertThrows(IllegalArgumentException.class,
                () -> AggregateEnvelopeCipher.fromEnvironment(
                        Map.of("PII_KEYS", "k1:" + derivedFromPickupHex, "PII_ACTIVE_KEY_ID", "k1"),
                        true, PICKUP_SECRET, codec));
        assertTrue(pickupDerivedEx.getMessage().contains("dev-derived key material"));
        assertNoKeyMaterialLeaked(pickupDerivedEx, derivedFromPickupHex, PICKUP_SECRET);

        IllegalArgumentException defaultDerivedEx = assertThrows(IllegalArgumentException.class,
                () -> AggregateEnvelopeCipher.fromEnvironment(
                        Map.of("PII_KEYS", "k1:" + derivedFromDefaultHex, "PII_ACTIVE_KEY_ID", "k1"),
                        true, null, codec));
        assertTrue(defaultDerivedEx.getMessage().contains("dev-derived key material"));
        assertNoKeyMaterialLeaked(defaultDerivedEx, derivedFromDefaultHex);

        // Active key resolution across single/multi/dev/live
        var singleDev = AggregateEnvelopeCipher.fromEnvironment(
                Map.of("PII_KEYS", "k1:" + KEY_1, BackupArchiveCipher.ENV_KEY_NAME, BACKUP_KEY),
                false, PICKUP_SECRET, codec);
        assertEquals("k1", singleDev.activeKeyId());
        assertTrue(assertThrows(IllegalArgumentException.class, () -> AggregateEnvelopeCipher.fromEnvironment(
                Map.of("PII_KEYS", "k1:" + KEY_1), true, PICKUP_SECRET, codec))
                .getMessage().contains("Missing PII_ACTIVE_KEY_ID"));
        assertTrue(assertThrows(IllegalArgumentException.class, () -> AggregateEnvelopeCipher.fromEnvironment(
                Map.of("PII_KEYS", "k1:" + KEY_1 + ",k2:" + KEY_2), false, PICKUP_SECRET, codec))
                .getMessage().contains("Missing PII_ACTIVE_KEY_ID"));
        assertTrue(assertThrows(IllegalArgumentException.class, () -> AggregateEnvelopeCipher.fromEnvironment(
                Map.of("PII_KEYS", "k1:" + KEY_1, "PII_ACTIVE_KEY_ID", "k9"), false, PICKUP_SECRET, codec))
                .getMessage().contains("PII_ACTIVE_KEY_ID not found in PII_KEYS: k9"));
        var multiLive = AggregateEnvelopeCipher.fromEnvironment(
                Map.of("PII_KEYS", "k1:" + KEY_1 + ",k2:" + KEY_2, "PII_ACTIVE_KEY_ID", " k2 ",
                        BackupArchiveCipher.ENV_KEY_NAME, BACKUP_KEY),
                true, PICKUP_SECRET, codec);
        assertEquals("k2", multiLive.activeKeyId());
        assertFalse(multiLive.allowPlaintextRead());
    }

    @Test
    void backupDecryptStreamPreservesChunkBoundariesAndRejectsTamperingOrTruncation() throws Exception {
        byte[] key = BackupArchiveCipher.parseKey(BACKUP_KEY);
        String aad = "market_2026.sql.gz";

        // Round-trips: empty (0), exact 1-chunk (1024), exact 2-chunk (2048), multi-chunk non-boundary (2500)
        for (int len : new int[]{0, 1024, 2048, 2500}) {
            byte[] plain = new byte[len];
            for (int i = 0; i < len; i++) {
                plain[i] = (byte) ((i * 31 + 7) & 0xFF);
            }
            byte[] enc = encrypt(plain, key, aad, 1024);
            assertArrayEquals(plain, decrypt(enc, key, aad));
        }

        // Key and AAD validation
        assertThrows(IllegalArgumentException.class, () -> decrypt(new byte[0], new byte[16], aad));
        assertEquals(BackupArchiveCipher.FAILURE_CODE,
                assertThrows(IllegalStateException.class, () -> decrypt(new byte[0], key, "   ")).getMessage());

        // Header checks: wrong magic, truncated header, out-of-range chunk sizes
        byte[] twoChunk = encrypt(new byte[1500], key, aad, 1024);
        byte[] badMagic = twoChunk.clone();
        badMagic[7] = '2';
        assertFailDecrypt(badMagic, key, aad);
        assertFailDecrypt(Arrays.copyOf(twoChunk, 12), key, aad);
        assertFailDecrypt(Arrays.copyOf(twoChunk, 24), key, aad); // EOF on first chunk length (prefetched < 0)

        byte[] smallChunkHdr = twoChunk.clone();
        ByteBuffer.wrap(smallChunkHdr, 20, 4).putInt(512);
        assertFailDecrypt(smallChunkHdr, key, aad);
        byte[] hugeChunkHdr = twoChunk.clone();
        ByteBuffer.wrap(hugeChunkHdr, 20, 4).putInt(16 * 1024 * 1024 + 1);
        assertFailDecrypt(hugeChunkHdr, key, aad);

        // Chunk framing checks: invalid ctLen (<16 or >chunkSize+16), truncated ct, truncated 2nd chunk length
        int firstCtLen = ByteBuffer.wrap(twoChunk, 24, 4).getInt();
        int secondChunkOffset = 24 + 4 + firstCtLen;
        byte[] tinyCtLen = twoChunk.clone();
        ByteBuffer.wrap(tinyCtLen, 24, 4).putInt(15);
        assertFailDecrypt(tinyCtLen, key, aad);
        byte[] oversizeCtLen = twoChunk.clone();
        ByteBuffer.wrap(oversizeCtLen, 24, 4).putInt(1024 + 17);
        assertFailDecrypt(oversizeCtLen, key, aad);
        assertFailDecrypt(Arrays.copyOf(twoChunk, 24 + 4 + firstCtLen - 1), key, aad); // truncated ct
        assertFailDecrypt(Arrays.copyOf(twoChunk, secondChunkOffset), key, aad); // missing final chunk
        assertFailDecrypt(Arrays.copyOf(twoChunk, secondChunkOffset + 2), key, aad); // truncated 2nd length

        // Wrong AAD, swapped chunks, and trailing garbage after final chunk
        assertFailDecrypt(twoChunk, key, "other.sql.gz");
        byte[] withTrailing = Arrays.copyOf(twoChunk, twoChunk.length + 1);
        withTrailing[withTrailing.length - 1] = 0x42;
        assertFailDecrypt(withTrailing, key, aad);
        byte[] swapped = twoChunk.clone();
        int secondLen = twoChunk.length - secondChunkOffset;
        System.arraycopy(twoChunk, secondChunkOffset, swapped, 24, secondLen);
        System.arraycopy(twoChunk, 24, swapped, 24 + secondLen, 4 + firstCtLen);
        assertFailDecrypt(swapped, key, aad);
    }

    private static byte[] encrypt(byte[] plain, byte[] key, String aad, int chunkSize) throws Exception {
        var out = new ByteArrayOutputStream();
        BackupArchiveCipher.encryptStream(new ByteArrayInputStream(plain), out, key, aad, chunkSize);
        return out.toByteArray();
    }

    private static byte[] decrypt(byte[] enc, byte[] key, String aad) throws Exception {
        var out = new ByteArrayOutputStream();
        BackupArchiveCipher.decryptStream(new ByteArrayInputStream(enc), out, key, aad);
        return out.toByteArray();
    }

    private static void assertFailDecrypt(byte[] enc, byte[] key, String aad) {
        IllegalStateException ex = assertThrows(IllegalStateException.class, () -> decrypt(enc, key, aad));
        assertEquals(BackupArchiveCipher.FAILURE_CODE, ex.getMessage());
    }
}
