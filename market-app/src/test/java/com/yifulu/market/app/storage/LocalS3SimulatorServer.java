package com.yifulu.market.app.storage;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * 独立实现 AWS SigV4 验签与过期校验的本地 S3 协议仿真 HTTP 服务器（用于端口 18105 真实端到端测试）。
 *
 * <p>独立验证官方 AWS SDK v2 客户端发出的标准 AWS SigV4 签名与预签名查询参数，
 * 一旦签名被篡改或预签名过期，本服务端验签会真实返回 {@code 403 Forbidden}。
 */
final class LocalS3SimulatorServer implements AutoCloseable {

    private static final DateTimeFormatter AMZ_DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'")
            .withZone(ZoneOffset.UTC);
    private static final char[] HEX_LOWER = "0123456789abcdef".toCharArray();
    private static final char[] HEX_UPPER = "0123456789ABCDEF".toCharArray();

    private final HttpServer server;
    private final String accessKeyId;
    private final String secretAccessKey;
    private final String region;
    private final String publicBucket;
    private final String privateBucket;
    private final MutableClock clock;
    private final Map<String, Map<String, StoredObject>> buckets = new ConcurrentHashMap<>();
    private final Map<String, AtomicInteger> forcedHeadStatuses = new ConcurrentHashMap<>();

    record StoredObject(byte[] bytes, String contentType) {}

    /** 可控 UTC 时钟，用于确定性验证 60 秒预签名到期与 61 秒拒绝。 */
    static final class MutableClock extends Clock {
        private volatile Instant current;

        MutableClock(Instant initial) {
            this.current = initial;
        }

        void advance(Duration delta) {
            this.current = this.current.plus(delta);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }

    LocalS3SimulatorServer(
            int port,
            String accessKeyId,
            String secretAccessKey,
            String region,
            String publicBucket,
            String privateBucket,
            MutableClock clock) throws IOException {
        this.accessKeyId = accessKeyId;
        this.secretAccessKey = secretAccessKey;
        this.region = region;
        this.publicBucket = publicBucket;
        this.privateBucket = privateBucket;
        this.clock = clock;
        this.buckets.put(publicBucket, new ConcurrentHashMap<>());
        this.buckets.put(privateBucket, new ConcurrentHashMap<>());
        this.forcedHeadStatuses.put(publicBucket, new AtomicInteger(200));
        this.forcedHeadStatuses.put(privateBucket, new AtomicInteger(200));

        this.server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        this.server.setExecutor(Executors.newCachedThreadPool());
        this.server.createContext("/", this::handleExchange);
        this.server.start();
    }

    void setBucketHeadStatus(String bucket, int statusCode) {
        forcedHeadStatuses.get(bucket).set(statusCode);
    }

    boolean containsObject(String bucket, String key) {
        Map<String, StoredObject> store = buckets.get(bucket);
        return store != null && store.containsKey(key);
    }

    StoredObject inspectObject(String bucket, String key) {
        Map<String, StoredObject> store = buckets.get(bucket);
        return store == null ? null : store.get(key);
    }

    @Override
    public void close() {
        server.stop(0);
    }

    private void handleExchange(HttpExchange exchange) throws IOException {
        try {
            exchange.getResponseHeaders().set("Connection", "close");
            byte[] requestBody = exchange.getRequestBody().readAllBytes();
            if (!authenticateRequest(exchange, requestBody)) {
                sendText(exchange, 403, "SignatureDoesNotMatch");
                return;
            }
            Route route = parsePathStyleRoute(exchange.getRequestURI().getRawPath());
            if (route == null || !buckets.containsKey(route.bucket())) {
                sendText(exchange, 404, "NoSuchBucket");
                return;
            }
            dispatch(exchange, route, requestBody);
        } catch (Exception e) {
            sendText(exchange, 500, "InternalError: " + e.getMessage());
        }
    }

