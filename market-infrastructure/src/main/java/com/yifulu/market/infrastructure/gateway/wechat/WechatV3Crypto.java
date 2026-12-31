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

    public static X509Certificate loadX509Certificate(String pem) {
        try {
            Objects.requireNonNull(pem, "pem");
            String certBlock = extractPemBlock(pem, BEGIN_CERTIFICATE, END_CERTIFICATE);
            X509Certificate cert = PemUtil.loadX509FromString(certBlock);
            PublicKey key = cert.getPublicKey();
            if (!"RSA".equalsIgnoreCase(key.getAlgorithm())) {
                throw new IllegalArgumentException("Expected RSA X.509 certificate public key");
            }
            return cert;
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Expected X509 RSA certificate", e);
        }
    }

    public static PublicKey publicKey(String pem) {
        try {
            Objects.requireNonNull(pem, "pem");
            if (pem.contains(BEGIN_CERTIFICATE)) {
                return loadX509Certificate(pem).getPublicKey();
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
            String serial = headerIgnoreCase(h, "wechatpay-serial");
            PublicKey key = serial == null ? null : trusted.get(serial);
            if (key == null) {
                throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
            }
            verifyWithVerifier(serial, new RSAVerifier(key, serial), h, body, clock);
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
    }

    /** 复用预构建的只读 {@link RSAVerifier} 映射执行回调/应答验签。 */
    public static void verifyWithVerifiers(
            Map<String, RSAVerifier> verifiers, Map<String, String> h, String body, Clock clock) {
        try {
            String serial = headerIgnoreCase(h, "wechatpay-serial");
            RSAVerifier verifier = serial == null ? null : verifiers.get(serial);
            if (verifier == null) {
                throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
            }
            verifyWithVerifier(serial, verifier, h, body, clock);
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
    }

    /** 零 I/O 预检微信回调/应答签名头与 ±300s 时间窗；在触发任何 /v3/certificates 外呼前拦截缺头、探针与超窗请求。 */
    static void preValidateSignatureHeaders(Map<String, String> h, String body, Clock clock) {
        if (h == null || body == null) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
        String serial = headerIgnoreCase(h, "wechatpay-serial");
        String ts = headerIgnoreCase(h, "wechatpay-timestamp");
        String nonce = headerIgnoreCase(h, "wechatpay-nonce");
        String sig = headerIgnoreCase(h, "wechatpay-signature");
        if (serial == null || serial.isBlank()
                || ts == null || ts.isBlank()
                || nonce == null || nonce.isBlank()
                || sig == null || sig.isBlank()
                || nonce.length() > 128
                || sig.startsWith("WECHATPAY/SIGNTEST/")) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
        long time;
        try {
            time = Long.parseLong(ts);
        } catch (NumberFormatException e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
        long now = clock.instant().getEpochSecond();
        if (time < now - 300 || time > now + 300) {
            throw new BusinessException(GatewayErrorCode.WECHAT_TIMESTAMP_INVALID);
        }
    }

    /** 使用指定序列号对应的 {@link RSAVerifier} 执行回调/应答验签（含 ±300s 时间戳与探针拦截）。 */
    public static void verifyWithVerifier(
            String serial, RSAVerifier verifier, Map<String, String> h, String body, Clock clock) {
        try {
            if (serial == null || serial.isBlank() || verifier == null) {
                throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
            }
            preValidateSignatureHeaders(h, body, clock);
            String ts = headerIgnoreCase(h, "wechatpay-timestamp");
            String nonce = headerIgnoreCase(h, "wechatpay-nonce");
            String sig = headerIgnoreCase(h, "wechatpay-signature");
            if (!verifier.verify(serial, ts + "\n" + nonce + "\n" + body + "\n", sig)) {
                throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
            }
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_SIGNATURE_INVALID);
        }
    }

    static String headerIgnoreCase(Map<String, String> headers, String lowerCaseName) {
        if (headers == null || headers.isEmpty()) {
            return null;
        }
        String direct = headers.get(lowerCaseName);
        if (direct != null) {
            return direct;
        }
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            if (entry.getKey() != null && entry.getKey().equalsIgnoreCase(lowerCaseName)) {
                return entry.getValue();
            }
        }
        return null;
    }

    public static String decrypt(String key, String nonce, String associated, String cipher) {
        try {
            byte[] rawKey = key.getBytes(StandardCharsets.UTF_8);
            if (rawKey.length != 32) {
                throw new IllegalArgumentException();
            }
            return decrypt(new AeadAesCipher(rawKey), nonce, associated, cipher);
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_DECRYPTION_FAILED);
        }
    }

    /** 复用预构建的只读 {@link AeadAesCipher} 执行回调资源解密。 */
    public static String decrypt(AeadAesCipher aeadCipher, String nonce, String associated, String cipher) {
        try {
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
