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
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
public final class Crypto {
    private static final SecureRandom RANDOM = new SecureRandom();
    private Crypto() {
    }
    public static String token() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
    public static String sha256Bytes(byte[] value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
    public static String sha256(String value) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
    public static String password(String raw) {
        Checks.text(raw, "PASSWORD", 200);
        BusinessException.require(raw.length() >= 12, GatewayErrorCode.PASSWORD_TOO_SHORT);
        byte[] salt = new byte[16];
        RANDOM.nextBytes(salt);
        return "pbkdf2-sha256$210000$" + Base64.getEncoder().encodeToString(salt) + "$" + derive(raw, salt, 210000);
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
    public static String pickupCode(String secret, String shipmentId) {
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            String hex = HexFormat.of()
                    .formatHex(mac.doFinal(("pickup:" + shipmentId).getBytes(StandardCharsets.UTF_8)));
            return String.format(java.util.Locale.ROOT, "%08d",
                    Long.parseUnsignedLong(hex.substring(0, 13), 16) % 100_000_000L);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
