package com.yifulu.market.infrastructure.security;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Codec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * S05 / P0-07 敏感聚合快照信封加密器（AES-256-GCM + AAD 绑定 aggregateType:aggregateId + 多密钥轮换）。
 *
 * <p>密文包装为紧凑合法 JSON 对象，100% 兼容 MySQL V1 {@code CHECK (JSON_VALID(payload))}，
 * 同时支持存量 v2.1 明文 JSON 行零停机平滑读取与在线 CAS 批量重加密。
 */
public final class AggregateEnvelopeCipher {
    public static final String ALGORITHM = "AES-256-GCM";
    public static final int ENVELOPE_VERSION = 1;
    public static final String DEV_KEY_ID = "dev-derived";
    public static final String FAILURE_CODE = "PII_DECRYPTION_FAILED";
    public static final String PLAINTEXT_FORBIDDEN_CODE = "PII_PLAINTEXT_FORBIDDEN";
    public static final String REENCRYPT_CONFLICT_CODE = "PII_REENCRYPT_CONFLICT";
    public static final String ENV_ALLOW_PLAINTEXT_READ = "PII_ALLOW_PLAINTEXT_READ";

    private static final int KEY_BYTES = 32;
    private static final int IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;
    private static final int GCM_TAG_BYTES = 16;
    private static final String DEV_HMAC_CONTEXT = "market-pii-envelope-v1";
    private static final String DEFAULT_TEST_SECRET = "default-dev-pickup-secret-seed-00000000";
    private static final Pattern KEY_ID_PATTERN = Pattern.compile("[A-Za-z0-9._-]{1,64}");
    private static final Pattern HEX_256_PATTERN = Pattern.compile("[0-9a-fA-F]{64}");
    private static final SecureRandom RANDOM = new SecureRandom();

    /**
     * 覆盖全部含收货人/手机号/地址、结算快照、供应商代发履约、物流包裹、支付凭证、税号银行抬头、
     * 账号凭证、主体资质、审核快照及幂等回执（CommandReceipt.resultJson）的聚合类型，杜绝二次副本明文残留。
     */
    public static final Set<String> SENSITIVE_TYPES = Set.of(
            "TradeOrder",
            "CheckoutQuote",
            "FulfillmentDispatch",
            "Shipment",
            "WechatShippingSync",
            "PaymentVoucher",
            "PaymentOrder",
            "RefundOrder",
            "InvoiceProfile",
            "InvoiceRequest",
            "UserAccount",
            "Merchant",
            "Storefront",
            "Supplier",
            "PickupPoint",
            "AfterSalesCase",
            "Appointment",
            "Quotation",
            "Reconciliation",
            "ReviewRecord",
            "CommandReceipt");

    private final Map<String, SecretKeySpec> keyring;
    private final String activeKeyId;
    private final SecretKeySpec activeKey;
    private final String activeEnvelopePrefix;
    private final Codec codec;
    private final boolean allowPlaintextRead;

    private AggregateEnvelopeCipher(
            Map<String, SecretKeySpec> keyring, String activeKeyId, Codec codec, boolean allowPlaintextRead) {
        this.keyring = Collections.unmodifiableMap(new LinkedHashMap<>(keyring));
        this.activeKeyId = Objects.requireNonNull(activeKeyId, "activeKeyId");
        this.activeKey = Objects.requireNonNull(this.keyring.get(activeKeyId), "activeKey missing in keyring");
        this.activeEnvelopePrefix = "{\"_enc\":\"" + ALGORITHM
                + "\",\"v\":" + ENVELOPE_VERSION
                + ",\"kid\":\"" + activeKeyId
                + "\",\"iv\":\"";
        this.codec = Objects.requireNonNull(codec, "codec");
        this.allowPlaintextRead = allowPlaintextRead;
    }

    public static boolean parseAllowPlaintextRead(Map<String, String> env, boolean liveMode) {
        Objects.requireNonNull(env, "env");
        String raw = env.get(ENV_ALLOW_PLAINTEXT_READ);
        if (raw == null || raw.isBlank()) {
            // Live mode is fail-closed: an unset flag must not silently allow plaintext sensitive reads.
            return !liveMode;
        }
        String normalized = raw.strip().toLowerCase(java.util.Locale.ROOT);
        if ("true".equals(normalized)) {
            return true;
        }
        if ("false".equals(normalized)) {
            return false;
        }
        throw new IllegalArgumentException(
                "Invalid PII_ALLOW_PLAINTEXT_READ (expected true or false): " + raw.strip());
    }

