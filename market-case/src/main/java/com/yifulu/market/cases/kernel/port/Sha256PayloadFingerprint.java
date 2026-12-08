package com.yifulu.market.cases.kernel.port;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Objects;

/**
 * 纯 JDK 确定性 SHA-256 请求指纹与键哈希默认实现。
 */
public final class Sha256PayloadFingerprint implements PayloadFingerprintPort {
    private static final HexFormat HEX_FORMAT = HexFormat.of();

    private final ReceiptSerializerPort serializer;

    public Sha256PayloadFingerprint() {
        this(new SimpleJdkReceiptSerializer());
    }

    public Sha256PayloadFingerprint(ReceiptSerializerPort serializer) {
        this.serializer = Objects.requireNonNull(serializer, "serializer");
    }

    @Override
    public String fingerprint(Object payload) {
        String canonicalPayload = serializer.serialize(payload);
        return sha256Hex(canonicalPayload);
    }

    @Override
    public String hashKey(String rawKey) {
        Objects.requireNonNull(rawKey, "rawKey");
        return sha256Hex(rawKey);
    }

    private static String sha256Hex(String text) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hashBytes = digest.digest(text.getBytes(StandardCharsets.UTF_8));
            return HEX_FORMAT.formatHex(hashBytes);
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("JDK 缺少 SHA-256 摘要算法", unavailable);
        }
    }
}
