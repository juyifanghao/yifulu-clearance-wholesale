package com.yifulu.market.infrastructure.cloud;

import java.net.URI;
import java.time.Duration;
import java.util.Locale;
import java.util.Objects;

/**
 * 阿里云短信服务（Dysmsapi OpenAPI V3）强校验不可变配置。
 *
 * <p>安全边界：
 * <ul>
 *   <li>默认仅允许 {@code https://} 协议端点；仅当显式开启 {@code allowInsecureLocalHttp=true}
 *       且主机为本机回环（{@code 127.0.0.1} / {@code localhost} / {@code ::1}）时才允许 {@code http://} 供测试仿真；</li>
 *   <li>对连接超时和请求超时施加硬上限，防止外部慢响应拖垮业务线程；</li>
 *   <li>{@link #toString()} 彻底脱敏，绝不输出 {@code accessKeyId} 或 {@code accessKeySecret}。</li>
 * </ul>
 */
public record AliyunSmsConfig(
        URI endpoint,
        String accessKeyId,
        String accessKeySecret,
        String signName,
        boolean allowInsecureLocalHttp,
        Duration connectTimeout,
        Duration requestTimeout) {

    /** 阿里云短信服务正式生产默认端点。 */
    public static final URI DEFAULT_ENDPOINT = URI.create("https://dysmsapi.aliyuncs.com");

    /** 默认连接超时（3 秒）。 */
    public static final Duration DEFAULT_CONNECT_TIMEOUT = Duration.ofSeconds(3);

    /** 默认请求超时（10 秒）。 */
    public static final Duration DEFAULT_REQUEST_TIMEOUT = Duration.ofSeconds(10);

    /** 连接超时允许上限（10 秒）。 */
    public static final Duration MAX_CONNECT_TIMEOUT = Duration.ofSeconds(10);

    /** 单次请求超时允许上限（30 秒）。 */
    public static final Duration MAX_REQUEST_TIMEOUT = Duration.ofSeconds(30);

    public AliyunSmsConfig {
        endpoint = validateEndpoint(endpoint, allowInsecureLocalHttp);
        accessKeyId = validateCredential(accessKeyId, "accessKeyId");
        accessKeySecret = validateCredential(accessKeySecret, "accessKeySecret");
        signName = validateSignName(signName);
        validateTimeout(connectTimeout, MAX_CONNECT_TIMEOUT, "connectTimeout");
        validateTimeout(requestTimeout, MAX_REQUEST_TIMEOUT, "requestTimeout");
    }

    /** 创建配置构建器（默认禁用明文 HTTP 并使用阿里云正式 HTTPS 端点）。 */
    public static Builder builder() {
        return new Builder();
    }

    /** 脱敏摘要输出：严禁暴露任何访问密钥明文。 */
    @Override
    public String toString() {
        return "AliyunSmsConfig{"
                + "endpoint=" + endpoint
                + ", accessKeyId='***'"
                + ", accessKeySecret='***'"
                + ", signName='" + signName + '\''
                + ", allowInsecureLocalHttp=" + allowInsecureLocalHttp
                + ", connectTimeout=" + connectTimeout
                + ", requestTimeout=" + requestTimeout
                + '}';
    }

    private static URI validateEndpoint(URI uri, boolean allowInsecureLocalHttp) {
        Objects.requireNonNull(uri, "endpoint");
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalArgumentException("endpoint 缺少合法主机名");
        }
        if (uri.getRawQuery() != null || uri.getRawFragment() != null || uri.getRawUserInfo() != null) {
            throw new IllegalArgumentException("endpoint 不允许携带查询参数、片段或内嵌凭据");
        }
        String rawPath = uri.getRawPath();
        if (rawPath != null && !rawPath.isEmpty() && !"/".equals(rawPath)) {
            throw new IllegalArgumentException("endpoint 不允许携带非根路径前缀，请仅配置协议与主机端口");
        }
        if ("https".equals(scheme)) {
            return uri;
        }
        if ("http".equals(scheme) && allowInsecureLocalHttp && isLoopbackHost(host)) {
            return uri;
        }
        throw new IllegalArgumentException(
                "短信端点仅允许 https 协议，或在显式开启 allowInsecureLocalHttp 时指向 127.0.0.1/localhost");
    }

    private static boolean isLoopbackHost(String host) {
        String lower = host.toLowerCase(Locale.ROOT);
        return "127.0.0.1".equals(lower)
                || "localhost".equals(lower)
                || "::1".equals(lower)
                || "[::1]".equals(lower);
    }

    private static String validateCredential(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " 不能为空");
        }
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (Character.isISOControl(ch) || Character.isWhitespace(ch)) {
                throw new IllegalArgumentException(fieldName + " 包含非法空白或控制字符");
            }
        }
        return value;
    }

    private static String validateSignName(String value) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("signName 不能为空");
        }
        String trimmed = value.strip();
        if (trimmed.length() > 64) {
            throw new IllegalArgumentException("signName 长度不能超过 64 个字符");
        }
        for (int i = 0; i < trimmed.length(); i++) {
            if (Character.isISOControl(trimmed.charAt(i))) {
                throw new IllegalArgumentException("signName 包含非法控制字符");
            }
        }
        return trimmed;
    }

    private static void validateTimeout(Duration value, Duration maxAllowed, String fieldName) {
        Objects.requireNonNull(value, fieldName);
        if (value.isZero() || value.isNegative() || value.compareTo(maxAllowed) > 0) {
            throw new IllegalArgumentException(
                    fieldName + " 必须在 (0, " + maxAllowed.toSeconds() + "s] 范围内");
        }
    }

    /** {@link AliyunSmsConfig} 流式构建器。 */
    public static final class Builder {
        private URI endpoint = DEFAULT_ENDPOINT;
        private String accessKeyId;
        private String accessKeySecret;
        private String signName;
        private boolean allowInsecureLocalHttp;
        private Duration connectTimeout = DEFAULT_CONNECT_TIMEOUT;
        private Duration requestTimeout = DEFAULT_REQUEST_TIMEOUT;

        private Builder() {
        }

        public Builder endpoint(URI endpoint) {
            this.endpoint = endpoint;
            return this;
        }

        public Builder endpoint(String endpoint) {
            this.endpoint = URI.create(Objects.requireNonNull(endpoint, "endpoint"));
            return this;
        }

        public Builder accessKeyId(String accessKeyId) {
            this.accessKeyId = accessKeyId;
            return this;
        }

        public Builder accessKeySecret(String accessKeySecret) {
            this.accessKeySecret = accessKeySecret;
            return this;
        }

        public Builder signName(String signName) {
            this.signName = signName;
            return this;
        }

        public Builder allowInsecureLocalHttp(boolean allowInsecureLocalHttp) {
            this.allowInsecureLocalHttp = allowInsecureLocalHttp;
            return this;
        }

        public Builder connectTimeout(Duration connectTimeout) {
            this.connectTimeout = connectTimeout;
            return this;
        }

        public Builder requestTimeout(Duration requestTimeout) {
            this.requestTimeout = requestTimeout;
            return this;
        }

        public AliyunSmsConfig build() {
            return new AliyunSmsConfig(
                    endpoint,
                    accessKeyId,
                    accessKeySecret,
                    signName,
                    allowInsecureLocalHttp,
                    connectTimeout,
                    requestTimeout);
        }
    }
}