    public static AggregateEnvelopeCipher defaultDevCipher(Codec codec) {
        return fromDerivedSecret(DEFAULT_TEST_SECRET, codec);
    }

    public static AggregateEnvelopeCipher fromDerivedSecret(String pickupSecret, Codec codec) {
        return fromDerivedSecret(pickupSecret, codec, true);
    }

    public static AggregateEnvelopeCipher fromDerivedSecret(
            String pickupSecret, Codec codec, boolean allowPlaintextRead) {
        if (pickupSecret == null || pickupSecret.length() < 32) {
            throw new IllegalArgumentException("PICKUP_SECRET must be at least 32 characters");
        }
        byte[] derived = hmacSha256(pickupSecret, DEV_HMAC_CONTEXT);
        return fromKeyring(Map.of(DEV_KEY_ID, derived), DEV_KEY_ID, codec, allowPlaintextRead);
    }

    public static AggregateEnvelopeCipher fromEnvironment(
            Map<String, String> env, boolean liveMode, String pickupSecret, Codec codec) {
        Objects.requireNonNull(env, "env");
        Objects.requireNonNull(codec, "codec");
        boolean allowPlaintext = parseAllowPlaintextRead(env, liveMode);
        String rawBackupKey = env.get(BackupArchiveCipher.ENV_KEY_NAME);
        byte[] backupKeyBytes = (rawBackupKey != null && !rawBackupKey.isBlank())
                ? decodeKeyBytes(rawBackupKey, BackupArchiveCipher.ENV_KEY_NAME)
                : null;

        String rawKeys = env.get("PII_KEYS");
        String rawActiveKid = env.get("PII_ACTIVE_KEY_ID");
        if (rawKeys == null || rawKeys.isBlank()) {
            return buildDevFallbackCipher(liveMode, rawActiveKid, pickupSecret, backupKeyBytes, codec, allowPlaintext);
        }

        Map<String, byte[]> parsed = parseKeyringSpec(rawKeys);
        validateKeyringMaterial(parsed, liveMode, pickupSecret, backupKeyBytes);
        String resolvedActive = resolveActiveKeyId(parsed, rawActiveKid, liveMode);
        return fromKeyring(parsed, resolvedActive, codec, allowPlaintext);
    }

    private static AggregateEnvelopeCipher buildDevFallbackCipher(
            boolean liveMode,
            String rawActiveKid,
            String pickupSecret,
            byte[] backupKeyBytes,
            Codec codec,
            boolean allowPlaintext) {
        if (liveMode) {
            throw new IllegalArgumentException(
                    "LIVE_MODE=true requires explicit PII_KEYS and PII_ACTIVE_KEY_ID (AES-256-GCM keyring)");
        }
        if (rawActiveKid != null && !rawActiveKid.isBlank() && !DEV_KEY_ID.equals(rawActiveKid.strip())) {
            throw new IllegalArgumentException(
                    "PII_ACTIVE_KEY_ID cannot be set without PII_KEYS: " + rawActiveKid.strip());
        }
        if (pickupSecret == null || pickupSecret.length() < 32) {
            throw new IllegalArgumentException("PICKUP_SECRET must be at least 32 characters");
        }
        byte[] derived = hmacSha256(pickupSecret, DEV_HMAC_CONTEXT);
        if (backupKeyBytes != null && MessageDigest.isEqual(derived, backupKeyBytes)) {
            throw new IllegalArgumentException(
                    "BACKUP_ENCRYPTION_KEY must be cryptographically separate from PII encryption keys");
        }
        return fromKeyring(Map.of(DEV_KEY_ID, derived), DEV_KEY_ID, codec, allowPlaintext);
    }