    private void dispatch(HttpExchange exchange, Route route, byte[] requestBody) throws IOException {
        String method = exchange.getRequestMethod().toUpperCase(Locale.ROOT);
        Map<String, StoredObject> bucketStore = buckets.get(route.bucket());

        if ("HEAD".equals(method) && route.key().isEmpty()) {
            int headStatus = forcedHeadStatuses.get(route.bucket()).get();
            exchange.sendResponseHeaders(headStatus, -1);
            exchange.close();
            return;
        }
        if (route.key().isEmpty()) {
            sendText(exchange, 400, "MissingObjectKey");
            return;
        }
        switch (method) {
            case "PUT" -> {
                String ct = exchange.getRequestHeaders().getFirst("Content-Type");
                bucketStore.put(route.key(), new StoredObject(requestBody, ct == null ? "" : ct));
                exchange.sendResponseHeaders(200, -1);
                exchange.close();
            }
            case "GET" -> {
                StoredObject obj = bucketStore.get(route.key());
                if (obj == null) {
                    sendText(exchange, 404, "NoSuchKey");
                    return;
                }
                if (!obj.contentType().isEmpty()) {
                    exchange.getResponseHeaders().set("Content-Type", obj.contentType());
                }
                exchange.sendResponseHeaders(200, obj.bytes().length);
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(obj.bytes());
                }
            }
            case "DELETE" -> {
                bucketStore.remove(route.key());
                exchange.sendResponseHeaders(204, -1);
                exchange.close();
            }
            default -> sendText(exchange, 405, "MethodNotAllowed");
        }
    }

    private boolean authenticateRequest(HttpExchange exchange, byte[] requestBody) {
        String rawQuery = exchange.getRequestURI().getRawQuery();
        if (rawQuery != null && rawQuery.contains("X-Amz-Signature=")) {
            return verifyPresignedQuery(exchange, rawQuery);
        }
        String authHeader = exchange.getRequestHeaders().getFirst("Authorization");
        if (authHeader != null && authHeader.startsWith("AWS4-HMAC-SHA256 ")) {
            return verifyAuthorizationHeader(exchange, authHeader, requestBody);
        }
        return false;
    }

    private boolean verifyAuthorizationHeader(HttpExchange exchange, String authHeader, byte[] requestBody) {
        Map<String, String> parts = parseAuthParts(authHeader.substring("AWS4-HMAC-SHA256 ".length()));
        String credential = parts.get("Credential");
        String signedHeaders = parts.get("SignedHeaders");
        String providedSig = parts.get("Signature");
        if (credential == null || signedHeaders == null || providedSig == null) {
            return false;
        }
        String[] credParts = credential.split("/");
        if (credParts.length != 5
                || !accessKeyId.equals(credParts[0])
                || !region.equals(credParts[2])
                || !"s3".equals(credParts[3])
                || !"aws4_request".equals(credParts[4])) {
            return false;
        }
        String dateStamp = credParts[1];
        String amzDate = exchange.getRequestHeaders().getFirst("x-amz-date");
        String contentSha = exchange.getRequestHeaders().getFirst("x-amz-content-sha256");
        if (amzDate == null || !amzDate.startsWith(dateStamp) || contentSha == null) {
            return false;
        }
        if (!"UNSIGNED-PAYLOAD".equals(contentSha) && !sha256Hex(requestBody).equals(contentSha)) {
            return false;
        }
        String canonicalHeaders = buildCanonicalHeadersFromExchange(exchange.getRequestHeaders(), signedHeaders);
        if (canonicalHeaders == null) {
            return false;
        }
        String canonicalQuery = buildCanonicalQuery(parseRawQuery(exchange.getRequestURI().getRawQuery()), null);
        String canonicalRequest = exchange.getRequestMethod().toUpperCase(Locale.ROOT) + "\n"
                + exchange.getRequestURI().getRawPath() + "\n"
                + canonicalQuery + "\n"
                + canonicalHeaders + "\n"
                + signedHeaders + "\n"
                + contentSha;
        String scope = dateStamp + "/" + region + "/s3/aws4_request";
        String expectedSig = computeSigV4Signature(amzDate, dateStamp, scope, canonicalRequest);
        return constantTimeEquals(expectedSig, providedSig);
    }

