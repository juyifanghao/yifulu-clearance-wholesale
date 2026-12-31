package com.yifulu.market.infrastructure.crypto;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

/** 字段级加密内核（FieldAad / FieldCipher / BlindIndexHasher）离线单元测试。 */
class FieldCryptoUnitTest {
    private static final String AES_KEY_1_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String AES_KEY_2_HEX = "f0e1d2c3b4a5968778695a4b3c2d1e0f0f1e2d3c4b5a69788796a5b4c3d2e1f0";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";

    @Test
    void fieldAadPreventsConcatenationCollisionsAndRejectsBlankSegments() {
        byte[] first = FieldAad.encode("a_b", "c", "d");
        byte[] second = FieldAad.encode("a", "b_c", "d");
        byte[] colonFirst = FieldAad.encode("a:b", "c", "d");
        byte[] colonSecond = FieldAad.encode("a", "b:c", "d");

        assertFalse(Arrays.equals(first, second), "长度前缀编码必须区分 (a_b, c, d) 与 (a, b_c, d)");
        assertFalse(Arrays.equals(colonFirst, colonSecond), "长度前缀编码必须区分含冒号的边界切分");
        assertArrayEquals(first, new FieldAad("a_b", "c", "d").toBytes());

        byte[] utf8A = FieldAad.encode("用户表", "行_1", "手机");
        byte[] utf8B = FieldAad.encode("用户表", "行", "_1手机");
        assertFalse(Arrays.equals(utf8A, utf8B));

        FieldCryptoException ex = assertThrows(FieldCryptoException.class, () -> FieldAad.encode(" ", "pk1", "col"));
        assertEquals(FieldCryptoErrorCode.INVALID_AAD, ex.errorCode());
    }

    @Test
    void fieldCipherSupportsKeyRotationAndBlocksCrossRowColumnTableTampering() {
        FieldCipher k1Cipher = FieldCipher.fromKeyringSpec("k1:" + AES_KEY_1_HEX, "k1");
        String cipherA1 = k1Cipher.encrypt("trade_order", "ord_user_a", "phone_enc", "13857409988");
        String cipherA2 = k1Cipher.encrypt("trade_order", "ord_user_a", "phone_enc", "13857409988");

        assertTrue(cipherA1.startsWith("v1:k1:"));
        assertNotEquals(cipherA1, cipherA2, "每次加密必须使用独立随机 96-bit IV");
        assertEquals("13857409988", k1Cipher.decrypt("trade_order", "ord_user_a", "phone_enc", cipherA1));

        // 跨行搬运攻击（将用户 A 的加密手机号复制到用户 B 的行）
        FieldCryptoException crossRowEx = assertThrows(
                FieldCryptoException.class,
                () -> k1Cipher.decrypt("trade_order", "ord_user_b", "phone_enc", cipherA1));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, crossRowEx.errorCode());

