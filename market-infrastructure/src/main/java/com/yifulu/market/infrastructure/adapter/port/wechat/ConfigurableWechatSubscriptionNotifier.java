package com.yifulu.market.infrastructure.adapter.port.wechat;

import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.operations.model.valobj.WechatSubscriptionTemplate;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.gateway.GatewayHttpClients;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.types.Codec;
import java.io.IOException;
import java.net.URLEncoder;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentLinkedDeque;

/**
 * 可配置的微信订阅消息安全投递实现（支持离线契约测试 {@link Wire} 注入）。
 *
 * <ul>
 *   <li>默认未开启外部微信网关时（零外部网络依赖、零 {@code LIVE_MODE} 假成功），作为受控内存诊断投递器记录待发摘要，绝不抛出阻塞主业务事务；</li>
 *   <li>开启沙箱模拟投递（{@code WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED=true} 且 {@code LIVE_MODE=false}）后，
 *       当接收人已绑定有效微信 {@code openId} 时，输出状态 {@code SIMULATED_DELIVERED} 并保留可精确断言的结构化投递载荷；</li>
 *   <li>开启真实微信网关（{@code WECHAT_SUBSCRIBE_NOTIFY_ENABLED=true}）后，通过 {@code cgi-bin/stable_token} 获取带内存缓存的凭证并调用
 *       {@code cgi-bin/message/subscribe/send} 投递；遇 {@code 40001}/{@code 42001} 自动强制刷新重试一次，遇缺凭据、占位模板、用户拒收（{@code 43101}）
 *       或外部异常均受控降级，绝不泄露密钥/Token 且绝不回滚核心交易事务；</li>
 *   <li>严禁在 {@code LIVE_MODE=true} 下启动模拟器，启动即 fail-closed 拒绝。</li>
 * </ul>
 */
public final class ConfigurableWechatSubscriptionNotifier implements WechatSubscriptionNotifyPort {

    @FunctionalInterface
    public interface Wire {
        String post(String url, String body) throws IOException;
    }

    private static final int MAX_RECORDED_DELIVERIES = 500;
    private static final String SUMMARY_OPEN_ID_KEY = "openId";
    private static final String SUBSCRIBE_SEND_URL = "https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=";
    private static final String DEMO_TEMPLATE_PREFIX = "tpl_demo_";
    private static final int MAX_THING_CHARS = 20;
    private static final int MAX_CHARACTER_STRING_CHARS = 32;

    private final boolean simulatorEnabled;
    private final boolean gatewayEnabled;
    private final String appId;
    private final String appSecret;
    private final Map<WechatSubscriptionTemplate, String> templateIds;
    private final Codec codec;
    private final Clock clock;
    private final DiagnosticLogPort diagnosticLog;
    private final WechatAccessTokenManager tokenManager;
    private final Wire wire;
    private final Deque<DeliveryRecord> deliveries = new ConcurrentLinkedDeque<>();
    private final java.util.concurrent.atomic.AtomicInteger deliveryCount = new java.util.concurrent.atomic.AtomicInteger();

    public ConfigurableWechatSubscriptionNotifier(
            boolean simulatorEnabled,
            boolean gatewayEnabled,
            Map<WechatSubscriptionTemplate, String> templateIds,
            Clock clock,
            DiagnosticLogPort diagnosticLog) {
        this(simulatorEnabled, gatewayEnabled, "", "", templateIds, null, clock, diagnosticLog, null);
    }

    public ConfigurableWechatSubscriptionNotifier(
            boolean simulatorEnabled,
            boolean gatewayEnabled,
            String appId,
            String appSecret,
            Map<WechatSubscriptionTemplate, String> templateIds,
            Codec codec,
            Clock clock,
            DiagnosticLogPort diagnosticLog,
            Wire wire) {
        this(simulatorEnabled, gatewayEnabled, appId, appSecret, templateIds, codec, clock, diagnosticLog,
                new WechatAccessTokenManager(Objects.requireNonNull(clock, "clock")), wire);
    }

