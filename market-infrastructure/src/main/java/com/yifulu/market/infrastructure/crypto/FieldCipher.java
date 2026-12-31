package com.yifulu.market.infrastructure.crypto;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * 关系型数据库字段级 AES-256-GCM 加密器（96-bit 随机 IV + 128-bit 认证标签 + 长度前缀 AAD + 多密钥轮换）。
 *
 * <p>密文格式固定为：{@code v1:<keyId>:<base64(iv || ciphertext || tag)>}。
 * 写入始终使用 {@code activeKeyId}；读取按密文携带的 {@code keyId} 在密钥环内定位对应密钥，并严格校验
 * {@code (tableName, primaryKey, columnName)} AAD，拦截一切跨表、跨行、跨列密文搬运与比特篡改攻击。
 */
public final class FieldCipher {
    public static final String CIPHER_VERSION = "v1";
    private static final String AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int KEY_BYTES = 32;
    private static final int IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;
    private static final int GCM_TAG_BYTES = 16;
    private static final Pattern KEY_ID_PATTERN = Pattern.compile("[A-Za-z0-9._-]{1,64}");
    private static final Pattern HEX_256_PATTERN = Pattern.compile("[0-9a-fA-F]{64}");
    private static final ThreadLocal<SecureRandom> SECURE_RANDOM = ThreadLocal.withInitial(SecureRandom::new);
    private static final ThreadLocal<Cipher> AES_GCM_CIPHER = ThreadLocal.withInitial(FieldCipher::newAesGcmCipher);

    private final Map<String, SecretKeySpec> keyring;
    private final String activeKeyId;
    private final SecretKeySpec activeKey;

    private FieldCipher(Map<String, SecretKeySpec> keyring, String activeKeyId) {
        this.keyring = Collections.unmodifiableMap(new LinkedHashMap<>(keyring));
        this.activeKeyId = activeKeyId;
        this.activeKey = this.keyring.get(activeKeyId);
    }