    private boolean verifyPresignedQuery(HttpExchange exchange, String rawQuery) {
        List<String[]> pairs = parseRawQuery(rawQuery);
        Map<String, String> singleParams = new LinkedHashMap<>();
        for (String[] pair : pairs) {
            singleParams.put(pair[0], pair[1]);
        }
        if (!"AWS4-HMAC-SHA256".equals(singleParams.get("X-Amz-Algorithm"))) {
            return false;
        }
        String credential = singleParams.get("X-Amz-Credential");
        String amzDate = singleParams.get("X-Amz-Date");
        String expiresStr = singleParams.get("X-Amz-Expires");
        String signedHeaders = singleParams.get("X-Amz-SignedHeaders");
        String providedSig = singleParams.get("X-Amz-Signature");
        if (credential == null || amzDate == null || expiresStr == null
                || signedHeaders == null || providedSig == null) {
            return false;
        }
        String[] credParts = credential.split("/");
        if (credParts.length != 5
                || !accessKeyId.equals(credParts[0])
                || !region.equals(credParts[2])
                || !"s3".equals(credParts[3])
                || !"aws4_request".equals(credParts[4])) {
            return false;
        }
        long expiresSeconds;
        Instant signedAt;
        try {
            expiresSeconds = Long.parseLong(expiresStr);
            signedAt = Instant.from(AMZ_DATE_FMT.parse(amzDate));
        } catch (Exception e) {
            return false;
        }
        if (expiresSeconds < 1L || expiresSeconds > 604_800L) {
            return false;
        }
        Instant now = clock.instant();
        if (now.isAfter(signedAt.plusSeconds(expiresSeconds)) || now.isBefore(signedAt.minusSeconds(300))) {
            return false;
        }
        String canonicalHeaders = buildCanonicalHeadersFromExchange(exchange.getRequestHeaders(), signedHeaders);
        if (canonicalHeaders == null) {
            return false;
        }
        String canonicalQuery = buildCanonicalQuery(pairs, "X-Amz-Signature");
        String canonicalRequest = exchange.getRequestMethod().toUpperCase(Locale.ROOT) + "\n"
                + exchange.getRequestURI().getRawPath() + "\n"
                + canonicalQuery + "\n"
                + canonicalHeaders + "\n"
                + signedHeaders + "\n"
                + "UNSIGNED-PAYLOAD";
        String dateStamp = credParts[1];
        String scope = dateStamp + "/" + region + "/s3/aws4_request";
        String expectedSig = computeSigV4Signature(amzDate, dateStamp, scope, canonicalRequest);
        return constantTimeEquals(expectedSig, providedSig);
    }

    private String buildCanonicalHeadersFromExchange(Headers headers, String signedHeaders) {
        StringBuilder sb = new StringBuilder();
        for (String name : signedHeaders.split(";")) {
            List<String> values = lookupHeaderCaseInsensitive(headers, name);
            if (values == null || values.isEmpty()) {
                return null;
            }
            String joined = String.join(",", values).trim().replaceAll("[ \\t]+", " ");
            sb.append(name).append(':').append(joined).append('\n');
        }
        return sb.toString();
    }

