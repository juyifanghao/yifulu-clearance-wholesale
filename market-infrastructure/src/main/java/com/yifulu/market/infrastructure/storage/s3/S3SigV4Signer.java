package com.yifulu.market.infrastructure.storage.s3;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * 纯 JDK 17 标准 AWS Signature Version 4（{@code AWS4-HMAC-SHA256}）签名器。
 *
 * <p>同时支持请求头签名（{@code Authorization} / {@code x-amz-date} / {@code x-amz-content-sha256} /
 * {@code host}）与查询参数预签名 URL（{@code X-Amz-Algorithm} / {@code X-Amz-Credential} /
 * {@code X-Amz-Date} / {@code X-Amz-Expires} / {@code X-Amz-SignedHeaders} /
 * {@code X-Amz-Signature}），兼容阿里云 OSS S3 协议端点与 MinIO。
 */
public final class S3SigV4Signer {

    /** AWS Signature Version 4 算法标识。 */
    public static final String ALGORITHM = "AWS4-HMAC-SHA256";

    /** S3 服务名。 */
    public static final String SERVICE_S3 = "s3";

    /** SigV4 派生密钥终止标识。 */
    public static final String TERMINATOR = "aws4_request";

    /** 预签名 URL 规范负载哈希占位值。 */
    public static final String UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";

    /** 空请求体的 SHA-256 小写十六进制摘要。 */
    public static final String EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    /** AWS SigV4 协议层允许的最大预签名秒数（7 天）；业务层 60 秒硬上限由配置与端口额外强制。 */
    public static final long PROTOCOL_MAX_EXPIRES_SECONDS = 604_800L;

    private static final DateTimeFormatter AMZ_DATE_FORMAT = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'")
            .withZone(ZoneOffset.UTC);
    private static final DateTimeFormatter DATE_STAMP_FORMAT = DateTimeFormatter.ofPattern("yyyyMMdd")
            .withZone(ZoneOffset.UTC);
    private static final char[] HEX_LOWER = "0123456789abcdef".toCharArray();
    private static final char[] HEX_UPPER = "0123456789ABCDEF".toCharArray();

    private S3SigV4Signer() {
    }

    /** 查询参数键值对（保留多值与原始顺序，在规范化时按编码后名+值字典序排序）。 */
    public record QueryParam(String name, String value) {
        public QueryParam {
            Objects.requireNonNull(name, "name");
            value = value == null ? "" : value;
        }
    }

    /** 请求头签名计算结果。 */
    public record SignedHeaderResult(
            String authorizationHeader,
            String amzDate,
            String payloadSha256,
            String signedHeaders,
            String canonicalRequest,
            String stringToSign,
            String signature,
            Map<String, String> signedHeaderMap) {}

    /** 查询参数预签名 URL 计算结果。 */
    public record PresignedUrlResult(
            String url,
            String amzDate,
            String signedHeaders,
            String canonicalRequest,
            String stringToSign,
            String signature) {}

