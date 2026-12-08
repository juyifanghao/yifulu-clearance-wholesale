package com.yifulu.market.infrastructure.cloud;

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
 * 纯 JDK 17 阿里云 OpenAPI V3（{@code ACS3-HMAC-SHA256}）签名器。
 *
 * <p>严格遵循阿里云 OpenAPI V3 规范：
 * <ol>
 *   <li>构造 {@code CanonicalRequest}：HTTP 方法、RFC 3986 规范路径、字典序百分号编码规范查询串、
 *       小写排序规范请求头（含 {@code host}、{@code x-acs-action}、{@code x-acs-content-sha256}、
 *       {@code x-acs-date}、{@code x-acs-signature-nonce}、{@code x-acs-version}）、已签请求头列表、
 *       请求体 SHA-256 小写十六进制摘要；</li>
 *   <li>构造 {@code StringToSign = "ACS3-HMAC-SHA256\n" + sha256Hex(CanonicalRequest)}；</li>
 *   <li>以 {@code AccessKeySecret} 直接计算 {@code HMAC-SHA256} 并输出标准 {@code Authorization} 头；</li>
 *   <li>严禁在任何异常消息或返回值中回显 {@code accessKeySecret}。</li>
 * </ol>
 */
public final class AliyunAcs3Signer {

    /** 阿里云 OpenAPI V3 签名算法标识。 */
    public static final String ALGORITHM = "ACS3-HMAC-SHA256";

    /** 空请求体的 SHA-256 小写十六进制摘要。 */
    public static final String EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    private static final DateTimeFormatter ACS_DATE_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss'Z'")
            .withZone(ZoneOffset.UTC);
    private static final char[] HEX_LOWER = "0123456789abcdef".toCharArray();
    private static final char[] HEX_UPPER = "0123456789ABCDEF".toCharArray();

    private AliyunAcs3Signer() {
    }

    /** 查询参数键值对（支持重复键，规范化时按编码后键名与键值字典序稳定排序）。 */
    public record QueryParam(String name, String value) {
        public QueryParam {
            Objects.requireNonNull(name, "name");
            value = value == null ? "" : value;
        }
    }

    /** 签名输入参数封装（{@link #toString()} 彻底隐藏密钥明文）。 */
    public record SignRequest(
            String method,
            String rawPath,
            List<QueryParam> queryParams,
            Map<String, String> extraHeaders,
            String host,
            String action,
            String version,
            byte[] payload,
            String accessKeyId,
            String accessKeySecret,
            Instant timestamp,
            String nonce) {

        public SignRequest {
            Objects.requireNonNull(timestamp, "timestamp");
            queryParams = queryParams == null ? List.of() : List.copyOf(queryParams);
            extraHeaders = extraHeaders == null ? Map.of() : Map.copyOf(extraHeaders);
            payload = payload == null ? new byte[0] : payload.clone();
        }

        @Override
        public String toString() {
            return "SignRequest{"
                    + "method='" + method + '\''
                    + ", rawPath='" + rawPath + '\''
                    + ", host='" + host + '\''
                    + ", action='" + action + '\''
                    + ", version='" + version + '\''
                    + ", accessKeyId='***'"
                    + ", accessKeySecret='***'"
                    + ", timestamp=" + timestamp
                    + ", nonce='" + nonce + '\''
                    + '}';
        }
    }

    /** ACS3 签名计算完整结果。 */
    public record SignedResult(
            String authorizationHeader,
            String acsDate,
            String signatureNonce,
            String payloadSha256,
            String canonicalQueryString,
            String signedHeaders,
            String canonicalRequest,
            String stringToSign,
            String signature,
            Map<String, String> signedHeaderMap) {}

    /** 对阿里云 OpenAPI V3 请求执行标准 {@code ACS3-HMAC-SHA256} 签名。 */
    public static SignedResult sign(SignRequest request) {
        Objects.requireNonNull(request, "request");
        String method = requireNonBlank(request.method(), "method").toUpperCase(Locale.ROOT);
        String host = normalizeHeaderValue(requireNonBlank(request.host(), "host"));
        String action = normalizeHeaderValue(requireNonBlank(request.action(), "action"));
        String version = normalizeHeaderValue(requireNonBlank(request.version(), "version"));
        String accessKeyId = requireNonBlank(request.accessKeyId(), "accessKeyId");
        String accessKeySecret = requireNonBlank(request.accessKeySecret(), "accessKeySecret");
        String nonce = normalizeHeaderValue(requireNonBlank(request.nonce(), "nonce"));

        String acsDate = formatAcsDate(request.timestamp());
        String payloadSha256 = sha256Hex(request.payload());
        TreeMap<String, String> canonicalHeaderMap = buildSignedHeaderMap(
                request.extraHeaders(), host, action, version, acsDate, nonce, payloadSha256);

        String canonicalUri = encodeUriPath(request.rawPath());
        String canonicalQuery = buildCanonicalQueryString(request.queryParams());
        String canonicalHeaders = buildCanonicalHeaders(canonicalHeaderMap);
        String signedHeaders = String.join(";", canonicalHeaderMap.keySet());
        String canonicalRequest = method + '\n'
                + canonicalUri + '\n'
                + canonicalQuery + '\n'
                + canonicalHeaders + '\n'
                + signedHeaders + '\n'
                + payloadSha256;

        String stringToSign = ALGORITHM + '\n' + sha256Hex(canonicalRequest);
        String signature = hmacSha256Hex(accessKeySecret, stringToSign);
        String authorization = ALGORITHM
                + " Credential=" + accessKeyId
                + ",SignedHeaders=" + signedHeaders
                + ",Signature=" + signature;

        Map<String, String> outgoingHeaders = new LinkedHashMap<>(canonicalHeaderMap);
        outgoingHeaders.put("authorization", authorization);
        return new SignedResult(
                authorization,
                acsDate,
                nonce,
                payloadSha256,
                canonicalQuery,
                signedHeaders,
                canonicalRequest,
                stringToSign,
                signature,
                Collections.unmodifiableMap(outgoingHeaders));
    }

