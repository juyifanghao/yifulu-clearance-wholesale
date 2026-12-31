package com.yifulu.market.infrastructure.crypto;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Collection;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * 基于独立 HMAC-SHA256 密钥的字段级盲索引计算器。
 *
 * <p>强制要求盲索引密钥与全部 AES-256-GCM 数据加密密钥相互独立（常量时间比对拦截复用），
 * 对归一化后的文本结合业务域标签生成定长 64 位小写十六进制字符串（对应数据库 {@code CHAR(64)} 盲索引列）。
 */
public final class BlindIndexHasher {
    private static final String HMAC_ALGORITHM = "HmacSHA256";
    private static final int KEY_BYTES = 32;
    private static final HexFormat LOWER_HEX = HexFormat.of();

    private final SecretKeySpec hmacKeySpec;
    private final ThreadLocal<Mac> hmacThreadLocal;

    private BlindIndexHasher(byte[] hmacKey) {
        this.hmacKeySpec = new SecretKeySpec(hmacKey.clone(), HMAC_ALGORITHM);
        this.hmacThreadLocal = ThreadLocal.withInitial(this::newInitializedMac);
    }

    private Mac newInitializedMac() {
        try {
            Mac mac = Mac.getInstance(HMAC_ALGORITHM);
            mac.init(hmacKeySpec);
            return mac;
        } catch (GeneralSecurityException ex) {
            throw new FieldCryptoException(FieldCryptoErrorCode.ENCRYPTION_FAILED, "盲索引 HMAC-SHA256 初始化失败", ex);
        }
    }

    /** 构造盲索引计算器，并强制校验 HMAC 密钥与数据加密器中所有 AES 密钥完全隔离。 */
    public static BlindIndexHasher create(byte[] hmacKey, FieldCipher dataCipher) {
        validateKeyLength(hmacKey);
        if (dataCipher == null) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.INVALID_BLIND_INDEX_KEY,
                    "构造盲索引计算器必须传入 FieldCipher 以执行密钥隔离校验");
        }
        if (dataCipher.sharesKeyMaterial(hmacKey)) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.KEY_SEPARATION_VIOLATION,
                    "盲索引 HMAC 密钥严禁与 AES 数据加密密钥相同");
        }
        return new BlindIndexHasher(hmacKey);
    }

    /** 构造盲索引计算器，并校验其与一组显式禁止复用的数据密钥字节数组隔离。 */
    public static BlindIndexHasher create(byte[] hmacKey, Collection<byte[]> forbiddenDataKeys) {
        validateKeyLength(hmacKey);
        if (forbiddenDataKeys == null || forbiddenDataKeys.isEmpty()) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.INVALID_BLIND_INDEX_KEY,
                    "必须提供待隔离的 AES 数据加密密钥集合");
        }
        for (byte[] dataKey : forbiddenDataKeys) {
            if (dataKey == null || dataKey.length != KEY_BYTES) {
                throw new FieldCryptoException(
                        FieldCryptoErrorCode.INVALID_KEYRING,
                        "待隔离的 AES 数据加密密钥集合中存在空元素或非 32 字节密钥");
            }
            if (MessageDigest.isEqual(hmacKey, dataKey)) {
                throw new FieldCryptoException(
                        FieldCryptoErrorCode.KEY_SEPARATION_VIOLATION,
                        "盲索引 HMAC 密钥严禁与 AES 数据加密密钥相同");
            }
        }
        return new BlindIndexHasher(hmacKey);
    }

    /** 对非空业务文本按指定域归一化并计算 64 位小写十六进制 HMAC-SHA256 盲索引。 */
    public String hash(BlindIndexScope scope, String rawText) {
        if (scope == null) {
            throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_BLIND_INDEX_INPUT, "盲索引业务域不能为空");
        }
        if (rawText == null || rawText.isBlank()) {
            throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_BLIND_INDEX_INPUT, "待索引文本不能为空白");
        }
        String normalized = scope.normalize(rawText);
        if (normalized.isEmpty()) {
            throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_BLIND_INDEX_INPUT, "归一化后的索引文本不能为空");
        }
        return computeHmacHex(scope, normalized);
    }

    /** 允许空值、纯空白或归一化后为空（如纯分隔符 "---"）透传为 null 的盲索引计算方法。 */
    public String hashNullable(BlindIndexScope scope, String rawText) {
        if (scope == null) {
            throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_BLIND_INDEX_INPUT, "盲索引业务域不能为空");
        }
        if (rawText == null || rawText.isBlank()) {
            return null;
        }
        String normalized = scope.normalize(rawText);
        if (normalized.isEmpty()) {
            return null;
        }
        return computeHmacHex(scope, normalized);
    }

    private String computeHmacHex(BlindIndexScope scope, String normalized) {
        byte[] textBytes = normalized.getBytes(StandardCharsets.UTF_8);
        int textLen = textBytes.length;
        try {
            Mac mac = hmacThreadLocal.get();
            mac.reset();
            mac.update(scope.prefixedScopeBytes());
            mac.update((byte) (textLen >>> 24));
            mac.update((byte) (textLen >>> 16));
            mac.update((byte) (textLen >>> 8));
            mac.update((byte) textLen);
            return LOWER_HEX.formatHex(mac.doFinal(textBytes));
        } catch (RuntimeException ex) {
            hmacThreadLocal.remove();
            if (ex instanceof FieldCryptoException fieldCryptoEx) {
                throw fieldCryptoEx;
            }
            throw new FieldCryptoException(FieldCryptoErrorCode.ENCRYPTION_FAILED, "盲索引 HMAC-SHA256 计算失败", ex);
        }
    }

    private static void validateKeyLength(byte[] hmacKey) {
        if (hmacKey == null || hmacKey.length != KEY_BYTES) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.INVALID_BLIND_INDEX_KEY,
                    "盲索引 HMAC 密钥必须为 32 字节（256-bit）");
        }
    }
}