    private static void validateKeyringMaterial(
            Map<String, byte[]> parsed, boolean liveMode, String pickupSecret, byte[] backupKeyBytes) {
        if (liveMode && parsed.containsKey(DEV_KEY_ID)) {
            throw new IllegalArgumentException("LIVE_MODE=true forbids reserved key ID in PII_KEYS: " + DEV_KEY_ID);
        }
        byte[] derivedFromPickup = (pickupSecret != null && !pickupSecret.isEmpty())
                ? hmacSha256(pickupSecret, DEV_HMAC_CONTEXT)
                : null;
        byte[] derivedFromDefaultTest = hmacSha256(DEFAULT_TEST_SECRET, DEV_HMAC_CONTEXT);

        for (var entry : parsed.entrySet()) {
            String kid = entry.getKey();
            byte[] keyBytes = entry.getValue();
            if (backupKeyBytes != null && MessageDigest.isEqual(keyBytes, backupKeyBytes)) {
                throw new IllegalArgumentException(
                        "PII_KEYS[" + kid + "] must not reuse BACKUP_ENCRYPTION_KEY (key separation required)");
            }
            if (!liveMode) {
                continue;
            }
            if (isConstantByteKey(keyBytes)) {
                throw new IllegalArgumentException(
                        "LIVE_MODE=true rejects trivial constant-byte key in PII_KEYS[" + kid + "]");
            }
            if ((derivedFromPickup != null && MessageDigest.isEqual(keyBytes, derivedFromPickup))
                    || MessageDigest.isEqual(keyBytes, derivedFromDefaultTest)) {
                throw new IllegalArgumentException(
                        "LIVE_MODE=true rejects dev-derived key material in PII_KEYS[" + kid + "]");
            }
        }
    }

    private static String resolveActiveKeyId(Map<String, byte[]> parsed, String rawActiveKid, boolean liveMode) {
        if (rawActiveKid == null || rawActiveKid.isBlank()) {
            if (liveMode || parsed.size() > 1) {
                throw new IllegalArgumentException(
                        "Missing PII_ACTIVE_KEY_ID when PII_KEYS is configured in LIVE_MODE or with multiple keys");
            }
            return parsed.keySet().iterator().next();
        }
        String resolvedActive = rawActiveKid.strip();
        if (!parsed.containsKey(resolvedActive)) {
            throw new IllegalArgumentException("PII_ACTIVE_KEY_ID not found in PII_KEYS: " + resolvedActive);
        }
        return resolvedActive;
    }

    /**
     * 仅供只读恢复完整性演练使用：当配置了多把历史密钥而未显式指定 {@code PII_ACTIVE_KEY_ID} 时，
     * 默认以首把密钥填充只读密码器，无需强制要求写入态主密钥 ID。
     */
    public static AggregateEnvelopeCipher forReadOnlyVerification(
            Map<String, String> env, String pickupSecret, Codec codec) {
        Objects.requireNonNull(env, "env");
        Objects.requireNonNull(codec, "codec");
        boolean allowPlaintext = parseAllowPlaintextRead(env, false);
        String rawKeys = env.get("PII_KEYS");
        if (rawKeys == null || rawKeys.isBlank()) {
            return fromDerivedSecret(pickupSecret, codec, allowPlaintext);
        }
        Map<String, byte[]> parsed = parseKeyringSpec(rawKeys);
        String rawActiveKid = env.get("PII_ACTIVE_KEY_ID");
        String resolvedActive;
        if (rawActiveKid == null || rawActiveKid.isBlank()) {
            resolvedActive = parsed.keySet().iterator().next();
        } else {
            resolvedActive = rawActiveKid.strip();
            if (!parsed.containsKey(resolvedActive)) {
                throw new IllegalArgumentException("PII_ACTIVE_KEY_ID not found in PII_KEYS: " + resolvedActive);
            }
        }
        return fromKeyring(parsed, resolvedActive, codec, allowPlaintext);
    }

    public static AggregateEnvelopeCipher fromKeyringSpec(String rawKeys, String activeKeyId, Codec codec) {
        return fromKeyringSpec(rawKeys, activeKeyId, codec, true);
    }

    public static AggregateEnvelopeCipher fromKeyringSpec(
            String rawKeys, String activeKeyId, Codec codec, boolean allowPlaintextRead) {
        Map<String, byte[]> parsed = parseKeyringSpec(rawKeys);
        if (activeKeyId == null || activeKeyId.isBlank()) {
            throw new IllegalArgumentException("Missing activeKeyId");
        }
        String trimmedActive = activeKeyId.strip();
        if (!parsed.containsKey(trimmedActive)) {
            throw new IllegalArgumentException("PII_ACTIVE_KEY_ID not found in PII_KEYS: " + trimmedActive);
        }
        return fromKeyring(parsed, trimmedActive, codec, allowPlaintextRead);
    }

    public static AggregateEnvelopeCipher fromKeyring(Map<String, byte[]> keys, String activeKeyId, Codec codec) {
        return fromKeyring(keys, activeKeyId, codec, true);
    }

