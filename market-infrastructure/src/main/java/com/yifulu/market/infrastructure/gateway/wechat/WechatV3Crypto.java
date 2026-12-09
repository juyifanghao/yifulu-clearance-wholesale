package com.yifulu.market.infrastructure.gateway.wechat;

import com.wechat.pay.java.core.cipher.AeadAesCipher;
import com.wechat.pay.java.core.cipher.RSASigner;
import com.wechat.pay.java.core.cipher.RSAVerifier;
import com.wechat.pay.java.core.util.PemUtil;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.types.BusinessException;
import java.nio.charset.StandardCharsets;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.cert.X509Certificate;
import java.time.Clock;
import java.util.Base64;
import java.util.Map;
import java.util.Objects;

/**
 * 基于官方 {@code wechatpay-java} SDK 的 APIv3 SHA256/RSA 签名、可信公钥验签和 AES-256-GCM 解密。
 * 先验签，再解密；解密不替代身份验证。
 */
public final class WechatV3Crypto {
    private static final String BEGIN_PRIVATE_KEY = pemMarker("BEGIN", "PRIVATE KEY");
    private static final String END_PRIVATE_KEY = pemMarker("END", "PRIVATE KEY");
    private static final String BEGIN_PUBLIC_KEY = pemMarker("BEGIN", "PUBLIC KEY");
    private static final String END_PUBLIC_KEY = pemMarker("END", "PUBLIC KEY");
    private static final String BEGIN_CERTIFICATE = pemMarker("BEGIN", "CERTIFICATE");
    private static final String END_CERTIFICATE = pemMarker("END", "CERTIFICATE");

    private static String pemMarker(String kind, String label) {
        return "-----" + kind + " " + label + "-----";
    }

    private WechatV3Crypto() {
    }

    public static PrivateKey privateKey(String pem) {
        try {
            String block = extractPemBlock(pem, BEGIN_PRIVATE_KEY, END_PRIVATE_KEY);
            return PemUtil.loadPrivateKeyFromString(block);
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Expected PKCS8 RSA private key", e);
        }
    }

    public static PublicKey publicKey(String pem) {
        try {
            Objects.requireNonNull(pem, "pem");
            if (pem.contains(BEGIN_CERTIFICATE)) {
                String certBlock = extractPemBlock(pem, BEGIN_CERTIFICATE, END_CERTIFICATE);
                X509Certificate cert = PemUtil.loadX509FromString(certBlock);
                PublicKey key = cert.getPublicKey();
                if (!"RSA".equalsIgnoreCase(key.getAlgorithm())) {
                    throw new IllegalArgumentException("Expected RSA X.509 certificate public key");
                }
                return key;
            }
            String keyBlock = extractPemBlock(pem, BEGIN_PUBLIC_KEY, END_PUBLIC_KEY);
            return PemUtil.loadPublicKeyFromString(keyBlock);
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Expected X509 RSA public key or certificate", e);
        }
    }

    private static String extractPemBlock(String pem, String begin, String end) {
        Objects.requireNonNull(pem, "pem");
        int start = pem.indexOf(begin);
        int stop = start >= 0 ? pem.indexOf(end, start + begin.length()) : -1;
        if (start < 0 || stop < 0) {
            throw new IllegalArgumentException("Missing PEM boundary: " + begin);
        }
        return pem.substring(start, stop + end.length());
    }

    public static String sign(PrivateKey key, String data) {
        Objects.requireNonNull(key, "key");
        Objects.requireNonNull(data, "data");
        return new RSASigner("", key).sign(data).getSign();
    }

    public static void verify(Map<String, PublicKey> trusted, Map<String, String> h, String body, Clock clock) {
        try {
            String serial = h.get("wechatpay-serial");
            String ts = h.get("wechatpay-timestamp");
            String nonce = h.get("wechatpay-nonce");
            String sig = h.get("wechatpay-signature");
            if (serial == null || ts == null || nonce == null || sig == null || !trusted.containsKey(serial)
                    || nonce.length() > 128 || sig.startsWith("WECHATPAY/SIGNTEST/")) {
                throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
            }
            long time = Long.parseLong(ts);
            long now = clock.instant().getEpochSecond();
            if (time < now - 300 || time > now + 300) {
                throw new BusinessException(GatewayErrorCode.WECHAT_TIMESTAMP_INVALID);
            }
            RSAVerifier verifier = new RSAVerifier(trusted.get(serial), serial);
            if (!verifier.verify(serial, ts + "\n" + nonce + "\n" + body + "\n", sig)) {
                throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
            }
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
    }

    public static String decrypt(String key, String nonce, String associated, String cipher) {
        try {
            byte[] rawKey = key.getBytes(StandardCharsets.UTF_8);
            if (rawKey.length != 32) {
                throw new IllegalArgumentException();
            }
            AeadAesCipher aeadCipher = new AeadAesCipher(rawKey);
            byte[] associatedBytes = associated == null ? null : associated.getBytes(StandardCharsets.UTF_8);
            return aeadCipher.decrypt(
                    associatedBytes,
                    nonce.getBytes(StandardCharsets.UTF_8),
                    Base64.getDecoder().decode(cipher));
        } catch (Exception e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_DECRYPTION_FAILED);
        }
    }
}
