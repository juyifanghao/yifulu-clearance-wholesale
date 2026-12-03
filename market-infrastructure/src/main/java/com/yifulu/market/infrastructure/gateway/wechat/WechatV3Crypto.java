package com.yifulu.market.infrastructure.gateway.wechat;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.types.BusinessException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.time.Clock;
import java.util.Base64;
import java.util.Map;
import java.util.Objects;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
/** APIv3 SHA256/RSA 签名、可信公钥验签和 AES-GCM 解密。先验签，再解密；解密不替代身份验证。 */
public final class WechatV3Crypto {
    private WechatV3Crypto() {
    }
    public static PrivateKey privateKey(String pem) {
        try {
            return KeyFactory.getInstance("RSA")
                    .generatePrivate(new PKCS8EncodedKeySpec(decodePem(pem, "PRIVATE KEY")));
        } catch (Exception e) {
            throw new IllegalArgumentException("Expected PKCS8 RSA private key", e);
        }
    }
    public static PublicKey publicKey(String pem) {
        try {
            if (pem != null && pem.contains("-----BEGIN CERTIFICATE-----")) {
                byte[] der = decodePem(pem, "CERTIFICATE");
                var cert = java.security.cert.CertificateFactory.getInstance("X.509")
                        .generateCertificate(new java.io.ByteArrayInputStream(der));
                PublicKey key = cert.getPublicKey();
                if (!"RSA".equalsIgnoreCase(key.getAlgorithm()))
                    throw new IllegalArgumentException("Expected RSA X.509 certificate public key");
                return key;
            }
            return KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(decodePem(pem, "PUBLIC KEY")));
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Expected X509 RSA public key or certificate", e);
        }
    }
    private static byte[] decodePem(String pem, String label) {
        Objects.requireNonNull(pem, "pem");
        String begin = "-----BEGIN " + label + "-----";
        String end = "-----END " + label + "-----";
        int start = pem.indexOf(begin);
        int stop = start >= 0 ? pem.indexOf(end, start + begin.length()) : -1;
        if (start < 0 || stop < 0)
            throw new IllegalArgumentException("Missing PEM boundary for " + label);
        return Base64.getDecoder().decode(pem.substring(start + begin.length(), stop).replaceAll("\\s", ""));
    }
    public static String sign(PrivateKey key, String data) {
        try {
            Signature s = Signature.getInstance("SHA256withRSA");
            s.initSign(key);
            s.update(data.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(s.sign());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
    public static void verify(Map<String, PublicKey> trusted, Map<String, String> h, String body, Clock clock) {
        try {
            String serial = h.get("wechatpay-serial"), ts = h.get("wechatpay-timestamp"),
                    nonce = h.get("wechatpay-nonce"), sig = h.get("wechatpay-signature");
            if (serial == null || ts == null || nonce == null || sig == null || !trusted.containsKey(serial)
                    || nonce.length() > 128 || sig.startsWith("WECHATPAY/SIGNTEST/"))
                throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
            long time = Long.parseLong(ts), now = clock.instant().getEpochSecond();
            if (time < now - 300 || time > now + 300)
                throw new BusinessException(GatewayErrorCode.WECHAT_TIMESTAMP_INVALID);
            Signature verifier = Signature.getInstance("SHA256withRSA");
            verifier.initVerify(trusted.get(serial));
            verifier.update((ts + "\n" + nonce + "\n" + body + "\n").getBytes(StandardCharsets.UTF_8));
            if (!verifier.verify(Base64.getDecoder().decode(sig)))
                throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
    }
    public static String decrypt(String key, String nonce, String associated, String cipher) {
        try {
            byte[] rawKey = key.getBytes(StandardCharsets.UTF_8);
            if (rawKey.length != 32)
                throw new IllegalArgumentException();
            Cipher aes = Cipher.getInstance("AES/GCM/NoPadding");
            aes.init(Cipher.DECRYPT_MODE, new SecretKeySpec(rawKey, "AES"),
                    new GCMParameterSpec(128, nonce.getBytes(StandardCharsets.UTF_8)));
            if (associated != null)
                aes.updateAAD(associated.getBytes(StandardCharsets.UTF_8));
            return new String(aes.doFinal(Base64.getDecoder().decode(cipher)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_DECRYPTION_FAILED);
        }
    }
}