    public static AggregateEnvelopeCipher fromKeyring(
            Map<String, byte[]> keys, String activeKeyId, Codec codec, boolean allowPlaintextRead) {
        Objects.requireNonNull(keys, "keys");
        Objects.requireNonNull(codec, "codec");
        if (keys.isEmpty()) {
            throw new IllegalArgumentException("PII keyring must not be empty");
        }
        if (activeKeyId == null || !KEY_ID_PATTERN.matcher(activeKeyId).matches()) {
            throw new IllegalArgumentException("Invalid PII active key ID");
        }
        var specs = new LinkedHashMap<String, SecretKeySpec>(keys.size());
        for (var entry : keys.entrySet()) {
            String kid = entry.getKey();
            byte[] keyBytes = entry.getValue();
            if (kid == null || !KEY_ID_PATTERN.matcher(kid).matches()) {
                throw new IllegalArgumentException("Invalid PII key ID");
            }
            if (keyBytes == null || keyBytes.length != KEY_BYTES) {
                throw new IllegalArgumentException("PII key '" + kid + "' must be exactly 32 bytes (256 bits)");
            }
            specs.put(kid, new SecretKeySpec(keyBytes.clone(), "AES"));
        }
        if (!specs.containsKey(activeKeyId)) {
            throw new IllegalArgumentException("PII_ACTIVE_KEY_ID not found in PII_KEYS: " + activeKeyId);
        }
        return new AggregateEnvelopeCipher(specs, activeKeyId, codec, allowPlaintextRead);
    }

    public static Map<String, byte[]> parseKeyringSpec(String rawKeys) {
        if (rawKeys == null || rawKeys.isBlank()) {
            throw new IllegalArgumentException("PII_KEYS must not be blank");
        }
        var parsed = new LinkedHashMap<String, byte[]>();
        String[] entries = rawKeys.split(",");
        for (String rawEntry : entries) {
            String item = rawEntry.strip();
            if (item.isEmpty()) {
                throw new IllegalArgumentException("Malformed empty entry in PII_KEYS");
            }
            int colon = item.indexOf(':');
            if (colon <= 0 || colon == item.length() - 1) {
                throw new IllegalArgumentException("Malformed PII_KEYS entry (expected <kid>:<32-byte-key>)");
            }
            String kid = item.substring(0, colon).strip();
            String encodedKey = item.substring(colon + 1).strip();
            if (!KEY_ID_PATTERN.matcher(kid).matches()) {
                throw new IllegalArgumentException("Invalid key ID in PII_KEYS: " + kid);
            }
            if (parsed.containsKey(kid)) {
                throw new IllegalArgumentException("Duplicate key ID in PII_KEYS: " + kid);
            }
            parsed.put(kid, decodeKeyBytes(encodedKey, "PII_KEYS[" + kid + "]"));
        }
        return parsed;
    }

    public static byte[] decodeKeyBytes(String encoded, String label) {
        if (encoded == null || encoded.isBlank()) {
            throw new IllegalArgumentException(label + " must not be blank");
        }
        String trimmed = encoded.strip();
        byte[] raw;
        try {
            if (HEX_256_PATTERN.matcher(trimmed).matches()) {
                raw = HexFormat.of().parseHex(trimmed);
            } else if (trimmed.indexOf('+') >= 0 || trimmed.indexOf('/') >= 0) {
                raw = Base64.getDecoder().decode(padBase64(trimmed));
            } else {
                raw = Base64.getUrlDecoder().decode(padBase64(trimmed));
            }
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException(label + " is not valid 64-char hex or base64", e);
        }
        if (raw.length != KEY_BYTES) {
            throw new IllegalArgumentException(
                    label + " must decode to exactly 32 bytes (256 bits), got " + raw.length);
        }
        return raw;
    }

    private static boolean isConstantByteKey(byte[] key) {
        byte first = key[0];
        for (int i = 1; i < key.length; i++) {
            if (key[i] != first) {
                return false;
            }
        }
        return true;
    }

    private static String padBase64(String base64Text) {
        int rem = base64Text.length() % 4;
        if (rem == 2) {
            return base64Text + "==";
        }
        if (rem == 3) {
            return base64Text + "=";
        }
        return base64Text;
    }

    public String activeKeyId() {
        return activeKeyId;
    }

    public boolean allowPlaintextRead() {
        return allowPlaintextRead;
    }

    public AggregateEnvelopeCipher withAllowPlaintextRead(boolean allowPlaintextRead) {
        return new AggregateEnvelopeCipher(keyring, activeKeyId, codec, allowPlaintextRead);
    }

    public boolean isSensitive(Class<? extends Aggregate> type) {
        return type != null && SENSITIVE_TYPES.contains(Aggregate.typeCode(type));
    }

