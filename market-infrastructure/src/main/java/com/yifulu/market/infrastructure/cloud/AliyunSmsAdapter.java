package com.yifulu.market.infrastructure.cloud;

import com.yifulu.market.domain.shared.adapter.port.SmsNotificationPort;
import com.yifulu.market.infrastructure.cloud.AliyunAcs3Signer.QueryParam;
import com.yifulu.market.infrastructure.cloud.AliyunAcs3Signer.SignRequest;
import com.yifulu.market.infrastructure.cloud.AliyunAcs3Signer.SignedResult;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.function.Supplier;

/**
 * 纯 JDK 17 阿里云短信（Dysmsapi OpenAPI V3）HTTP 适配器。
 *
 * <p>使用 {@link AliyunAcs3Signer} 生成 {@code ACS3-HMAC-SHA256} 签名并通过 {@link HttpClient}
 * 调用 {@code SendSms}（{@code x-acs-action: SendSms}，{@code x-acs-version: 2017-05-25}）。
 * 所有业务拒绝与 HTTP 非 2xx 均映射为彻底脱敏的 {@link AliyunSmsException}，绝不回显明文手机号或访问密钥。
 */
public final class AliyunSmsAdapter implements SmsNotificationPort {

    /** 阿里云短信发送动作名。 */
    public static final String ACTION_SEND_SMS = "SendSms";

    /** 阿里云短信 OpenAPI 版本号。 */
    public static final String API_VERSION = "2017-05-25";

    private static final String PROVIDER_OK_CODE = "OK";
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final char[] HEX_LOWER = "0123456789abcdef".toCharArray();

    private final AliyunSmsConfig config;
    private final HttpClient httpClient;
    private final Clock clock;
    private final Supplier<String> nonceSupplier;

    /** 使用默认 JDK {@link HttpClient}、UTC 时钟与加密随机 Nonce 构造适配器。 */
    public AliyunSmsAdapter(AliyunSmsConfig config) {
        this(config, defaultHttpClient(config), Clock.systemUTC(), AliyunSmsAdapter::generateNonce);
    }

    /** 完整依赖注入构造器（支持确定性时钟、Nonce 与测试用 HTTP 客户端）。 */
    public AliyunSmsAdapter(
            AliyunSmsConfig config,
            HttpClient httpClient,
            Clock clock,
            Supplier<String> nonceSupplier) {
        this.config = Objects.requireNonNull(config, "config");
        this.httpClient = Objects.requireNonNull(httpClient, "httpClient");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.nonceSupplier = Objects.requireNonNull(nonceSupplier, "nonceSupplier");
    }

