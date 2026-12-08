package com.yifulu.market.app.cloud;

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
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * 独立实现阿里云 OpenAPI V3（{@code ACS3-HMAC-SHA256}）验签的本地仿真 HTTP 服务端（端口 {@code 18119}）。
 *
 * <p>刻意不复用生产 {@code AliyunAcs3Signer} 代码，确保自证试验中一旦破坏生产签名器（如破坏规范头排序或密钥输入），
 * 本仿真服务端会真实返回 {@code 403 Forbidden}。
 */
final class LocalAliyunSmsSimulatorServer implements AutoCloseable {

    private static final char[] HEX_LOWER = "0123456789abcdef".toCharArray();
    private static final char[] HEX_UPPER = "0123456789ABCDEF".toCharArray();

    private final HttpServer server;
    private final String expectedAccessKeyId;
    private final String expectedAccessKeySecret;
    private final AtomicInteger healthStatus = new AtomicInteger(200);
    private final AtomicInteger bizSequence = new AtomicInteger(1000);
    private final AtomicReference<ForcedResponse> forcedResponse = new AtomicReference<>();
    private final AtomicReference<Map<String, String>> lastVerifiedParams = new AtomicReference<>(Map.of());

    record ForcedResponse(int httpStatus, String jsonBody) {}

    LocalAliyunSmsSimulatorServer(int port, String accessKeyId, String accessKeySecret) throws IOException {
        this.expectedAccessKeyId = accessKeyId;
        this.expectedAccessKeySecret = accessKeySecret;
        this.server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        this.server.setExecutor(Executors.newCachedThreadPool());
        this.server.createContext("/", this::handleExchange);
        this.server.start();
    }

    void setHealthStatus(int statusCode) {
        healthStatus.set(statusCode);
    }

    void forceNextResponse(int httpStatus, String jsonBody) {
        forcedResponse.set(new ForcedResponse(httpStatus, jsonBody));
    }

    void clearForcedResponse() {
        forcedResponse.set(null);
    }

    Map<String, String> lastVerifiedParams() {
        return lastVerifiedParams.get();
    }

    @Override
    public void close() {
        server.stop(0);
    }

    private void handleExchange(HttpExchange exchange) throws IOException {
        try {
            if ("HEAD".equalsIgnoreCase(exchange.getRequestMethod())) {
                exchange.sendResponseHeaders(healthStatus.get(), -1);
                exchange.close();
                return;
            }
            byte[] body = exchange.getRequestBody().readAllBytes();
            if (!verifyAcs3Signature(exchange, body)) {
                sendJson(
                        exchange,
                        403,
                        "{\"Code\":\"SignatureDoesNotMatch\",\"Message\":\"ACS3 signature verification failed\","
                                + "\"RequestId\":\"REQ-403-SIG\"}");
                return;
            }
            Map<String, String> decodedParams = parseRawQueryMap(exchange.getRequestURI().getRawQuery());
            lastVerifiedParams.set(decodedParams);

            ForcedResponse forced = forcedResponse.get();
            if (forced != null) {
                sendJson(exchange, forced.httpStatus(), forced.jsonBody());
                return;
            }

            int seq = bizSequence.incrementAndGet();
            String json = "{\"Code\":\"OK\",\"Message\":\"OK\",\"BizId\":\"BIZ-"
                    + seq
                    + "\",\"RequestId\":\"REQ-"
                    + seq
                    + "\"}";
            sendJson(exchange, 200, json);
        } catch (Exception e) {
            sendJson(exchange, 500, "{\"Code\":\"InternalError\",\"Message\":\"Simulator error\"}");
        }
    }