    private static List<String> lookupHeaderCaseInsensitive(Headers headers, String targetName) {
        for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
            if (entry.getKey() != null && entry.getKey().equalsIgnoreCase(targetName)) {
                return entry.getValue();
            }
        }
        return null;
    }

    private String computeSigV4Signature(String amzDate, String dateStamp, String scope, String canonicalRequest) {
        String stringToSign = "AWS4-HMAC-SHA256\n"
                + amzDate + "\n"
                + scope + "\n"
                + sha256Hex(canonicalRequest.getBytes(StandardCharsets.UTF_8));
        byte[] kSecret = ("AWS4" + secretAccessKey).getBytes(StandardCharsets.UTF_8);
        byte[] kDate = hmac(kSecret, dateStamp);
        byte[] kRegion = hmac(kDate, region);
        byte[] kService = hmac(kRegion, "s3");
        byte[] kSigning = hmac(kService, "aws4_request");
        return toLowerHex(hmac(kSigning, stringToSign));
    }

    private static Map<String, String> parseAuthParts(String body) {
        Map<String, String> map = new LinkedHashMap<>();
        for (String token : body.split(",")) {
            int eq = token.indexOf('=');
            if (eq > 0) {
                map.put(token.substring(0, eq).trim(), token.substring(eq + 1).trim());
            }
        }
        return map;
    }

    private static List<String[]> parseRawQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isEmpty()) {
            return List.of();
        }
        List<String[]> result = new ArrayList<>();
        for (String part : rawQuery.split("&")) {
            if (part.isEmpty()) {
                continue;
            }
            int eq = part.indexOf('=');
            String k = eq >= 0 ? part.substring(0, eq) : part;
            String v = eq >= 0 ? part.substring(eq + 1) : "";
            result.add(new String[]{
                    URLDecoder.decode(k, StandardCharsets.UTF_8),
                    URLDecoder.decode(v, StandardCharsets.UTF_8)
            });
        }
        return result;
    }

    private static String buildCanonicalQuery(List<String[]> decodedPairs, String excludeKey) {
        List<String[]> encoded = new ArrayList<>();
        for (String[] pair : decodedPairs) {
            if (excludeKey != null && excludeKey.equals(pair[0])) {
                continue;
            }
            encoded.add(new String[]{encodeComponent(pair[0]), encodeComponent(pair[1])});
        }
        encoded.sort(Comparator.comparing((String[] p) -> p[0]).thenComparing(p -> p[1]));
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < encoded.size(); i++) {
            if (i > 0) {
                sb.append('&');
            }
            sb.append(encoded.get(i)[0]).append('=').append(encoded.get(i)[1]);
        }
        return sb.toString();
    }

    private static Route parsePathStyleRoute(String rawPath) {
        if (rawPath == null || rawPath.length() < 2 || !rawPath.startsWith("/")) {
            return null;
        }
        String withoutLeading = rawPath.substring(1);
        int slash = withoutLeading.indexOf('/');
        if (slash < 0) {
            return new Route(URLDecoder.decode(withoutLeading, StandardCharsets.UTF_8), "");
        }
        String bucket = URLDecoder.decode(withoutLeading.substring(0, slash), StandardCharsets.UTF_8);
        String key = URLDecoder.decode(withoutLeading.substring(slash + 1), StandardCharsets.UTF_8);
        return new Route(bucket, key);
    }

    private static void sendText(HttpExchange exchange, int status, String message) throws IOException {
        if ("HEAD".equalsIgnoreCase(exchange.getRequestMethod())) {
            exchange.sendResponseHeaders(status, -1);
            exchange.close();
            return;
        }
        byte[] bytes = message.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "text/plain; charset=UTF-8");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }

    private static byte[] hmac(byte[] key, String message) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(message.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            return toLowerHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String encodeComponent(String s) {
        byte[] bytes = s.getBytes(StandardCharsets.UTF_8);
        StringBuilder sb = new StringBuilder(bytes.length);
        for (byte raw : bytes) {
            int b = raw & 0xFF;
            if ((b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z') || (b >= '0' && b <= '9')
                    || b == '-' || b == '_' || b == '.' || b == '~') {
                sb.append((char) b);
            } else {
                sb.append('%').append(HEX_UPPER[b >>> 4]).append(HEX_UPPER[b & 0x0F]);
            }
        }
        return sb.toString();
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

    private static boolean constantTimeEquals(String a, String b) {
        return MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
    }

    private record Route(String bucket, String key) {}
}