    /**
     * 对 HTTP 请求生成标准 AWS SigV4 请求头签名。
     *
     * @param method HTTP 方法（如 {@code GET}/{@code PUT}/{@code DELETE}/{@code HEAD}）
     * @param rawPath 未编码的规范路径（如 {@code /test.txt} 或 {@code /bucket/key}）
     * @param queryParams 查询参数列表（可为空）
     * @param headers 待签名请求头集合（必须包含 {@code host}，大小写不敏感）
     * @param payloadSha256 请求体 SHA-256 十六进制小写摘要（空体传 {@link #EMPTY_SHA256}）
     * @param accessKeyId 访问密钥 ID
     * @param secretAccessKey 访问密钥 Secret
     * @param region 区域标识（如 {@code oss-cn-hangzhou} / {@code us-east-1}）
     * @param timestamp UTC 签名时间戳
     * @return 完整的规范请求、待签串、签名与 {@code Authorization} 请求头
     */
    public static SignedHeaderResult signHeaders(
            String method,
            String rawPath,
            List<QueryParam> queryParams,
            Map<String, String> headers,
            String payloadSha256,
            String accessKeyId,
            String secretAccessKey,
            String region,
            Instant timestamp) {
        String normalizedMethod = requireNonBlank(method, "method").toUpperCase(Locale.ROOT);
        String hashedPayload = requireNonBlank(payloadSha256, "payloadSha256");
        requireNonBlank(accessKeyId, "accessKeyId");
        requireNonBlank(secretAccessKey, "secretAccessKey");
        requireNonBlank(region, "region");
        Objects.requireNonNull(timestamp, "timestamp");

        String amzDate = formatAmzDate(timestamp);
        String dateStamp = formatDateStamp(timestamp);
        TreeMap<String, String> normalizedHeaders = normalizeHeaders(headers, amzDate, hashedPayload);
        if (!normalizedHeaders.containsKey("host")) {
            throw new IllegalArgumentException("AWS SigV4 请求头签名必须包含 host 头");
        }

        String canonicalUri = encodeUriPath(rawPath);
        String canonicalQuery = buildCanonicalQueryString(queryParams);
        String canonicalHeaders = buildCanonicalHeaders(normalizedHeaders);
        String signedHeaders = String.join(";", normalizedHeaders.keySet());
        String canonicalRequest = buildCanonicalRequest(
                normalizedMethod, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, hashedPayload);

        String credentialScope = dateStamp + "/" + region + "/" + SERVICE_S3 + "/" + TERMINATOR;
        String stringToSign = buildStringToSign(amzDate, credentialScope, canonicalRequest);
        byte[] signingKey = deriveSigningKey(secretAccessKey, dateStamp, region, SERVICE_S3);
        String signature = toLowerHex(hmacSha256(signingKey, stringToSign.getBytes(StandardCharsets.UTF_8)));

        String authorization = ALGORITHM
                + " Credential=" + accessKeyId + "/" + credentialScope
                + ", SignedHeaders=" + signedHeaders
                + ", Signature=" + signature;

        Map<String, String> outgoingHeaders = new LinkedHashMap<>(normalizedHeaders);
        outgoingHeaders.put("authorization", authorization);
        return new SignedHeaderResult(
                authorization,
                amzDate,
                hashedPayload,
                signedHeaders,
                canonicalRequest,
                stringToSign,
                signature,
                Collections.unmodifiableMap(outgoingHeaders));
    }

    /**
     * 生成标准 AWS SigV4 查询参数预签名 URL（使用 {@code UNSIGNED-PAYLOAD}）。
     *
     * @param method HTTP 方法（通常为 {@code GET}）
     * @param schemeAndAuthority 协议与主机端口前缀（如 {@code https://examplebucket.s3.amazonaws.com}）
     * @param hostHeader 参与签名的规范 {@code host} 头值
     * @param rawPath 未编码的对象路径（如 {@code /test.txt}）
     * @param extraQueryParams 额外查询参数（可为空）
     * @param accessKeyId 访问密钥 ID
     * @param secretAccessKey 访问密钥 Secret
     * @param region 区域标识
     * @param timestamp UTC 签发时间
     * @param expiresSeconds 有效期秒数（协议范围 {@code [1, 604800]}）
     * @return 包含最终预签名 URL 与签名中间细节的结果对象
     */
    public static PresignedUrlResult presignUrl(
            String method,
            String schemeAndAuthority,
            String hostHeader,
            String rawPath,
            List<QueryParam> extraQueryParams,
            String accessKeyId,
            String secretAccessKey,
            String region,
            Instant timestamp,
            long expiresSeconds) {
        String normalizedMethod = requireNonBlank(method, "method").toUpperCase(Locale.ROOT);
        String base = stripTrailingSlash(requireNonBlank(schemeAndAuthority, "schemeAndAuthority"));
        String host = normalizeHeaderValue(requireNonBlank(hostHeader, "hostHeader"));
        requireNonBlank(accessKeyId, "accessKeyId");
        requireNonBlank(secretAccessKey, "secretAccessKey");
        requireNonBlank(region, "region");
        Objects.requireNonNull(timestamp, "timestamp");
        if (expiresSeconds < 1L || expiresSeconds > PROTOCOL_MAX_EXPIRES_SECONDS) {
            throw new IllegalArgumentException("X-Amz-Expires 超出 S3 协议合法范围: " + expiresSeconds);
        }

        String amzDate = formatAmzDate(timestamp);
        String dateStamp = formatDateStamp(timestamp);
        String credentialScope = dateStamp + "/" + region + "/" + SERVICE_S3 + "/" + TERMINATOR;
        String signedHeaders = "host";

        List<QueryParam> allParams = new ArrayList<>();
        if (extraQueryParams != null) {
            allParams.addAll(extraQueryParams);
        }
        allParams.add(new QueryParam("X-Amz-Algorithm", ALGORITHM));
        allParams.add(new QueryParam("X-Amz-Credential", accessKeyId + "/" + credentialScope));
        allParams.add(new QueryParam("X-Amz-Date", amzDate));
        allParams.add(new QueryParam("X-Amz-Expires", Long.toString(expiresSeconds)));
        allParams.add(new QueryParam("X-Amz-SignedHeaders", signedHeaders));

        String canonicalUri = encodeUriPath(rawPath);
        String canonicalQuery = buildCanonicalQueryString(allParams);
        String canonicalHeaders = "host:" + host + "\n";
        String canonicalRequest = buildCanonicalRequest(
                normalizedMethod, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, UNSIGNED_PAYLOAD);

        String stringToSign = buildStringToSign(amzDate, credentialScope, canonicalRequest);
        byte[] signingKey = deriveSigningKey(secretAccessKey, dateStamp, region, SERVICE_S3);
        String signature = toLowerHex(hmacSha256(signingKey, stringToSign.getBytes(StandardCharsets.UTF_8)));

        String finalUrl = base + canonicalUri + "?" + canonicalQuery + "&X-Amz-Signature=" + signature;
        return new PresignedUrlResult(
                finalUrl,
                amzDate,
                signedHeaders,
                canonicalRequest,
                stringToSign,
                signature);
    }