    public ConfigurableWechatSubscriptionNotifier(
            boolean simulatorEnabled,
            boolean gatewayEnabled,
            String appId,
            String appSecret,
            Map<WechatSubscriptionTemplate, String> templateIds,
            Codec codec,
            Clock clock,
            DiagnosticLogPort diagnosticLog,
            WechatAccessTokenManager tokenManager,
            Wire wire) {
        if (simulatorEnabled && gatewayEnabled) {
            throw new IllegalArgumentException(
                    "WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED cannot be combined with WECHAT_SUBSCRIBE_NOTIFY_ENABLED");
        }
        this.simulatorEnabled = simulatorEnabled;
        this.gatewayEnabled = gatewayEnabled;
        this.appId = safeText(appId);
        this.appSecret = safeText(appSecret);
        this.templateIds = normalizeTemplateIds(templateIds);
        this.codec = codec != null ? codec : new StrictJacksonJsonCodec();
        this.clock = Objects.requireNonNull(clock, "clock");
        this.diagnosticLog = diagnosticLog != null ? diagnosticLog : DiagnosticLogPort.NOOP;
        this.tokenManager = Objects.requireNonNull(tokenManager, "tokenManager");
        this.wire = wire != null ? wire : defaultWire();
    }

    public static ConfigurableWechatSubscriptionNotifier disabled(Clock clock) {
        return new ConfigurableWechatSubscriptionNotifier(false, false, Map.of(), clock, DiagnosticLogPort.NOOP);
    }

    public static ConfigurableWechatSubscriptionNotifier simulator(Clock clock) {
        return new ConfigurableWechatSubscriptionNotifier(true, false, Map.of(), clock, DiagnosticLogPort.NOOP);
    }

    public static ConfigurableWechatSubscriptionNotifier fromEnvironment(
            Map<String, String> env,
            boolean liveMode,
            Clock clock) {
        return fromEnvironment(env, liveMode, null, clock, DiagnosticLogPort.NOOP, null);
    }

    public static ConfigurableWechatSubscriptionNotifier fromEnvironment(
            Map<String, String> env,
            boolean liveMode,
            Clock clock,
            DiagnosticLogPort diagnosticLog) {
        return fromEnvironment(env, liveMode, null, clock, diagnosticLog, null);
    }

    public static ConfigurableWechatSubscriptionNotifier fromEnvironment(
            Map<String, String> env,
            boolean liveMode,
            Codec codec,
            Clock clock,
            DiagnosticLogPort diagnosticLog) {
        return fromEnvironment(env, liveMode, codec, clock, diagnosticLog, null);
    }

    public static ConfigurableWechatSubscriptionNotifier fromEnvironment(
            Map<String, String> env,
            boolean liveMode,
            Codec codec,
            Clock clock,
            DiagnosticLogPort diagnosticLog,
            Wire wire) {
        return fromEnvironment(
                env,
                liveMode,
                codec,
                clock,
                diagnosticLog,
                new WechatAccessTokenManager(Objects.requireNonNull(clock, "clock")),
                wire);
    }