    private static HttpClient defaultHttpClient(AliyunSmsConfig config) {
        Objects.requireNonNull(config, "config");
        return HttpClient.newBuilder()
                .connectTimeout(config.connectTimeout())
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    /** 返回脱敏后的配置对象。 */
    public AliyunSmsConfig config() {
        return config;
    }

    @Override
    public SendSmsResult sendTemplateSms(SmsSendCommand command) {
        Objects.requireNonNull(command, "command");
        String phone = SmsNotificationPort.validatePhoneNumber(command.phoneNumber());
        String maskedPhone = SmsNotificationPort.maskPhoneNumber(phone);
        String signName = command.signName().isBlank() ? config.signName() : command.signName();
        List<QueryParam> queryParams = buildQueryParams(phone, signName, command);

        String hostHeader = resolveHostHeader(config.endpoint());
        String requestPath = resolveCanonicalPath(config.endpoint());
        SignedResult signed = AliyunAcs3Signer.sign(new SignRequest(
                "POST",
                requestPath,
                queryParams,
                Map.of(),
                hostHeader,
                ACTION_SEND_SMS,
                API_VERSION,
                new byte[0],
                config.accessKeyId(),
                config.accessKeySecret(),
                clock.instant(),
                nonceSupplier.get()));

        HttpRequest httpRequest = buildHttpRequest(requestPath, signed);
        HttpResponse<String> response = executeHttp(httpRequest, maskedPhone);
        return parseAndValidateResponse(response, maskedPhone, command.outId());
    }

    @Override
    public boolean healthy() {
        try {
            HttpRequest probe = HttpRequest.newBuilder(config.endpoint())
                    .timeout(config.connectTimeout())
                    .method("HEAD", HttpRequest.BodyPublishers.noBody())
                    .build();
            HttpResponse<Void> response = httpClient.send(probe, HttpResponse.BodyHandlers.discarding());
            int status = response.statusCode();
            return status >= 200 && status < 500;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (IOException | RuntimeException e) {
            return false;
        }
    }

    private List<QueryParam> buildQueryParams(String phone, String signName, SmsSendCommand command) {
        List<QueryParam> params = new ArrayList<>(5);
        params.add(new QueryParam("PhoneNumbers", phone));
        params.add(new QueryParam("SignName", signName));
        params.add(new QueryParam("TemplateCode", command.templateCode()));
        params.add(new QueryParam("OutId", command.outId()));
        if (!command.templateParams().isEmpty()) {
            params.add(new QueryParam("TemplateParam", serializeTemplateParamsJson(command.templateParams())));
        }
        return params;
    }

    private HttpRequest buildHttpRequest(String requestPath, SignedResult signed) {
        String authorityBase = config.endpoint().getScheme() + "://" + config.endpoint().getRawAuthority();
        URI requestUri = URI.create(authorityBase + requestPath + "?" + signed.canonicalQueryString());
        HttpRequest.Builder builder = HttpRequest.newBuilder(requestUri)
                .timeout(config.requestTimeout())
                .POST(HttpRequest.BodyPublishers.noBody());
        for (Map.Entry<String, String> entry : signed.signedHeaderMap().entrySet()) {
            // JDK HttpClient 自动根据目标 URI 发送 Host 头，严禁手动设置受限 Host 头。
            if ("host".equalsIgnoreCase(entry.getKey())) {
                continue;
            }
            builder.header(entry.getKey(), entry.getValue());
        }
        return builder.build();
    }

    private HttpResponse<String> executeHttp(HttpRequest request, String maskedPhone) {
        try {
            return httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AliyunSmsException(0, "SMS_INTERRUPTED", "", maskedPhone, "短信请求线程被中断");
        } catch (IOException e) {
            throw new AliyunSmsException(
                    0, "SMS_NETWORK_ERROR", "", maskedPhone, "短信通道网络通信失败: " + e.getClass().getSimpleName());
        }
    }

    private SendSmsResult parseAndValidateResponse(
            HttpResponse<String> response,
            String maskedPhone,
            String outId) {
        int status = response.statusCode();
        String body = response.body() == null ? "" : response.body();
        String code = extractJsonStringField(body, "Code");
        String bizId = sanitizeErrorMessage(extractJsonStringField(body, "BizId"));
        String requestId = sanitizeErrorMessage(extractJsonStringField(body, "RequestId"));
        String providerMessage = sanitizeErrorMessage(extractJsonStringField(body, "Message"));

        if (status >= 200 && status < 300 && PROVIDER_OK_CODE.equals(code)) {
            return new SendSmsResult(
                    true,
                    maskedPhone,
                    PROVIDER_OK_CODE,
                    requestId,
                    bizId,
                    outId,
                    "短信发送已受理");
        }

        String resolvedCode = code.isEmpty() ? "HTTP_" + status : sanitizeErrorMessage(code);
        String detail = status >= 200 && status < 300
                ? "短信通道业务拒绝" + (providerMessage.isEmpty() ? "" : ": " + providerMessage)
                : "短信通道返回非 2xx 响应";
        throw new AliyunSmsException(status, resolvedCode, requestId, maskedPhone, detail);
    }

    private String sanitizeErrorMessage(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String redacted = SmsNotificationPort.redactPhoneNumbers(raw.strip());
        redacted = redacted.replace(config.accessKeySecret(), "***");
        redacted = redacted.replace(config.accessKeyId(), "***");
        if (redacted.length() > 160) {
            return redacted.substring(0, 160);
        }
        return redacted;
    }

    /** 将模板参数按字典序序列化为紧凑 JSON 对象字符串（纯 JDK，零第三方依赖）。 */
    static String serializeTemplateParamsJson(Map<String, String> params) {
        TreeMap<String, String> sorted = new TreeMap<>(params);
        StringBuilder sb = new StringBuilder();
        sb.append('{');
        boolean first = true;
        for (Map.Entry<String, String> entry : sorted.entrySet()) {
            if (!first) {
                sb.append(',');
            }
            first = false;
            appendJsonString(sb, entry.getKey());
            sb.append(':');
            appendJsonString(sb, entry.getValue());
        }
        sb.append('}');
        return sb.toString();
    }

    private static void appendJsonString(StringBuilder sb, String text) {
        sb.append('"');
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            switch (ch) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (ch < 0x20) {
                        sb.append(String.format(Locale.ROOT, "\\u%04x", (int) ch));
                    } else {
                        sb.append(ch);
                    }
                }
            }
        }
        sb.append('"');
    }

    private record ParsedJsonString(String value, int nextIndex) {}

    /** 从阿里云 OpenAPI 顶层 JSON 对象响应体中提取指定字符串字段（严格区分对象键与值，忽略嵌套层级）。 */
    static String extractJsonStringField(String json, String fieldName) {
        if (json == null || json.isEmpty() || fieldName == null) {
            return "";
        }
        int pos = skipWhitespace(json, 0);
        if (pos >= json.length() || json.charAt(pos) != '{') {
            return "";
        }
        pos = skipWhitespace(json, pos + 1);
        while (pos < json.length() && json.charAt(pos) != '}') {
            ParsedJsonString key = parseJsonStringToken(json, pos);
            if (key == null) {
                return "";
            }
            pos = skipWhitespace(json, key.nextIndex());
            if (pos >= json.length() || json.charAt(pos) != ':') {
                return "";
            }
            pos = skipWhitespace(json, pos + 1);
            if (fieldName.equals(key.value())) {
                return readMatchedStringValue(json, pos);
            }
            pos = skipJsonValue(json, pos);
            if (pos < 0) {
                return "";
            }
            pos = skipWhitespace(json, pos);
            if (pos >= json.length() || json.charAt(pos) != ',') {
                return "";
            }
            pos = skipWhitespace(json, pos + 1);
        }
        return "";
    }

    private static String readMatchedStringValue(String json, int pos) {
        if (pos >= json.length() || json.charAt(pos) != '"') {
            return "";
        }
        ParsedJsonString value = parseJsonStringToken(json, pos);
        return value == null ? "" : value.value();
    }

    private static int skipJsonValue(String json, int pos) {
        if (pos >= json.length()) {
            return -1;
        }
        char first = json.charAt(pos);
        if (first == '"') {
            ParsedJsonString ignored = parseJsonStringToken(json, pos);
            return ignored == null ? -1 : ignored.nextIndex();
        }
        if (first == '{' || first == '[') {
            return skipJsonContainer(json, pos);
        }
        int cursor = pos;
        while (cursor < json.length()) {
            char ch = json.charAt(cursor);
            if (ch == ',' || ch == '}' || ch == ']' || Character.isWhitespace(ch)) {
                return cursor;
            }
            cursor++;
        }
        return cursor;
    }

    private static int skipJsonContainer(String json, int startPos) {
        int depth = 0;
        int cursor = startPos;
        while (cursor < json.length()) {
            char ch = json.charAt(cursor);
            if (ch == '"') {
                ParsedJsonString ignored = parseJsonStringToken(json, cursor);
                if (ignored == null) {
                    return -1;
                }
                cursor = ignored.nextIndex();
                continue;
            }
            if (ch == '{' || ch == '[') {
                depth++;
            } else if (ch == '}' || ch == ']') {
                depth--;
                if (depth == 0) {
                    return cursor + 1;
                }
            }
            cursor++;
        }
        return -1;
    }

    private static int skipWhitespace(String text, int index) {
        int cursor = index;
        while (cursor < text.length() && Character.isWhitespace(text.charAt(cursor))) {
            cursor++;
        }
        return cursor;
    }

    private static ParsedJsonString parseJsonStringToken(String json, int quoteIndex) {
        if (quoteIndex >= json.length() || json.charAt(quoteIndex) != '"') {
            return null;
        }
        StringBuilder sb = new StringBuilder();
        int cursor = quoteIndex + 1;
        while (cursor < json.length()) {
            char ch = json.charAt(cursor);
            if (ch == '"') {
                return new ParsedJsonString(sb.toString(), cursor + 1);
            }
            if (ch == '\\' && cursor + 1 < json.length()) {
                cursor = appendEscapedChar(sb, json, cursor + 1);
            } else {
                sb.append(ch);
                cursor++;
            }
        }
        return null;
    }

    private static int appendEscapedChar(StringBuilder sb, String json, int escapedIndex) {
        char esc = json.charAt(escapedIndex);
        return switch (esc) {
            case '"', '\\', '/' -> {
                sb.append(esc);
                yield escapedIndex + 1;
            }
            case 'b' -> {
                sb.append('\b');
                yield escapedIndex + 1;
            }
            case 'f' -> {
                sb.append('\f');
                yield escapedIndex + 1;
            }
            case 'n' -> {
                sb.append('\n');
                yield escapedIndex + 1;
            }
            case 'r' -> {
                sb.append('\r');
                yield escapedIndex + 1;
            }
            case 't' -> {
                sb.append('\t');
                yield escapedIndex + 1;
            }
            case 'u' -> appendUnicodeEscape(sb, json, escapedIndex);
            default -> {
                sb.append(esc);
                yield escapedIndex + 1;
            }
        };
    }

    private static int appendUnicodeEscape(StringBuilder sb, String json, int uIndex) {
        if (uIndex + 4 >= json.length()) {
            return uIndex + 1;
        }
        String hex = json.substring(uIndex + 1, uIndex + 5);
        try {
            sb.append((char) Integer.parseInt(hex, 16));
            return uIndex + 5;
        } catch (NumberFormatException ignored) {
            return uIndex + 1;
        }
    }

    private static String resolveHostHeader(URI endpoint) {
        String scheme = endpoint.getScheme().toLowerCase(Locale.ROOT);
        int port = endpoint.getPort();
        boolean nonDefault = port > 0
                && !("http".equals(scheme) && port == 80)
                && !("https".equals(scheme) && port == 443);
        return nonDefault ? endpoint.getHost() + ":" + port : endpoint.getHost();
    }

    private static String resolveCanonicalPath(URI endpoint) {
        String rawPath = endpoint.getRawPath();
        if (rawPath == null || rawPath.isEmpty()) {
            return "/";
        }
        return rawPath.startsWith("/") ? rawPath : "/" + rawPath;
    }

    private static String generateNonce() {
        byte[] randomBytes = new byte[16];
        SECURE_RANDOM.nextBytes(randomBytes);
        char[] hex = new char[32];
        for (int i = 0; i < randomBytes.length; i++) {
            int b = randomBytes[i] & 0xFF;
            hex[i * 2] = HEX_LOWER[b >>> 4];
            hex[i * 2 + 1] = HEX_LOWER[b & 0x0F];
        }
        return new String(hex);
    }
}