    /** 计算字节数组的 SHA-256 小写十六进制摘要。 */
    public static String sha256Hex(byte[] bytes) {
        Objects.requireNonNull(bytes, "bytes");
        return toLowerHex(sha256(bytes));
    }

    /** 计算 UTF-8 字符串的 SHA-256 小写十六进制摘要。 */
    public static String sha256Hex(String text) {
        Objects.requireNonNull(text, "text");
        return sha256Hex(text.getBytes(StandardCharsets.UTF_8));
    }

    /** 按 AWS SigV4 规范派生四级 HMAC-SHA256 签名密钥。 */
    public static byte[] deriveSigningKey(String secretAccessKey, String dateStamp, String region, String service) {
        byte[] kSecret = ("AWS4" + secretAccessKey).getBytes(StandardCharsets.UTF_8);
        byte[] kDate = hmacSha256(kSecret, dateStamp.getBytes(StandardCharsets.UTF_8));
        byte[] kRegion = hmacSha256(kDate, region.getBytes(StandardCharsets.UTF_8));
        byte[] kService = hmacSha256(kRegion, service.getBytes(StandardCharsets.UTF_8));
        return hmacSha256(kService, TERMINATOR.getBytes(StandardCharsets.UTF_8));
    }

    /** 计算 HMAC-SHA256 消息认证码。 */
    public static byte[] hmacSha256(byte[] key, byte[] message) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(message);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HmacSHA256 计算失败", e);
        }
    }

    /** RFC 3986 规范路径编码（保留斜杠分隔符 {@code /}）。 */
    public static String encodeUriPath(String rawPath) {
        if (rawPath == null || rawPath.isEmpty()) {
            return "/";
        }
        String normalized = rawPath.startsWith("/") ? rawPath : "/" + rawPath;
        return rfc3986Encode(normalized, false);
    }

    /** RFC 3986 查询参数名或值编码（斜杠一并编码为 {@code %2F}）。 */
    public static String encodeUriComponent(String rawValue) {
        return rfc3986Encode(rawValue == null ? "" : rawValue, true);
    }

    /** 按编码后的参数名升序、同名按编码后的参数值升序构造规范查询串。 */
    public static String buildCanonicalQueryString(List<QueryParam> queryParams) {
        if (queryParams == null || queryParams.isEmpty()) {
            return "";
        }
        List<QueryParam> encoded = new ArrayList<>(queryParams.size());
        for (QueryParam param : queryParams) {
            encoded.add(new QueryParam(encodeUriComponent(param.name()), encodeUriComponent(param.value())));
        }
        encoded.sort(Comparator.comparing(QueryParam::name).thenComparing(QueryParam::value));
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < encoded.size(); i++) {
            if (i > 0) {
                sb.append('&');
            }
            QueryParam item = encoded.get(i);
            sb.append(item.name()).append('=').append(item.value());
        }
        return sb.toString();
    }

    /** 格式化 UTC 时间为 SigV4 {@code yyyyMMdd'T'HHmmss'Z'}。 */
    public static String formatAmzDate(Instant timestamp) {
        return AMZ_DATE_FORMAT.format(timestamp);
    }

    /** 格式化 UTC 时间为 SigV4 {@code yyyyMMdd}。 */
    public static String formatDateStamp(Instant timestamp) {
        return DATE_STAMP_FORMAT.format(timestamp);
    }

    /** 按 AWS SigV4 Trimall 规范裁剪并折叠请求头值内部连续空白。 */
    public static String normalizeHeaderValue(String rawValue) {
        if (rawValue == null) {
            return "";
        }
        String trimmed = rawValue.trim();
        StringBuilder sb = new StringBuilder(trimmed.length());
        boolean previousSpace = false;
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            boolean space = (ch == ' ' || ch == '\t');
            if (space) {
                if (!previousSpace) {
                    sb.append(' ');
                    previousSpace = true;
                }
            } else {
                sb.append(ch);
                previousSpace = false;
            }
        }
        return sb.toString();
    }

    private static TreeMap<String, String> normalizeHeaders(
            Map<String, String> headers,
            String amzDate,
            String payloadSha256) {
        TreeMap<String, String> normalized = new TreeMap<>();
        if (headers != null) {
            for (Map.Entry<String, String> entry : headers.entrySet()) {
                if (entry.getKey() == null || entry.getKey().isBlank()) {
                    continue;
                }
                String lowerName = entry.getKey().trim().toLowerCase(Locale.ROOT);
                normalized.put(lowerName, normalizeHeaderValue(entry.getValue()));
            }
        }
        normalized.put("x-amz-date", amzDate);
        normalized.put("x-amz-content-sha256", payloadSha256);
        return normalized;
    }

    private static String buildCanonicalHeaders(TreeMap<String, String> sortedHeaders) {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> entry : sortedHeaders.entrySet()) {
            sb.append(entry.getKey()).append(':').append(entry.getValue()).append('\n');
        }
        return sb.toString();
    }

    private static String buildCanonicalRequest(
            String method,
            String canonicalUri,
            String canonicalQuery,
            String canonicalHeaders,
            String signedHeaders,
            String hashedPayload) {
        return method + '\n'
                + canonicalUri + '\n'
                + canonicalQuery + '\n'
                + canonicalHeaders + '\n'
                + signedHeaders + '\n'
                + hashedPayload;
    }

    private static String buildStringToSign(String amzDate, String credentialScope, String canonicalRequest) {
        return ALGORITHM + '\n'
                + amzDate + '\n'
                + credentialScope + '\n'
                + sha256Hex(canonicalRequest);
    }

    private static String rfc3986Encode(String value, boolean encodeSlash) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        StringBuilder sb = new StringBuilder(bytes.length);
        for (byte rawByte : bytes) {
            int b = rawByte & 0xFF;
            if (isUnreservedRfc3986(b) || (!encodeSlash && b == '/')) {
                sb.append((char) b);
            } else {
                sb.append('%').append(HEX_UPPER[b >>> 4]).append(HEX_UPPER[b & 0x0F]);
            }
        }
        return sb.toString();
    }

    private static boolean isUnreservedRfc3986(int b) {
        return (b >= 'A' && b <= 'Z')
                || (b >= 'a' && b <= 'z')
                || (b >= '0' && b <= '9')
                || b == '-'
                || b == '_'
                || b == '.'
                || b == '~';
    }

    private static byte[] sha256(byte[] bytes) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(bytes);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("SHA-256 计算失败", e);
        }
    }

    private static String toLowerHex(byte[] bytes) {
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int b = bytes[i] & 0xFF;
            out[i * 2] = HEX_LOWER[b >>> 4];
            out[i * 2 + 1] = HEX_LOWER[b & 0x0F];
        }
        return new String(out);
    }

    private static String stripTrailingSlash(String value) {
        int end = value.length();
        while (end > 0 && value.charAt(end - 1) == '/') {
            end--;
        }
        return value.substring(0, end);
    }

    private static String requireNonBlank(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " 不能为空");
        }
        return value;
    }
}