    public static ConfigurableWechatSubscriptionNotifier fromEnvironment(
            Map<String, String> env,
            boolean liveMode,
            Codec codec,
            Clock clock,
            DiagnosticLogPort diagnosticLog,
            WechatAccessTokenManager tokenManager,
            Wire wire) {
        Map<String, String> safeEnv = env == null ? Map.of() : env;
        boolean simEnabled = Boolean.parseBoolean(
                safeEnv.getOrDefault("WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED", "false"));
        boolean realEnabled = Boolean.parseBoolean(
                safeEnv.getOrDefault("WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "false"));
        if (simEnabled && liveMode) {
            throw new IllegalArgumentException(
                    "WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED is a sandbox-only tool and cannot start with LIVE_MODE=true");
        }
        if (simEnabled && realEnabled) {
            throw new IllegalArgumentException(
                    "WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED cannot be combined with WECHAT_SUBSCRIBE_NOTIFY_ENABLED");
        }
        var customTemplates = new LinkedHashMap<WechatSubscriptionTemplate, String>();
        for (WechatSubscriptionTemplate template : WechatSubscriptionTemplate.values()) {
            String configured = safeText(safeEnv.get(template.envTemplateIdKey()));
            if (!configured.isEmpty()) {
                customTemplates.put(template, configured);
            }
        }
        return new ConfigurableWechatSubscriptionNotifier(
                simEnabled,
                realEnabled,
                safeEnv.get("WECHAT_APP_ID"),
                safeEnv.get("WECHAT_APP_SECRET"),
                customTemplates,
                codec,
                clock,
                diagnosticLog,
                tokenManager,
                wire);
    }

    public boolean simulatorEnabled() {
        return simulatorEnabled;
    }

    public boolean gatewayEnabled() {
        return gatewayEnabled;
    }

    public List<DeliveryRecord> recordedDeliveries() {
        return List.copyOf(new ArrayList<>(deliveries));
    }

    public void clearRecordedDeliveries() {
        while (deliveries.pollFirst() != null) {
            deliveryCount.decrementAndGet();
        }
        deliveryCount.set(0);
    }

    @Override
    public Map<String, String> activeTemplateIds() {
        if (simulatorEnabled) {
            var out = new LinkedHashMap<String, String>();
            for (WechatSubscriptionTemplate template : WechatSubscriptionTemplate.values()) {
                out.put(template.templateKey(), templateIds.getOrDefault(template, template.defaultTemplateId()));
            }
            return Collections.unmodifiableMap(out);
        }
        if (gatewayEnabled) {
            var out = new LinkedHashMap<String, String>();
            for (WechatSubscriptionTemplate template : WechatSubscriptionTemplate.values()) {
                String configured = safeText(templateIds.get(template));
                if (!isUnconfiguredOrPlaceholderTemplate(template, configured)) {
                    out.put(template.templateKey(), configured);
                }
            }
            return Collections.unmodifiableMap(out);
        }
        return Map.of();
    }

    @Override
    public DeliveryResult notifyEvent(
            String recipientUserId,
            String eventCode,
            String targetType,
            String targetId,
            Map<String, String> summaryFields) {
        String openId = summaryFields == null ? "" : safeText(summaryFields.get(SUMMARY_OPEN_ID_KEY));
        return notifyEvent(recipientUserId, openId, eventCode, targetType, targetId, summaryFields);
    }

    @Override
    public DeliveryResult notifyEvent(
            String recipientUserId,
            String openId,
            String eventCode,
            String targetType,
            String targetId,
            Map<String, String> summaryFields) {
        var templateOpt = WechatSubscriptionTemplate.resolve(eventCode);
        if (templateOpt.isEmpty()) {
            return new DeliveryResult(false, "IGNORED_UNMAPPED_EVENT", "", "");
        }
        WechatSubscriptionTemplate template = templateOpt.get();
        String effectiveTemplateId = gatewayEnabled
                ? safeText(templateIds.get(template))
                : templateIds.getOrDefault(template, template.defaultTemplateId());
        String safeUserId = safeText(recipientUserId);
        if (safeUserId.isEmpty()) {
            return new DeliveryResult(false, "SKIPPED_NO_RECIPIENT", template.templateKey(), effectiveTemplateId);
        }
        String safeOpenId = safeText(openId);
        String safeTargetType = safeText(targetType);
        String safeTargetId = safeText(targetId);
        Map<String, String> sanitizedSummary = sanitizeSummary(summaryFields);
        Instant now = clock.instant();

        String status;
        boolean dispatched;
        if (simulatorEnabled) {
            if (safeOpenId.isEmpty()) {
                status = "SKIPPED_NO_OPENID";
                dispatched = false;
            } else {
                status = "SIMULATED_DELIVERED";
                dispatched = true;
            }
        } else if (gatewayEnabled) {
            if (safeOpenId.isEmpty()) {
                status = "SKIPPED_NO_OPENID";
                dispatched = false;
            } else if (appId.isEmpty() || appSecret.isEmpty()) {
                status = "SKIPPED_WECHAT_CREDENTIALS_MISSING";
                dispatched = false;
            } else if (isUnconfiguredOrPlaceholderTemplate(template, effectiveTemplateId)) {
                status = "SKIPPED_TEMPLATE_NOT_CONFIGURED";
                dispatched = false;
            } else {
                GatewayOutcome outcome = dispatchToWechatGateway(
                        template,
                        effectiveTemplateId,
                        safeUserId,
                        safeOpenId,
                        safeTargetType,
                        safeTargetId,
                        sanitizedSummary);
                status = outcome.status();
                dispatched = outcome.dispatched();
            }
        } else {
            status = "LOGGED_DISABLED";
            dispatched = false;
        }

        var record = new DeliveryRecord(
                safeUserId,
                safeOpenId,
                template.templateKey(),
                effectiveTemplateId,
                safeText(eventCode),
                safeTargetType,
                safeTargetId,
                sanitizedSummary,
                status,
                now);
        appendBounded(record);
        diagnosticLog.info("wechat.subscribe.notify", Map.of(
                "status", status,
                "templateKey", template.templateKey(),
                "templateId", effectiveTemplateId,
                "eventCode", record.eventCode(),
                "recipientUserId", safeUserId,
                "openIdBound", !safeOpenId.isEmpty(),
                "targetType", safeTargetType,
                "targetId", safeTargetId));
        return new DeliveryResult(dispatched, status, template.templateKey(), effectiveTemplateId);
    }

    private GatewayOutcome dispatchToWechatGateway(
            WechatSubscriptionTemplate template,
            String templateId,
            String recipientUserId,
            String openId,
            String targetType,
            String targetId,
            Map<String, String> sanitizedSummary) {
        try {
            var payload = new LinkedHashMap<String, Object>();
            payload.put("touser", openId);
            payload.put("template_id", templateId);
            payload.put("page", resolveTargetPage(targetType, targetId, sanitizedSummary));
            payload.put("data", buildTemplateData(template, targetType, targetId, sanitizedSummary));
            String encodedPayload = codec.encode(payload);

            String token = accessToken();
            int errCode = sendSubscribeMessage(token, encodedPayload);
            if (errCode == 40001 || errCode == 42001) {
                String refreshed = forceRefreshAccessToken(token);
                errCode = sendSubscribeMessage(refreshed, encodedPayload);
            }
            if (errCode == 0) {
                return new GatewayOutcome(true, "GATEWAY_DELIVERED");
            }
            if (errCode == 43101) {
                return new GatewayOutcome(false, "REJECTED_USER_DECLINED");
            }
            diagnosticLog.warn("wechat.subscribe.gateway_rejected", Map.of(
                    "errcode", errCode,
                    "templateKey", template.templateKey(),
                    "templateId", templateId,
                    "recipientUserId", recipientUserId,
                    "targetType", targetType,
                    "targetId", targetId));
            return new GatewayOutcome(false, "GATEWAY_ERROR_" + errCode);
        } catch (GatewayCallException ex) {
            diagnosticLog.warn("wechat.subscribe.gateway_error", Map.of(
                    "code", ex.code(),
                    "templateKey", template.templateKey(),
                    "templateId", templateId,
                    "recipientUserId", recipientUserId,
                    "targetType", targetType,
                    "targetId", targetId));
            return new GatewayOutcome(false, "GATEWAY_ERROR_" + ex.code());
        } catch (Exception ex) {
            String code = sanitizeExceptionCode(ex);
            diagnosticLog.warn("wechat.subscribe.gateway_exception", Map.of(
                    "code", code,
                    "exceptionClass", ex.getClass().getSimpleName(),
                    "templateKey", template.templateKey(),
                    "templateId", templateId,
                    "recipientUserId", recipientUserId,
                    "targetType", targetType,
                    "targetId", targetId));
            return new GatewayOutcome(false, "GATEWAY_ERROR_" + code);
        }
    }

    private int sendSubscribeMessage(String accessToken, String encodedPayload) throws IOException {
        String encodedToken = URLEncoder.encode(accessToken, StandardCharsets.UTF_8);
        String rawResp = wire.post(SUBSCRIBE_SEND_URL + encodedToken, encodedPayload);
        Map<String, Object> parsed = parseJsonObject(rawResp, "MALFORMED_SEND_RESPONSE");
        Object rawErrCode = parsed.get("errcode");
        if (rawErrCode == null) {
            return 0;
        }
        if (!(rawErrCode instanceof Number codeNum)) {
            throw new GatewayCallException("MALFORMED_ERRCODE");
        }
        return codeNum.intValue();
    }

    private String forceRefreshAccessToken(String failedToken) throws IOException {
        try {
            return tokenManager.forceRefreshAccessToken(
                    appId,
                    appSecret,
                    failedToken,
                    codec,
                    (url, body) -> new GatewayHttpResponse(200, wire.post(url, body)));
        } catch (WechatAccessTokenManager.TokenFetchException ex) {
            throw mapTokenException(ex);
        }
    }

    private String accessToken() throws IOException {
        try {
            return tokenManager.getAccessToken(
                    appId,
                    appSecret,
                    codec,
                    (url, body) -> new GatewayHttpResponse(200, wire.post(url, body)));
        } catch (WechatAccessTokenManager.TokenFetchException ex) {
            throw mapTokenException(ex);
        }
    }

    private static RuntimeException mapTokenException(WechatAccessTokenManager.TokenFetchException ex)
            throws IOException {
        return switch (ex.reason()) {
            case MALFORMED_JSON -> new GatewayCallException("TOKEN_MALFORMED");
            case TOKEN_ERROR_CODE -> new GatewayCallException("TOKEN_" + ex.errCode());
            case EXPIRES_INVALID -> new GatewayCallException("TOKEN_EXPIRES_INVALID");
            case TOKEN_UNAVAILABLE -> new GatewayCallException("TOKEN_UNAVAILABLE");
            case HTTP_ERROR -> throw new IOException("HTTP_" + ex.httpStatus(), ex);
            case INTERRUPTED -> throw new IOException("HTTP_INTERRUPTED", ex);
            case IO_ERROR -> throw new IOException("IO", ex);
        };
    }

    private Map<String, Object> parseJsonObject(String rawBody, String errorCode) {
        if (rawBody == null || rawBody.isBlank()) {
            throw new GatewayCallException(errorCode);
        }
        final Object decoded;
        try {
            decoded = codec.parse(rawBody);
        } catch (RuntimeException ex) {
            throw new GatewayCallException(errorCode);
        }
        if (!(decoded instanceof Map<?, ?> rawMap)) {
            throw new GatewayCallException(errorCode);
        }
        var out = new LinkedHashMap<String, Object>(rawMap.size());
        for (var entry : rawMap.entrySet()) {
            if (!(entry.getKey() instanceof String key)) {
                throw new GatewayCallException(errorCode);
            }
            out.put(key, entry.getValue());
        }
        return out;
    }

    static String resolveTargetPage(String targetType, String targetId) {
        return resolveTargetPage(targetType, targetId, Map.of());
    }

    static String resolveTargetPage(String targetType, String targetId, Map<String, String> summary) {
        String normalizedType = safeText(targetType).toLowerCase(Locale.ROOT);
        String safeId = safeText(targetId);
        Map<String, String> safeSummary = summary == null ? Map.of() : summary;
        String orderId = safeText(safeSummary.get("orderId"));
        return switch (normalizedType) {
            case "quotation" -> "pages/quotes/index";
            case "shipment" -> !orderId.isEmpty()
                    ? "pages/order/index?id=" + urlEncode(orderId)
                    : "pages/orders/index";
            case "tradeorder", "order" -> !safeId.isEmpty()
                    ? "pages/order/index?id=" + urlEncode(safeId)
                    : "pages/orders/index";
            case "aftersalescase", "aftersales" -> !safeId.isEmpty()
                    ? "pages/aftersales/index?id=" + urlEncode(safeId)
                    : (!orderId.isEmpty()
                            ? "pages/aftersales/index?orderId=" + urlEncode(orderId)
                            : "pages/orders/index");
            default -> "pages/home/index";
        };
    }

    static Map<String, Map<String, String>> buildTemplateData(
            WechatSubscriptionTemplate template,
            String targetType,
            String targetId,
            Map<String, String> sanitizedSummary) {
        Map<String, String> summary = sanitizedSummary == null ? Map.of() : sanitizedSummary;
        var data = new LinkedHashMap<String, Map<String, String>>();
        switch (template) {
            case QUOTATION_ISSUED -> {
                putCharacterString(data, "character_string1",
                        firstNonBlank(targetId, summary.get("lotId"), "N/A"));
                putThing(data, "thing1",
                        firstNonBlank(summary.get("title"), template.displayTitle()));
                putThing(data, "thing2", formatQuotationSummary(summary));
            }
            case SHIPMENT_CREATED -> {
                putCharacterString(data, "character_string1",
                        firstNonBlank(summary.get("orderId"), targetId, "N/A"));
                putThing(data, "thing1",
                        firstNonBlank(summary.get("carrier"), "商家已发货"));
                putCharacterString(data, "character_string2",
                        firstNonBlank(summary.get("trackingNo"), targetId, "N/A"));
                putThing(data, "thing2",
                        firstNonBlank(summary.get("note"), "订单已发出，请注意查收"));
            }
            case PICKUP_PREPARED -> {
                putCharacterString(data, "character_string1",
                        firstNonBlank(summary.get("orderId"), targetId, "N/A"));
                putThing(data, "thing1",
                        firstNonBlank(summary.get("pickupLocation"), "自提仓库已备货就绪"));
                putThing(data, "thing2",
                        firstNonBlank(summary.get("note"), "请前往订单详情查看自提码"));
            }
            case AFTERSALES_RESULT -> {
                putCharacterString(data, "character_string1",
                        firstNonBlank(summary.get("orderId"), targetId, "N/A"));
                putThing(data, "thing1", template.displayTitle());
                putThing(data, "thing2",
                        firstNonBlank(summary.get("note"), summary.get("state"), "售后状态已更新，请查看"));
            }
        }
        summary.forEach((key, val) -> {
            if (isWechatThingField(key)) {
                putThing(data, key, val);
            } else if (isWechatCharacterStringField(key)) {
                putCharacterString(data, key, val);
            }
        });
        return Collections.unmodifiableMap(data);
    }

    private static void putThing(Map<String, Map<String, String>> data, String key, String raw) {
        data.put(key, Map.of("value", sanitizeThingValue(raw, "详见小程序")));
    }

    private static void putCharacterString(Map<String, Map<String, String>> data, String key, String raw) {
        data.put(key, Map.of("value", sanitizeCharacterStringValue(raw, "N/A")));
    }

    static String sanitizeThingValue(String raw, String fallback) {
        String cleaned = stripControlChars(raw);
        if (cleaned.isEmpty()) {
            cleaned = stripControlChars(fallback);
        }
        if (cleaned.isEmpty()) {
            cleaned = "-";
        }
        return truncateCodePointsAndChars(cleaned, MAX_THING_CHARS);
    }

    static String sanitizeCharacterStringValue(String raw, String fallback) {
        String cleaned = keepAllowedCharacterStringChars(raw);
        if (cleaned.isEmpty()) {
            cleaned = keepAllowedCharacterStringChars(fallback);
        }
        if (cleaned.isEmpty()) {
            cleaned = "NA";
        }
        return cleaned.length() <= MAX_CHARACTER_STRING_CHARS
                ? cleaned
                : cleaned.substring(0, MAX_CHARACTER_STRING_CHARS);
    }

    private static String stripControlChars(String raw) {
        if (raw == null) {
            return "";
        }
        var sb = new StringBuilder(raw.length());
        boolean prevSpace = false;
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (Character.isISOControl(ch) || Character.isWhitespace(ch)) {
                if (!prevSpace && !sb.isEmpty()) {
                    sb.append(' ');
                    prevSpace = true;
                }
            } else {
                sb.append(ch);
                prevSpace = false;
            }
        }
        return sb.toString().strip();
    }

    private static String keepAllowedCharacterStringChars(String raw) {
        if (raw == null) {
            return "";
        }
        var sb = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if ((ch >= 'A' && ch <= 'Z')
                    || (ch >= 'a' && ch <= 'z')
                    || (ch >= '0' && ch <= '9')
                    || ch == '_'
                    || ch == '-'
                    || ch == '.'
                    || ch == ':'
                    || ch == '/') {
                sb.append(ch);
            }
        }
        return sb.toString();
    }

