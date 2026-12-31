package com.yifulu.market.infrastructure.security;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.Arrays;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/** Behavior-locking tests for {@link BackupArchiveCipher#parseKey} and {@link BackupArchiveCipher#decryptStream}. */
class CipherGovernanceBehaviorTest {
    private static final String BACKUP_KEY = "abcdef0123456789abcdef01234567890123456789abcdef0123456789abcdef";

    @Test
    void backupParseKeyValidatesHexAndBase64KeyLength() {
        assertEquals(32, BackupArchiveCipher.parseKey(BACKUP_KEY).length);
        assertThrows(IllegalArgumentException.class, () -> BackupArchiveCipher.parseKey(null));
        assertThrows(IllegalArgumentException.class, () -> BackupArchiveCipher.parseKey("   "));
        assertThrows(IllegalArgumentException.class, () -> BackupArchiveCipher.parseKey("not-valid-key!"));
        assertThrows(IllegalArgumentException.class, () -> BackupArchiveCipher.parseKey("abcd"));
    }

    @Test
    void backupDecryptStreamPreservesChunkBoundariesAndRejectsTamperingOrTruncation() throws Exception {
        byte[] key = BackupArchiveCipher.parseKey(BACKUP_KEY);
        String aad = "market_2026.sql.gz";

        // Round-trips: empty (0), exact 1-chunk (1024), exact 2-chunk (2048), multi-chunk non-boundary (2500), 5-chunk (5300)
        for (int len : new int[]{0, 1024, 2048, 2500, 5300}) {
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