    public boolean isSensitiveType(String aggregateType) {
        return aggregateType != null && SENSITIVE_TYPES.contains(aggregateType);
    }

    public String encrypt(String aggregateType, String aggregateId, String plaintextJson) {
        EnvelopeParts parts = encryptParts(aggregateType, aggregateId, plaintextJson);
        return "{\"_enc\":\"" + ALGORITHM
                + "\",\"v\":" + ENVELOPE_VERSION
                + ",\"kid\":\"" + parts.kid()
                + "\",\"iv\":\"" + parts.iv()
                + "\",\"ct\":\"" + parts.ct() + "\"}";
    }

    public Map<String, Object> encryptToMap(String aggregateType, String aggregateId, String plaintextJson) {
        EnvelopeParts parts = encryptParts(aggregateType, aggregateId, plaintextJson);
        var map = new LinkedHashMap<String, Object>(8);
        map.put("_enc", ALGORITHM);
        map.put("v", ENVELOPE_VERSION);
        map.put("kid", parts.kid());
        map.put("iv", parts.iv());
        map.put("ct", parts.ct());
        return Collections.unmodifiableMap(map);
    }

    private record EnvelopeParts(String kid, String iv, String ct) {}

    private EnvelopeParts encryptParts(String aggregateType, String aggregateId, String plaintextJson) {
        if (aggregateType == null || aggregateType.isBlank() || aggregateId == null || aggregateId.isBlank()) {
            throw new IllegalArgumentException("aggregateType and aggregateId are required for AAD");
        }
        Objects.requireNonNull(plaintextJson, "plaintextJson");
        byte[] iv = new byte[IV_BYTES];
        RANDOM.nextBytes(iv);
        try {
            Cipher aes = Cipher.getInstance("AES/GCM/NoPadding");
            aes.init(Cipher.ENCRYPT_MODE, activeKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
            aes.updateAAD(aadBytes(aggregateType, aggregateId));
            byte[] ct = aes.doFinal(plaintextJson.getBytes(StandardCharsets.UTF_8));
            var enc = Base64.getUrlEncoder().withoutPadding();
            return new EnvelopeParts(activeKeyId, enc.encodeToString(iv), enc.encodeToString(ct));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("PII_ENCRYPTION_FAILED", e);
        }
    }

    public String decrypt(String aggregateType, String aggregateId, String payloadJson) {
        return decryptIfNeeded(aggregateType, aggregateId, payloadJson);
    }

    public String decryptIfNeeded(String aggregateType, String aggregateId, String payloadJson) {
        if (payloadJson == null) {
            throw new IllegalStateException(FAILURE_CODE);
        }
        if (!payloadJson.contains("\"_enc\"")) {
            if (!allowPlaintextRead && isSensitiveType(aggregateType)) {
                throw new IllegalStateException(PLAINTEXT_FORBIDDEN_CODE);
            }
            return payloadJson;
        }
        Object parsed;
        try {
            parsed = codec.parse(payloadJson);
        } catch (RuntimeException e) {
            throw new IllegalStateException(FAILURE_CODE, e);
        }
        if (parsed instanceof Map<?, ?> map && map.containsKey("_enc")) {
            return decryptEnvelopeMap(aggregateType, aggregateId, map);
        }
        if (!allowPlaintextRead && isSensitiveType(aggregateType)) {
            throw new IllegalStateException(PLAINTEXT_FORBIDDEN_CODE);
        }
        return payloadJson;
    }

    public Object decryptValueIfNeeded(String aggregateType, String aggregateId, Object rawValue) {
        if (rawValue == null) {
            throw new IllegalStateException(FAILURE_CODE);
        }
        if (rawValue instanceof Map<?, ?> map && map.containsKey("_enc")) {
            if (aggregateId == null || aggregateId.isBlank()) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            String plainJson = decryptEnvelopeMap(aggregateType, aggregateId, map);
            return codec.parse(plainJson);
        }
        if (rawValue instanceof String strVal && strVal.contains("\"_enc\"")) {
            if (aggregateId == null || aggregateId.isBlank()) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            String plainJson = decryptIfNeeded(aggregateType, aggregateId, strVal);
            return codec.parse(plainJson);
        }
        if (!allowPlaintextRead && isSensitiveType(aggregateType)) {
            throw new IllegalStateException(PLAINTEXT_FORBIDDEN_CODE);
        }
        return rawValue;
    }

    public String decryptEnvelopeMap(String aggregateType, String aggregateId, Map<?, ?> map) {
        if (aggregateType == null || aggregateType.isBlank() || aggregateId == null || aggregateId.isBlank()
                || map == null) {
            throw new IllegalStateException(FAILURE_CODE);
        }
        try {
            if (map.size() != 5 || !ALGORITHM.equals(map.get("_enc"))) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            Object vObj = map.get("v");
            if (!(vObj instanceof Number vn) || vn.longValue() != ENVELOPE_VERSION) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            if (!(map.get("kid") instanceof String kid) || kid.isBlank()
                    || !(map.get("iv") instanceof String ivB64) || ivB64.isBlank()
                    || !(map.get("ct") instanceof String ctB64) || ctB64.isBlank()) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            SecretKeySpec key = keyring.get(kid);
            if (key == null) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            byte[] iv = Base64.getUrlDecoder().decode(padBase64(ivB64));
            byte[] ct = Base64.getUrlDecoder().decode(padBase64(ctB64));
            if (iv.length != IV_BYTES || ct.length < GCM_TAG_BYTES) {
                throw new IllegalStateException(FAILURE_CODE);
            }
            Cipher aes = Cipher.getInstance("AES/GCM/NoPadding");
            aes.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            aes.updateAAD(aadBytes(aggregateType, aggregateId));
            return new String(aes.doFinal(ct), StandardCharsets.UTF_8);
        } catch (IllegalStateException e) {
            if (FAILURE_CODE.equals(e.getMessage())) {
                throw e;
            }
            throw new IllegalStateException(FAILURE_CODE, e);
        } catch (Exception e) {
            throw new IllegalStateException(FAILURE_CODE, e);
        }
    }

    public boolean needsReencryption(String payloadJson) {
        if (payloadJson == null || !payloadJson.contains("\"_enc\"")) {
            return true;
        }
        if (isCompactActiveEnvelopeFastPath(payloadJson)) {
            return false;
        }
        try {
            Object parsed = codec.parse(payloadJson);
            if (parsed instanceof Map<?, ?> map && map.containsKey("_enc")) {
                return needsReencryptionValue(map);
            }
            return true;
        } catch (RuntimeException e) {
            return true;
        }
    }

    private boolean isCompactActiveEnvelopeFastPath(String payloadJson) {
        if (!payloadJson.startsWith(activeEnvelopePrefix) || !payloadJson.endsWith("\"}")) {
            return false;
        }
        int ctMarker = payloadJson.indexOf("\",\"ct\":\"", activeEnvelopePrefix.length());
        if (ctMarker <= activeEnvelopePrefix.length()) {
            return false;
        }
        int ctStart = ctMarker + 8;
        int ctEnd = payloadJson.length() - 2;
        if (ctEnd <= ctStart) {
            return false;
        }
        // 确保 iv 与 ct 段仅含合法 Base64URL 字符，不含额外嵌套键
        for (int i = activeEnvelopePrefix.length(); i < ctMarker; i++) {
            if (!isBase64UrlChar(payloadJson.charAt(i))) {
                return false;
            }
        }
        for (int i = ctStart; i < ctEnd; i++) {
            if (!isBase64UrlChar(payloadJson.charAt(i))) {
                return false;
            }
        }
        return true;
    }

    private static boolean isBase64UrlChar(char c) {
        return (c >= 'A' && c <= 'Z')
                || (c >= 'a' && c <= 'z')
                || (c >= '0' && c <= '9')
                || c == '-'
                || c == '_';
    }

    public String validEnvelopeKeyId(Object rawValue) {
        if (!(rawValue instanceof Map<?, ?> map) || map.size() != 5 || !ALGORITHM.equals(map.get("_enc"))) {
            return null;
        }
        Object vObj = map.get("v");
        if (!(vObj instanceof Number vn) || vn.longValue() != ENVELOPE_VERSION) {
            return null;
        }
        if (!(map.get("kid") instanceof String kid) || kid.isBlank()
                || !(map.get("iv") instanceof String iv) || iv.isBlank()
                || !(map.get("ct") instanceof String ct) || ct.isBlank()) {
            return null;
        }
        return kid;
    }

    public boolean needsReencryptionValue(Object rawValue) {
        String kid = validEnvelopeKeyId(rawValue);
        return kid == null || !activeKeyId.equals(kid);
    }

    private static byte[] aadBytes(String aggregateType, String aggregateId) {
        return (aggregateType + ":" + aggregateId).getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] hmacSha256(String secret, String context) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return mac.doFinal(context.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