    /** 基于原始 32 字节密钥映射构建字段加密器。 */
    public static FieldCipher fromKeyring(Map<String, byte[]> keys, String activeKeyId) {
        if (keys == null || keys.isEmpty()) {
            throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_KEYRING, "字段加密密钥环不能为空");
        }
        String normalizedActive = validateKeyId(activeKeyId, "activeKeyId");
        var specs = new LinkedHashMap<String, SecretKeySpec>(keys.size());
        for (var entry : keys.entrySet()) {
            String keyId = validateKeyId(entry.getKey(), "keyId");
            byte[] material = entry.getValue();
            if (material == null || material.length != KEY_BYTES) {
                throw new FieldCryptoException(
                        FieldCryptoErrorCode.INVALID_KEYRING,
                        "密钥 " + keyId + " 长度必须为 32 字节（256-bit）");
            }
            specs.put(keyId, new SecretKeySpec(material.clone(), "AES"));
        }
        if (!specs.containsKey(normalizedActive)) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.INVALID_KEYRING,
                    "activeKeyId 未在密钥环中注册: " + normalizedActive);
        }
        return new FieldCipher(specs, normalizedActive);
    }

    /** 解析形如 {@code k1:<64位Hex或Base64>,k2:<64位Hex或Base64>} 的密钥环配置文本。 */
    public static FieldCipher fromKeyringSpec(String rawKeyringSpec, String activeKeyId) {
        if (rawKeyringSpec == null || rawKeyringSpec.isBlank()) {
            throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_KEYRING, "密钥环配置文本不能为空");
        }
        var parsed = new LinkedHashMap<String, byte[]>();
        for (String rawEntry : rawKeyringSpec.split(",")) {
            String trimmed = rawEntry.strip();
            int colonIndex = trimmed.indexOf(':');
            if (trimmed.isEmpty() || colonIndex <= 0 || colonIndex == trimmed.length() - 1) {
                throw new FieldCryptoException(
                        FieldCryptoErrorCode.INVALID_KEYRING,
                        "密钥环条目格式非法，应为 <keyId>:<32字节密钥>");
            }
            String keyId = validateKeyId(trimmed.substring(0, colonIndex).strip(), "keyId");
            if (parsed.containsKey(keyId)) {
                throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_KEYRING, "密钥环存在重复 keyId: " + keyId);
            }
            parsed.put(keyId, decodeKeyBytes(trimmed.substring(colonIndex + 1).strip(), keyId));
        }
        return fromKeyring(parsed, activeKeyId);
    }

    /** 将 64 位 Hex 或 Base64 密钥文本解码为精确 32 字节数组。 */
    public static byte[] decodeKeyBytes(String encodedKey, String label) {
        if (encodedKey == null || encodedKey.isBlank()) {
            throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_KEYRING, "密钥内容不能为空: " + label);
        }
        String trimmed = encodedKey.strip();
        byte[] decoded;
        try {
            if (HEX_256_PATTERN.matcher(trimmed).matches()) {
                decoded = HexFormat.of().parseHex(trimmed);
            } else if (trimmed.indexOf('+') >= 0 || trimmed.indexOf('/') >= 0) {
                decoded = Base64.getDecoder().decode(padBase64(trimmed));
            } else {
                decoded = Base64.getUrlDecoder().decode(padBase64(trimmed));
            }
        } catch (IllegalArgumentException ex) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.INVALID_KEYRING,
                    "密钥不是合法的 64 位 Hex 或 Base64: " + label,
                    ex);
        }
        if (decoded.length != KEY_BYTES) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.INVALID_KEYRING,
                    "密钥解码后必须为 32 字节，实际为 " + decoded.length + " 字节: " + label);
        }
        return decoded;
    }

    public String activeKeyId() {
        return activeKeyId;
    }

    public Set<String> registeredKeyIds() {
        return keyring.keySet();
    }

    /** 常量时间校验候选密钥是否与本加密器中任意历史/当前密钥重合（供盲索引密钥隔离检查使用）。 */
    public boolean sharesKeyMaterial(byte[] candidateKey) {
        if (candidateKey == null || candidateKey.length == 0) {
            return false;
        }
        for (SecretKeySpec spec : keyring.values()) {
            if (MessageDigest.isEqual(spec.getEncoded(), candidateKey)) {
                return true;
            }
        }
        return false;
    }

    /** 使用当前主密钥加密明文并绑定 (tableName, primaryKey, columnName) AAD。 */
    public String encrypt(String tableName, String primaryKey, String columnName, String plaintext) {
        return encrypt(new FieldAad(tableName, primaryKey, columnName), plaintext);
    }

    /** 使用当前主密钥加密明文并绑定指定 AAD。 */
    public String encrypt(FieldAad aad, String plaintext) {
        if (aad == null) {
            throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_AAD, "FieldAad 不能为空");
        }
        if (plaintext == null) {
            throw new FieldCryptoException(FieldCryptoErrorCode.ENCRYPTION_FAILED, "明文不能为 null，请使用 encryptNullable");
        }
        byte[] plainBytes = plaintext.getBytes(StandardCharsets.UTF_8);
        byte[] ivBytes = new byte[IV_BYTES];
        SECURE_RANDOM.get().nextBytes(ivBytes);
        byte[] combined = new byte[IV_BYTES + plainBytes.length + GCM_TAG_BYTES];
        System.arraycopy(ivBytes, 0, combined, 0, IV_BYTES);
        try {
            Cipher cipher = AES_GCM_CIPHER.get();
            cipher.init(Cipher.ENCRYPT_MODE, activeKey, new GCMParameterSpec(GCM_TAG_BITS, ivBytes));
            cipher.updateAAD(aad.toBytes());
            int written = cipher.doFinal(plainBytes, 0, plainBytes.length, combined, IV_BYTES);
            if (written != combined.length - IV_BYTES) {
                byte[] resized = new byte[IV_BYTES + written];
                System.arraycopy(combined, 0, resized, 0, resized.length);
                combined = resized;
            }
            return CIPHER_VERSION + ":" + activeKeyId + ":" + Base64.getEncoder().encodeToString(combined);
        } catch (GeneralSecurityException ex) {
            AES_GCM_CIPHER.remove();
            throw new FieldCryptoException(FieldCryptoErrorCode.ENCRYPTION_FAILED, "字段 AES-256-GCM 加密失败", ex);
        } catch (RuntimeException ex) {
            AES_GCM_CIPHER.remove();
            throw ex;
        }
    }

    /** 允许 null 值透传的字段加密便捷方法。 */
    public String encryptNullable(String tableName, String primaryKey, String columnName, String plaintext) {
        if (plaintext == null) {
            return null;
        }
        return encrypt(tableName, primaryKey, columnName, plaintext);
    }

    /** 按密文前缀定位密钥并结合 (tableName, primaryKey, columnName) AAD 解密。 */
    public String decrypt(String tableName, String primaryKey, String columnName, String ciphertext) {
        return decrypt(new FieldAad(tableName, primaryKey, columnName), ciphertext);
    }

    /** 按密文前缀定位密钥并结合指定 AAD 解密；任何位置错位或密文篡改均抛出受控异常。 */
    public String decrypt(FieldAad aad, String ciphertext) {
        if (aad == null) {
            throw new FieldCryptoException(FieldCryptoErrorCode.INVALID_AAD, "FieldAad 不能为空");
        }
        ParsedCiphertext parsed = parseCiphertext(ciphertext);
        SecretKeySpec keySpec = keyring.get(parsed.keyId());
        if (keySpec == null) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.UNKNOWN_KEY_ID,
                    "密文引用的密钥 ID 未注册: " + parsed.keyId());
        }
        byte[] combined = parsed.combined();
        try {
            Cipher cipher = AES_GCM_CIPHER.get();
            cipher.init(Cipher.DECRYPT_MODE, keySpec, new GCMParameterSpec(GCM_TAG_BITS, combined, 0, IV_BYTES));
            cipher.updateAAD(aad.toBytes());
            byte[] plainBytes = cipher.doFinal(combined, IV_BYTES, combined.length - IV_BYTES);
            return new String(plainBytes, StandardCharsets.UTF_8);
        } catch (GeneralSecurityException ex) {
            AES_GCM_CIPHER.remove();
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.DECRYPTION_FAILED,
                    "字段密文解密或 AAD 完整性校验失败（表=" + aad.tableName() + ", 列=" + aad.columnName() + "）",
                    ex);
        } catch (RuntimeException ex) {
            AES_GCM_CIPHER.remove();
            throw ex;
        }
    }

    /** 允许 null 值透传的字段解密便捷方法。 */
    public String decryptNullable(String tableName, String primaryKey, String columnName, String ciphertext) {
        if (ciphertext == null) {
            return null;
        }
        return decrypt(tableName, primaryKey, columnName, ciphertext);
    }

    /** 提取密文头部携带的 keyId，便于轮换扫描判断是否需重加密。 */
    public String extractKeyId(String ciphertext) {
        return parseCiphertext(ciphertext).keyId();
    }

    /** 判断该密文是否由历史密钥加密而需要轮换重加密。 */
    public boolean needsRotation(String ciphertext) {
        return !activeKeyId.equals(extractKeyId(ciphertext));
    }

    private record ParsedCiphertext(String keyId, byte[] combined) {}

    private static Cipher newAesGcmCipher() {
        try {
            return Cipher.getInstance(AES_GCM_TRANSFORMATION);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("初始化 AES-GCM Cipher 失败", ex);
        }
    }

    private static ParsedCiphertext parseCiphertext(String ciphertext) {
        if (ciphertext == null || ciphertext.isBlank()) {
            throw new FieldCryptoException(FieldCryptoErrorCode.MALFORMED_CIPHERTEXT, "密文不能为空");
        }
        int firstColon = ciphertext.indexOf(':');
        int secondColon = firstColon < 0 ? -1 : ciphertext.indexOf(':', firstColon + 1);
        int thirdColon = secondColon < 0 ? -1 : ciphertext.indexOf(':', secondColon + 1);
        if (firstColon <= 0 || secondColon <= firstColon + 1 || thirdColon >= 0
                || secondColon == ciphertext.length() - 1) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.MALFORMED_CIPHERTEXT,
                    "密文格式必须为 v1:<keyId>:<base64>");
        }
        String version = ciphertext.substring(0, firstColon);
        String keyId = ciphertext.substring(firstColon + 1, secondColon);
        String payloadBase64 = ciphertext.substring(secondColon + 1);
        if (!CIPHER_VERSION.equals(version) || !KEY_ID_PATTERN.matcher(keyId).matches()) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.MALFORMED_CIPHERTEXT,
                    "不支持的密文版本或非法 keyId");
        }
        byte[] combined;
        try {
            combined = Base64.getDecoder().decode(payloadBase64);
        } catch (IllegalArgumentException ex) {
            throw new FieldCryptoException(FieldCryptoErrorCode.MALFORMED_CIPHERTEXT, "密文 Base64 解码失败", ex);
        }
        if (combined.length < IV_BYTES + GCM_TAG_BYTES) {
            throw new FieldCryptoException(FieldCryptoErrorCode.MALFORMED_CIPHERTEXT, "密文载荷长度不足（缺少 IV 或 GCM 标签）");
        }
        return new ParsedCiphertext(keyId, combined);
    }

    private static String validateKeyId(String keyId, String label) {
        if (keyId == null || !KEY_ID_PATTERN.matcher(keyId.strip()).matches()) {
            throw new FieldCryptoException(
                    FieldCryptoErrorCode.INVALID_KEYRING,
                    label + " 仅允许 1~64 位字母、数字、点、下划线或连字符");
        }
        return keyId.strip();
    }

    private static String padBase64(String rawBase64) {
        int remainder = rawBase64.length() % 4;
        if (remainder == 2) {
            return rawBase64 + "==";
        }
        if (remainder == 3) {
            return rawBase64 + "=";
        }
        return rawBase64;
    }
}
