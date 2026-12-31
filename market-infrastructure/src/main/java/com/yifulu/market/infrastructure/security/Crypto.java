package com.yifulu.market.infrastructure.security;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import java.nio.charset.StandardCharsets;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
public final class Crypto {
    private static final HexFormat LOWER_HEX = HexFormat.of();
    private static final ThreadLocal<SecureRandom> RANDOM = ThreadLocal.withInitial(SecureRandom::new);
    private static final ThreadLocal<MessageDigest> SHA256_DIGEST = ThreadLocal.withInitial(Crypto::newSha256Digest);

    private Crypto() {
    }

    private static MessageDigest newSha256Digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    public static String token() {
        byte[] bytes = new byte[32];
        RANDOM.get().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public static String sha256Bytes(byte[] value) {
        MessageDigest digest = SHA256_DIGEST.get();
        try {
            digest.reset();
            return LOWER_HEX.formatHex(digest.digest(value));
        } catch (RuntimeException e) {
            SHA256_DIGEST.remove();
            throw e;
        }
    }

    public static String sha256(String value) {
        return sha256Bytes(value.getBytes(StandardCharsets.UTF_8));
    }
    public static String password(String raw) {
        validateStrongPassword(raw);
        return hashValidatedPassword(raw);
    }

    /** 买家端密码策略：至少 8 位且非弱口令；8~11 位需同时包含至少两类字符（字母/数字/符号）。 */
    public static String buyerPassword(String raw) {
        validateBuyerPassword(raw);
        return hashValidatedPassword(raw);
    }

    /** 平台/管理账号密码策略校验（纯 JDK，供 {@link SecurityAdapter} 复用以保持错误码 100% 一致）。 */
    public static void validateStrongPassword(String raw) {
        Checks.text(raw, "PASSWORD", 200);
        BusinessException.require(raw.length() >= 12, GatewayErrorCode.PASSWORD_TOO_SHORT);
        BusinessException.require(!isWeakPassword(raw), GatewayErrorCode.PASSWORD_TOO_WEAK);
    }

    /** 买家端密码策略校验（纯 JDK，供 {@link SecurityAdapter} 复用以保持错误码 100% 一致）。 */
    public static void validateBuyerPassword(String raw) {
        Checks.text(raw, "PASSWORD", 200);
        BusinessException.require(raw.length() >= 8, GatewayErrorCode.PASSWORD_TOO_SHORT);
        BusinessException.require(!isWeakPassword(raw), GatewayErrorCode.PASSWORD_TOO_WEAK);
        if (raw.length() < 12) {
            BusinessException.require(charClassCount(raw) >= 2, GatewayErrorCode.PASSWORD_TOO_WEAK);
        }
    }
    private static String hashValidatedPassword(String raw) {
        byte[] salt = new byte[16];
        RANDOM.get().nextBytes(salt);
        return "pbkdf2-sha256$210000$" + Base64.getEncoder().encodeToString(salt) + "$" + derive(raw, salt, 210000);
    }
    private static int charClassCount(String raw) {
        boolean hasLetter = false;
        boolean hasDigit = false;
        boolean hasOther = false;
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
                hasLetter = true;
            } else if (c >= '0' && c <= '9') {
                hasDigit = true;
            } else {
                hasOther = true;
            }
        }
        return (hasLetter ? 1 : 0) + (hasDigit ? 1 : 0) + (hasOther ? 1 : 0);
    }
    public static boolean isWeakPassword(String raw) {
        if (raw == null || raw.isEmpty() || raw.chars().distinct().count() <= 1) {
            return true;
        }
        boolean asciiAscending = true;
        boolean asciiDescending = true;
        boolean digitsOnly = true;
        boolean lettersOnly = true;
        for (int index = 0; index < raw.length(); index++) {
            char currentChar = raw.charAt(index);
            if (currentChar < '0' || currentChar > '9') {
                digitsOnly = false;
            }
            char lowerChar = Character.toLowerCase(currentChar);
            if (lowerChar < 'a' || lowerChar > 'z') {
                lettersOnly = false;
            }
            if (index > 0) {
                int charDelta = currentChar - raw.charAt(index - 1);
                asciiAscending = asciiAscending && charDelta == 1;
                asciiDescending = asciiDescending && charDelta == -1;
            }
        }
        if (asciiAscending || asciiDescending) {
            return true;
        }
        if (digitsOnly && isCyclicStepOne(raw, '0', 10)) {
            return true;
        }
        return lettersOnly && isCyclicStepOne(raw.toLowerCase(Locale.ROOT), 'a', 26);
    }
    private static boolean isCyclicStepOne(String value, char baseChar, int modulus) {
        boolean ascending = true;
        boolean descending = true;
        for (int index = 1; index < value.length(); index++) {
            int previousOffset = value.charAt(index - 1) - baseChar;
            int currentOffset = value.charAt(index) - baseChar;
            ascending = ascending && (previousOffset + 1) % modulus == currentOffset;
            descending = descending && (previousOffset + modulus - 1) % modulus == currentOffset;
        }
        return ascending || descending;
    }
    private static String derive(String raw, byte[] salt, int rounds) {
        var spec = new PBEKeySpec(raw.toCharArray(), salt, rounds, 256);
        try {
            return Base64.getEncoder().encodeToString(
                    SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        } finally {
            spec.clearPassword();
        }
    }
    public static boolean matches(String raw, String hash) {
        return matchesLegacyPbkdf2(raw, hash);
    }

    /** 验证存量 {@code pbkdf2-sha256$<rounds>$<salt>$<derived>} 口令哈希（纯 JDK，保持灾备独立编译）。 */
    public static boolean matchesLegacyPbkdf2(String raw, String hash) {
        if (raw == null || hash == null) {
            return false;
        }
        try {
            String[] p = hash.split("\\$");
            if (p.length != 4 || !p[0].equals("pbkdf2-sha256"))
                return false;
            int rounds = Integer.parseInt(p[1]);
            if (rounds < 100000 || rounds > 1000000)
                return false;
            return MessageDigest.isEqual(p[3].getBytes(StandardCharsets.US_ASCII),
                    derive(raw, Base64.getDecoder().decode(p[2]), rounds).getBytes(StandardCharsets.US_ASCII));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
    /** 使用 CSPRNG 生成 8 位随机数字自提码（与任何环境变量密钥完全解耦）。 */
    public static String randomPickupCode() {
        return String.format(Locale.ROOT, "%08d", RANDOM.get().nextInt(100_000_000));
    }
}