        // 跨列搬运攻击（将 phone_enc 密文复制到 address_enc 列）
        FieldCryptoException crossColEx = assertThrows(
                FieldCryptoException.class,
                () -> k1Cipher.decrypt("trade_order", "ord_user_a", "address_enc", cipherA1));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, crossColEx.errorCode());

        // 跨表搬运攻击（将 trade_order 密文复制到 checkout_quote 表）
        FieldCryptoException crossTableEx = assertThrows(
                FieldCryptoException.class,
                () -> k1Cipher.decrypt("checkout_quote", "ord_user_a", "phone_enc", cipherA1));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, crossTableEx.errorCode());

        // 密文比特篡改拦截
        String[] parts = cipherA1.split(":");
        byte[] rawCombined = Base64.getDecoder().decode(parts[2]);
        rawCombined[rawCombined.length - 1] ^= 0x01;
        String bitFlipped = parts[0] + ":" + parts[1] + ":" + Base64.getEncoder().encodeToString(rawCombined);
        FieldCryptoException tamperEx = assertThrows(
                FieldCryptoException.class,
                () -> k1Cipher.decrypt("trade_order", "ord_user_a", "phone_enc", bitFlipped));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, tamperEx.errorCode());

        // 多密钥轮换：k1+k2 环以 k2 为主密钥，既可解 k1 旧密文，也可生成 k2 新密文
        FieldCipher dualCipher = FieldCipher.fromKeyringSpec(
                "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
        assertTrue(dualCipher.needsRotation(cipherA1));
        assertEquals("13857409988", dualCipher.decrypt("trade_order", "ord_user_a", "phone_enc", cipherA1));

        String rotatedCipher = dualCipher.encrypt("trade_order", "ord_user_a", "phone_enc", "13857409988");
        assertTrue(rotatedCipher.startsWith("v1:k2:"));
        assertFalse(dualCipher.needsRotation(rotatedCipher));

        // 退役 k1 后仅保留 k2：新密文正常解密，旧 k1 密文报 UNKNOWN_KEY_ID
        FieldCipher k2OnlyCipher = FieldCipher.fromKeyringSpec("k2:" + AES_KEY_2_HEX, "k2");
        assertEquals("13857409988", k2OnlyCipher.decrypt("trade_order", "ord_user_a", "phone_enc", rotatedCipher));
        FieldCryptoException unknownKeyEx = assertThrows(
                FieldCryptoException.class,
                () -> k2OnlyCipher.decrypt("trade_order", "ord_user_a", "phone_enc", cipherA1));
        assertEquals(FieldCryptoErrorCode.UNKNOWN_KEY_ID, unknownKeyEx.errorCode());
    }

    @Test
    void fieldCipherValidatesKeyringAndNullableHelpers() {
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + AES_KEY_1_HEX, "k1");
        assertNull(cipher.encryptNullable("user_account", "u1", "open_id_enc", null));
        assertNull(cipher.decryptNullable("user_account", "u1", "open_id_enc", null));

        FieldCryptoException malformedEx = assertThrows(
                FieldCryptoException.class,
                () -> cipher.decrypt("user_account", "u1", "login_enc", "v2:k1:abc"));
        assertEquals(FieldCryptoErrorCode.MALFORMED_CIPHERTEXT, malformedEx.errorCode());

        FieldCryptoException badLenEx = assertThrows(
                FieldCryptoException.class,
                () -> FieldCipher.fromKeyring(Map.of("k1", new byte[16]), "k1"));
        assertEquals(FieldCryptoErrorCode.INVALID_KEYRING, badLenEx.errorCode());
    }

    @Test
    void blindIndexHasherEnforcesKeySeparationAndNormalizesByScope() {
        byte[] aesKey1 = HexFormat.of().parseHex(AES_KEY_1_HEX);
        byte[] aesKey2 = HexFormat.of().parseHex(AES_KEY_2_HEX);
        byte[] hmacKey = HexFormat.of().parseHex(HMAC_KEY_HEX);

        FieldCipher dualCipher = FieldCipher.fromKeyring(Map.of("k1", aesKey1, "k2", aesKey2), "k2");

        // 复用主 AES 密钥或历史 AES 密钥均必须立即拒绝
        FieldCryptoException reuseActive = assertThrows(
                FieldCryptoException.class,
                () -> BlindIndexHasher.create(aesKey2, dualCipher));
        assertEquals(FieldCryptoErrorCode.KEY_SEPARATION_VIOLATION, reuseActive.errorCode());

        FieldCryptoException reuseRetired = assertThrows(
                FieldCryptoException.class,
                () -> BlindIndexHasher.create(aesKey1, dualCipher));
        assertEquals(FieldCryptoErrorCode.KEY_SEPARATION_VIOLATION, reuseRetired.errorCode());

        FieldCryptoException reuseList = assertThrows(
                FieldCryptoException.class,
                () -> BlindIndexHasher.create(aesKey1, List.of(aesKey1, aesKey2)));
        assertEquals(FieldCryptoErrorCode.KEY_SEPARATION_VIOLATION, reuseList.errorCode());

        // 禁止隔离密钥集合包含 null 或非 32 字节密钥，防止静默跳过隔离校验
        List<byte[]> listWithNull = java.util.Arrays.asList(aesKey1, null);
        FieldCryptoException nullForbidden = assertThrows(
                FieldCryptoException.class,
                () -> BlindIndexHasher.create(hmacKey, listWithNull));
        assertEquals(FieldCryptoErrorCode.INVALID_KEYRING, nullForbidden.errorCode());

        FieldCryptoException shortForbidden = assertThrows(
                FieldCryptoException.class,
                () -> BlindIndexHasher.create(hmacKey, List.of(new byte[16])));
        assertEquals(FieldCryptoErrorCode.INVALID_KEYRING, shortForbidden.errorCode());

        // 独立密钥构造成功并校验各域归一化规则与 64 位小写 Hex 输出
        BlindIndexHasher hasher = BlindIndexHasher.create(hmacKey, dualCipher);
        String phoneNormA = hasher.hash(BlindIndexScope.PHONE, " 138-5740 9988 ");
        String phoneNormB = hasher.hash(BlindIndexScope.PHONE, "13857409988");
        assertEquals(phoneNormA, phoneNormB);
        assertTrue(phoneNormA.matches("^[0-9a-f]{64}$"));

        assertEquals(
                hasher.hash(BlindIndexScope.LOGIN, " Alice.Buyer@Corp.CN "),
                hasher.hash(BlindIndexScope.LOGIN, "alice.buyer@corp.cn"));
        assertEquals(
                hasher.hash(BlindIndexScope.TAX_ID, " 9133 0402-ma28a7766k "),
                hasher.hash(BlindIndexScope.TAX_ID, "91330402MA28A7766K"));
        assertEquals(
                hasher.hash(BlindIndexScope.BANK_ACCOUNT, " 3305-0163 8000-9988 "),
                hasher.hash(BlindIndexScope.BANK_ACCOUNT, "3305016380009988"));
        assertEquals(
                hasher.hash(BlindIndexScope.BANK_REFERENCE, " BANK-REF-20261205-001 "),
                hasher.hash(BlindIndexScope.BANK_REFERENCE, "BANK-REF-20261205-001"));
        assertNotEquals(
                hasher.hash(BlindIndexScope.BANK_REFERENCE, "BANK-REF-001"),
                hasher.hash(BlindIndexScope.PROVIDER_CLAIM, "BANK-REF-001"));

        // 微信 OpenID 区分大小写
        assertNotEquals(
                hasher.hash(BlindIndexScope.OPEN_ID, "oWxAbC123"),
                hasher.hash(BlindIndexScope.OPEN_ID, "owxabc123"));

        // 不同业务域之间域隔离，相同明文不可生成相同盲索引
        assertNotEquals(
                hasher.hash(BlindIndexScope.LOGIN, "13857409988"),
                hasher.hash(BlindIndexScope.PHONE, "13857409988"));
        assertNull(hasher.hashNullable(BlindIndexScope.OPEN_ID, "   "));
        assertNull(hasher.hashNullable(BlindIndexScope.PHONE, "---"));

        FieldCryptoException emptyNormalized = assertThrows(
                FieldCryptoException.class,
                () -> hasher.hash(BlindIndexScope.PHONE, "---"));
        assertEquals(FieldCryptoErrorCode.INVALID_BLIND_INDEX_INPUT, emptyNormalized.errorCode());
    }

    @Test
    void fieldCipherAndBlindIndexHasherAreThreadSafeAndRecoverCleanlyAfterDecryptionFailure() throws Exception {
        byte[] aesKey1 = HexFormat.of().parseHex(AES_KEY_1_HEX);
        byte[] hmacKey = HexFormat.of().parseHex(HMAC_KEY_HEX);
        FieldCipher cipher = FieldCipher.fromKeyring(Map.of("k1", aesKey1), "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(hmacKey, cipher);
        String expectedPhoneHash = hasher.hash(BlindIndexScope.PHONE, "13857409988");

        int threads = 8;
        int iterationsPerThread = 40;
        var startGate = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(threads);
        try {
            List<Future<List<String>>> futures = new ArrayList<>();
            for (int t = 0; t < threads; t++) {
                final int threadId = t;
                futures.add(pool.submit(() -> {
                    startGate.await();
                    List<String> produced = new ArrayList<>(iterationsPerThread);
                    for (int i = 0; i < iterationsPerThread; i++) {
                        String pk = "ord_" + threadId + "_" + i;
                        String plain = "手机-" + threadId + "-" + i;
                        String ct = cipher.encrypt("trade_order", pk, "phone_enc", plain);
                        // 故意在同线程触发一次 AAD 校验失败，验证 ThreadLocal<Cipher> 异常重置后仍可正常加解密
                        if (i % 10 == 0) {
                            assertThrows(FieldCryptoException.class,
                                    () -> cipher.decrypt("trade_order", pk + "_wrong", "phone_enc", ct));
                        }
                        assertEquals(plain, cipher.decrypt("trade_order", pk, "phone_enc", ct));
                        assertEquals(expectedPhoneHash, hasher.hash(BlindIndexScope.PHONE, " 138-5740 9988 "));
                        produced.add(ct);
                    }
                    return produced;
                }));
            }
            startGate.countDown();

            // 跨线程互通解密验证：在主线程解密所有工作线程生成的密文
            for (int t = 0; t < threads; t++) {
                List<String> ciphertexts = futures.get(t).get(10, TimeUnit.SECONDS);
                for (int i = 0; i < iterationsPerThread; i++) {
                    String pk = "ord_" + t + "_" + i;
                    String expectedPlain = "手机-" + t + "-" + i;
                    assertEquals(expectedPlain, cipher.decrypt("trade_order", pk, "phone_enc", ciphertexts.get(i)));
                }
            }
        } finally {
            pool.shutdownNow();
        }
    }
}