    private static String truncateCodePointsAndChars(String text, int maxLimit) {
        if (text.length() <= maxLimit && text.codePointCount(0, text.length()) <= maxLimit) {
            return text;
        }
        int index = 0;
        int codePoints = 0;
        while (index < text.length() && codePoints < maxLimit) {
            int cp = text.codePointAt(index);
            int nextIndex = index + Character.charCount(cp);
            if (nextIndex > maxLimit) {
                break;
            }
            index = nextIndex;
            codePoints++;
        }
        return text.substring(0, index);
    }

    private static String formatQuotationSummary(Map<String, String> summary) {
        String centsText = safeText(summary.get("goodsTotalCents"));
        if (!centsText.isEmpty()) {
            try {
                long cents = Long.parseLong(centsText);
                if (cents >= 0) {
                    long yuan = cents / 100;
                    long fen = Math.abs(cents % 100);
                    String formatted = fen == 0
                            ? "报价¥" + yuan + "，请前往查看"
                            : String.format(Locale.ROOT, "报价¥%d.%02d，请查看", yuan, fen);
                    return sanitizeThingValue(formatted, "报价已回复，请前往查看");
                }
            } catch (NumberFormatException ignored) {
                // ignore non-numeric summary value
            }
        }
        return firstNonBlank(summary.get("note"), summary.get("state"), "报价已回复，请前往查看");
    }