    /** 格式化 UTC 时间为阿里云 ACS3 标准时间 {@code yyyy-MM-dd'T'HH:mm:ss'Z'}。 */
    public static String formatAcsDate(Instant timestamp) {
        Objects.requireNonNull(timestamp, "timestamp");
        return ACS_DATE_FORMAT.format(timestamp);
    }

    /** 计算字节数组的 SHA-256 小写十六进制摘要。 */
    public static String sha256Hex(byte[] bytes) {
        Objects.requireNonNull(bytes, "bytes");
        try {
            return toLowerHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("SHA-256 摘要计算失败", e);
        }
    }

    /** 计算 UTF-8 字符串的 SHA-256 小写十六进制摘要。 */
    public static String sha256Hex(String text) {
        Objects.requireNonNull(text, "text");
        return sha256Hex(text.getBytes(StandardCharsets.UTF_8));
    }

    /** 计算 HMAC-SHA256 小写十六进制签名（异常绝不暴露密钥）。 */
    public static String hmacSha256Hex(String secretKey, String message) {
        requireNonBlank(secretKey, "secretKey");
        Objects.requireNonNull(message, "message");
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secretKey.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return toLowerHex(mac.doFinal(message.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("ACS3 HMAC-SHA256 签名计算失败");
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

    /** RFC 3986 查询参数编码（包括中文、空格与斜杠均转为大写百分号编码）。 */
    public static String encodeUriComponent(String rawValue) {
        return rfc3986Encode(rawValue == null ? "" : rawValue, true);
    }

    /** 按编码后参数名升序、同名按编码后参数值升序拼接规范查询串。 */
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

    /** 规范化请求头值：去首尾空白并折叠内部连续空白为单个空格。 */
    public static String normalizeHeaderValue(String rawValue) {
        if (rawValue == null) {
            return "";
        }
        String trimmed = rawValue.trim();
        StringBuilder sb = new StringBuilder(trimmed.length());
        boolean previousSpace = false;
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (ch == ' ' || ch == '\t') {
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

    private static TreeMap<String, String> buildSignedHeaderMap(
            Map<String, String> extraHeaders,
            String host,
            String action,
            String version,
            String acsDate,
            String nonce,
            String payloadSha256) {
        TreeMap<String, String> sorted = new TreeMap<>();
        if (extraHeaders != null) {
            for (Map.Entry<String, String> entry : extraHeaders.entrySet()) {
                if (entry.getKey() == null || entry.getKey().isBlank()) {
                    continue;
                }
                String lowerName = entry.getKey().trim().toLowerCase(Locale.ROOT);
                if (isAcsSignableHeader(lowerName)) {
                    sorted.put(lowerName, normalizeHeaderValue(entry.getValue()));
                }
            }
        }
        sorted.put("host", host);
        sorted.put("x-acs-action", action);
        sorted.put("x-acs-content-sha256", payloadSha256);
        sorted.put("x-acs-date", acsDate);
        sorted.put("x-acs-signature-nonce", nonce);
        sorted.put("x-acs-version", version);
        return sorted;
    }

    private static boolean isAcsSignableHeader(String lowerHeaderName) {
        return lowerHeaderName.startsWith("x-acs-")
                || "host".equals(lowerHeaderName)
                || "content-type".equals(lowerHeaderName);
    }

    private static String buildCanonicalHeaders(TreeMap<String, String> sortedHeaders) {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> entry : sortedHeaders.entrySet()) {
            sb.append(entry.getKey()).append(':').append(entry.getValue()).append('\n');
        }
        return sb.toString();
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

    private static String toLowerHex(byte[] bytes) {
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int b = bytes[i] & 0xFF;
            out[i * 2] = HEX_LOWER[b >>> 4];
            out[i * 2 + 1] = HEX_LOWER[b & 0x0F];
        }
        return new String(out);
    }

    private static String requireNonBlank(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " 不能为空");
        }
        return value;
    }
}