    private boolean verifyAcs3Signature(HttpExchange exchange, byte[] requestBody) {
        Headers headers = exchange.getRequestHeaders();
        String authHeader = lookupSingleHeader(headers, "authorization");
        if (authHeader == null || !authHeader.startsWith("ACS3-HMAC-SHA256 ")) {
            return false;
        }
        Map<String, String> authParts = parseAuthParts(authHeader.substring("ACS3-HMAC-SHA256 ".length()));
        String credential = authParts.get("Credential");
        String signedHeaders = authParts.get("SignedHeaders");
        String providedSignature = authParts.get("Signature");
        if (!expectedAccessKeyId.equals(credential) || signedHeaders == null || providedSignature == null) {
            return false;
        }
        if (!isSortedSignedHeaderList(signedHeaders)) {
            return false;
        }
        String action = lookupSingleHeader(headers, "x-acs-action");
        String version = lookupSingleHeader(headers, "x-acs-version");
        String acsDate = lookupSingleHeader(headers, "x-acs-date");
        String nonce = lookupSingleHeader(headers, "x-acs-signature-nonce");
        String contentSha = lookupSingleHeader(headers, "x-acs-content-sha256");
        if (!"SendSms".equals(action)
                || !"2017-05-25".equals(version)
                || acsDate == null
                || nonce == null
                || contentSha == null) {
            return false;
        }
        if (!sha256Hex(requestBody).equals(contentSha)) {
            return false;
        }
        String canonicalHeaders = buildCanonicalHeaders(headers, signedHeaders);
        if (canonicalHeaders == null) {
            return false;
        }
        String canonicalQuery = buildCanonicalQuery(exchange.getRequestURI().getRawQuery());
        String canonicalRequest = exchange.getRequestMethod().toUpperCase(Locale.ROOT) + "\n"
                + exchange.getRequestURI().getRawPath() + "\n"
                + canonicalQuery + "\n"
                + canonicalHeaders + "\n"
                + signedHeaders + "\n"
                + contentSha;
        String stringToSign = "ACS3-HMAC-SHA256\n" + sha256Hex(canonicalRequest.getBytes(StandardCharsets.UTF_8));
        String expectedSignature = hmacSha256Hex(expectedAccessKeySecret, stringToSign);
        return MessageDigest.isEqual(
                expectedSignature.getBytes(StandardCharsets.UTF_8),
                providedSignature.getBytes(StandardCharsets.UTF_8));
    }

    private static boolean isSortedSignedHeaderList(String signedHeaders) {
        String[] parts = signedHeaders.split(";");
        if (parts.length < 6) {
            return false;
        }
        for (int i = 1; i < parts.length; i++) {
            if (parts[i - 1].compareTo(parts[i]) >= 0) {
                return false;
            }
        }
        return true;
    }

    private static String buildCanonicalHeaders(Headers headers, String signedHeaders) {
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

    private static String lookupSingleHeader(Headers headers, String name) {
        List<String> values = lookupHeaderCaseInsensitive(headers, name);
        return (values == null || values.isEmpty()) ? null : values.get(0);
    }

    private static List<String> lookupHeaderCaseInsensitive(Headers headers, String targetName) {
        for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
            if (entry.getKey() != null && entry.getKey().equalsIgnoreCase(targetName)) {
                return entry.getValue();
            }
        }
        return null;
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

    private static String buildCanonicalQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isEmpty()) {
            return "";
        }
        List<String[]> encodedPairs = new ArrayList<>();
        for (String part : rawQuery.split("&")) {
            if (part.isEmpty()) {
                continue;
            }
            int eq = part.indexOf('=');
            String rawK = eq >= 0 ? part.substring(0, eq) : part;
            String rawV = eq >= 0 ? part.substring(eq + 1) : "";
            String decodedK = URLDecoder.decode(rawK, StandardCharsets.UTF_8);
            String decodedV = URLDecoder.decode(rawV, StandardCharsets.UTF_8);
            encodedPairs.add(new String[]{encodeRfc3986(decodedK), encodeRfc3986(decodedV)});
        }
        encodedPairs.sort(Comparator.comparing((String[] p) -> p[0]).thenComparing(p -> p[1]));
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < encodedPairs.size(); i++) {
            if (i > 0) {
                sb.append('&');
            }
            sb.append(encodedPairs.get(i)[0]).append('=').append(encodedPairs.get(i)[1]);
        }
        return sb.toString();
    }

    private static Map<String, String> parseRawQueryMap(String rawQuery) {
        Map<String, String> map = new LinkedHashMap<>();
        if (rawQuery == null || rawQuery.isEmpty()) {
            return map;
        }
        for (String part : rawQuery.split("&")) {
            if (part.isEmpty()) {
                continue;
            }
            int eq = part.indexOf('=');
            String k = eq >= 0 ? part.substring(0, eq) : part;
            String v = eq >= 0 ? part.substring(eq + 1) : "";
            map.put(URLDecoder.decode(k, StandardCharsets.UTF_8), URLDecoder.decode(v, StandardCharsets.UTF_8));
        }
        return map;
    }

    private static void sendJson(HttpExchange exchange, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=UTF-8");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }

    private static String encodeRfc3986(String s) {
        byte[] bytes = s.getBytes(StandardCharsets.UTF_8);
        StringBuilder sb = new StringBuilder(bytes.length);
        for (byte raw : bytes) {
            int b = raw & 0xFF;
            if ((b >= 'A' && b <= 'Z')
                    || (b >= 'a' && b <= 'z')
                    || (b >= '0' && b <= '9')
                    || b == '-'
                    || b == '_'
                    || b == '.'
                    || b == '~') {
                sb.append((char) b);
            } else {
                sb.append('%').append(HEX_UPPER[b >>> 4]).append(HEX_UPPER[b & 0x0F]);
            }
        }
        return sb.toString();
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            return toLowerHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String hmacSha256Hex(String secret, String message) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return toLowerHex(mac.doFinal(message.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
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
}