    private static boolean isWechatThingField(String key) {
        return isNumberedPrefix(key, "thing");
    }

    private static boolean isWechatCharacterStringField(String key) {
        return isNumberedPrefix(key, "character_string");
    }

    private static boolean isNumberedPrefix(String key, String prefix) {
        if (key == null || key.length() <= prefix.length() || !key.startsWith(prefix)) {
            return false;
        }
        for (int i = prefix.length(); i < key.length(); i++) {
            char ch = key.charAt(i);
            if (ch < '0' || ch > '9') {
                return false;
            }
        }
        return true;
    }

    private static boolean isUnconfiguredOrPlaceholderTemplate(
            WechatSubscriptionTemplate template, String candidate) {
        String trimmed = safeText(candidate);
        return trimmed.isEmpty()
                || trimmed.startsWith(DEMO_TEMPLATE_PREFIX)
                || trimmed.equals(template.defaultTemplateId());
    }

    private static Map<WechatSubscriptionTemplate, String> normalizeTemplateIds(
            Map<WechatSubscriptionTemplate, String> raw) {
        if (raw == null || raw.isEmpty()) {
            return Map.of();
        }
        var clean = new LinkedHashMap<WechatSubscriptionTemplate, String>();
        raw.forEach((template, id) -> {
            if (template != null) {
                String trimmed = safeText(id);
                if (!trimmed.isEmpty()) {
                    clean.put(template, trimmed);
                }
            }
        });
        return Collections.unmodifiableMap(clean);
    }

    private static String sanitizeExceptionCode(Exception ex) {
        if (ex instanceof IOException) {
            String msg = ex.getMessage();
            if (msg != null && msg.matches("HTTP_\\d{3}")) {
                return msg;
            }
            if ("HTTP_INTERRUPTED".equals(msg)) {
                return "HTTP_INTERRUPTED";
            }
            return "IO";
        }
        return "UNEXPECTED";
    }

    private static Wire defaultWire() {
        return (url, body) -> {
            try {
                var request = GatewayHttpClients
                        .requestBuilder(url, GatewayHttpClients.DEFAULT_REQUEST_TIMEOUT)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(body == null ? "" : body, StandardCharsets.UTF_8))
                        .build();
                var response = GatewayHttpClients.sendUtf8(GatewayHttpClients.DEFAULT_CONNECT_TIMEOUT, request);
                if (response.statusCode() != 200) {
                    throw new IOException("HTTP_" + response.statusCode());
                }
                return response.body();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("HTTP_INTERRUPTED", e);
            }
        };
    }

    private void appendBounded(DeliveryRecord record) {
        deliveries.addLast(record);
        if (deliveryCount.incrementAndGet() > MAX_RECORDED_DELIVERIES) {
            while (deliveryCount.get() > MAX_RECORDED_DELIVERIES) {
                if (deliveries.pollFirst() != null) {
                    deliveryCount.decrementAndGet();
                } else {
                    deliveryCount.set(0);
                    break;
                }
            }
        }
    }

    private static Map<String, String> sanitizeSummary(Map<String, String> summaryFields) {
        if (summaryFields == null || summaryFields.isEmpty()) {
            return Map.of();
        }
        var clean = new LinkedHashMap<String, String>();
        summaryFields.forEach((k, v) -> {
            if (k == null || k.isBlank() || SUMMARY_OPEN_ID_KEY.equals(k)) {
                return;
            }
            clean.put(k.strip(), v == null ? "" : v.strip());
        });
        return Collections.unmodifiableMap(clean);
    }

    private static String firstNonBlank(String... candidates) {
        if (candidates == null) {
            return "";
        }
        for (String candidate : candidates) {
            String trimmed = safeText(candidate);
            if (!trimmed.isEmpty()) {
                return trimmed;
            }
        }
        return "";
    }

    private static String urlEncode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private static String safeText(String raw) {
        return raw == null ? "" : raw.strip();
    }

    private record GatewayOutcome(boolean dispatched, String status) {}

    private static final class GatewayCallException extends RuntimeException {
        private final String code;

        GatewayCallException(String code) {
            super(code);
            this.code = code;
        }

        String code() {
            return code;
        }
    }
}
