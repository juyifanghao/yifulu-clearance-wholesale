package com.yifulu.market.infrastructure.adapter.port.wechat;

import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.infrastructure.security.Crypto;
import com.yifulu.market.types.Codec;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 统一的微信小程序 {@code cgi-bin/stable_token} 凭证管理器。
 *
 * <ul>
 *   <li>集中负责 {@code stable_token} 请求组装、提前 {@value #REFRESH_SKEW_SECONDS}s 过期刷新与响应校验；</li>
 *   <li>按 {@code appId + secret} SHA-256 摘要做键，内置进程内 Singleflight：
 *       高并发冷启动或同时触发 {@code 40001}/{@code 42001} 强刷时，仅发起 1 次微信凭证请求，防止并发互相挤掉旧 token；</li>
 *   <li>提供 {@link TokenStore} 扩展点（默认进程内 {@link ConcurrentHashMap}），后续如需对接 Redis/Spring Cache
 *       可从外层注入，不引入重型分布式锁或必填新环境变量；</li>
 *   <li>任何缓存键与异常信息均不携带明文 {@code appSecret} 或 {@code access_token}。</li>
 * </ul>
 */
public final class WechatAccessTokenManager {
    public static final String TOKEN_URL = "https://api.weixin.qq.com/cgi-bin/stable_token";
    public static final long REFRESH_SKEW_SECONDS = 120L;
    public static final Duration REFRESH_SKEW = Duration.ofSeconds(REFRESH_SKEW_SECONDS);
    public static final long MIN_TTL_SECONDS = 300L;
    public static final long DEFAULT_TTL_SECONDS = 7200L;

    private static final int MAX_CACHED_KEYS = 256;

    private record CredentialPair(String appId, String appSecret) {}

    private final Clock clock;
    private final TokenStore tokenStore;
    private final ConcurrentHashMap<String, InFlightCall> inFlight = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<CredentialPair, String> cacheKeyByCredential = new ConcurrentHashMap<>();

    public WechatAccessTokenManager(Clock clock) {
        this(clock, new InMemoryTokenStore());
    }

    public WechatAccessTokenManager(Clock clock, TokenStore tokenStore) {
        this.clock = Objects.requireNonNull(clock, "clock");
        this.tokenStore = Objects.requireNonNull(tokenStore, "tokenStore");
    }

    /** 凭证缓存存储扩展点（默认进程内内存实现，可按需接入 Redis/Spring Cache）。 */
    public interface TokenStore {
        Optional<CachedToken> get(String cacheKey);

        /** 绕过本地短读缓存直接回源存储读取最新凭证，用于 40001/42001 强刷路径的多实例协同。 */
        default Optional<CachedToken> getFresh(String cacheKey) {
            return get(cacheKey);
        }

        void put(String cacheKey, CachedToken token);

        void evict(String cacheKey);
    }

    /** 凭证 HTTP 调用抽象，保留各适配器注入自定义 {@code Wire} 替身的能力。 */
    @FunctionalInterface
    public interface TokenTransport {
        GatewayHttpResponse postJson(String url, String body) throws IOException;
    }

    public record CachedToken(String accessToken, Instant expiresAt) {
        public CachedToken {
            Objects.requireNonNull(accessToken, "accessToken");
            Objects.requireNonNull(expiresAt, "expiresAt");
        }

        public boolean isUsableAt(Instant now) {
            return !accessToken.isBlank() && now.isBefore(expiresAt.minus(REFRESH_SKEW));
        }
    }

    public enum FailureReason {
        HTTP_ERROR, IO_ERROR, INTERRUPTED, MALFORMED_JSON, TOKEN_ERROR_CODE, TOKEN_UNAVAILABLE, EXPIRES_INVALID
    }

    public static final class TokenFetchException extends RuntimeException {
        private final FailureReason reason;
        private final int httpStatus;
        private final int errCode;

        public TokenFetchException(FailureReason reason, int httpStatus, int errCode, Throwable cause) {
            super(reason.name(), cause);
            this.reason = Objects.requireNonNull(reason, "reason");
            this.httpStatus = httpStatus;
            this.errCode = errCode;
        }

        public FailureReason reason() {
            return reason;
        }

        public int httpStatus() {
            return httpStatus;
        }

        public int errCode() {
            return errCode;
        }
    }

    private record InFlightCall(boolean forceRefresh, CompletableFuture<CachedToken> future) {}

    /** 获取可用凭证（命中未临期缓存直接返回；未命中时走 Singleflight 合并并发请求）。 */
    public String getAccessToken(String appId, String appSecret, Codec codec, TokenTransport transport) {
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(transport, "transport");
        String cacheKey = resolveCacheKey(appId, appSecret);
        CachedToken cached = usableCached(cacheKey, clock.instant(), false);
        if (cached != null) {
            return cached.accessToken();
        }
        return acquire(cacheKey, appId, appSecret, false, null, codec, transport).accessToken();
    }

    /**
     * 在上游业务返回 {@code 40001}/{@code 42001} 后强制刷新凭证。
     * 若其他线程或其他实例已经把凭证更新为与 {@code failedToken} 不同的有效值，直接复用新凭证而不重复打微信接口。
     */
    public String forceRefreshAccessToken(
            String appId,
            String appSecret,
            String failedToken,
            Codec codec,
            TokenTransport transport) {
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(transport, "transport");
        String cacheKey = resolveCacheKey(appId, appSecret);
        CachedToken cached = usableCached(cacheKey, clock.instant(), true);
        if (cached != null && !cached.accessToken().equals(failedToken)) {
            return cached.accessToken();
        }
        return acquire(cacheKey, appId, appSecret, true, failedToken, codec, transport).accessToken();
    }

    private CachedToken acquire(
            String cacheKey,
            String appId,
            String appSecret,
            boolean forceRefresh,
            String failedToken,
            Codec codec,
            TokenTransport transport) {
        // 最多循环两轮：若强刷跟随者恰好等待了一个旧的“非强刷”请求并拿回相同的过期 token，再升级为一次强刷领导者。
        for (int attempt = 0; attempt < 2; attempt++) {
            var mine = new InFlightCall(forceRefresh, new CompletableFuture<>());
            var existing = inFlight.putIfAbsent(cacheKey, mine);
            if (existing != null) {
                CachedToken result = awaitLeader(existing.future());
                boolean staleFollow = forceRefresh
                        && !existing.forceRefresh()
                        && Objects.equals(result.accessToken(), failedToken);
                if (!staleFollow || attempt == 1) {
                    return result;
                }
                continue;
            }
            return executeAsLeader(cacheKey, appId, appSecret, forceRefresh, failedToken, codec, transport, mine);
        }
        throw new TokenFetchException(FailureReason.TOKEN_UNAVAILABLE, 0, 0, null);
    }

    private CachedToken executeAsLeader(
            String cacheKey,
            String appId,
            String appSecret,
            boolean forceRefresh,
            String failedToken,
            Codec codec,
            TokenTransport transport,
            InFlightCall mine) {
        try {
            CachedToken rechecked = usableCached(cacheKey, clock.instant(), forceRefresh);
            if (rechecked != null && (!forceRefresh || !Objects.equals(rechecked.accessToken(), failedToken))) {
                inFlight.remove(cacheKey, mine);
                mine.future().complete(rechecked);
                return rechecked;
            }
            if (forceRefresh) {
                tokenStore.evict(cacheKey);
            }
            CachedToken fetched = fetchFromWechat(appId, appSecret, forceRefresh, codec, transport);
            tokenStore.put(cacheKey, fetched);
            inFlight.remove(cacheKey, mine);
            mine.future().complete(fetched);
            return fetched;
        } catch (Throwable ex) {
            inFlight.remove(cacheKey, mine);
            mine.future().completeExceptionally(ex);
            if (ex instanceof RuntimeException re) {
                throw re;
            }
            if (ex instanceof Error err) {
                throw err;
            }
            throw new TokenFetchException(FailureReason.IO_ERROR, 0, 0, ex);
        } finally {
            inFlight.remove(cacheKey, mine);
        }
    }

    private CachedToken usableCached(String cacheKey, Instant now, boolean bypassLocalCache) {
        Optional<CachedToken> candidate = bypassLocalCache
                ? tokenStore.getFresh(cacheKey)
                : tokenStore.get(cacheKey);
        return candidate
                .filter(token -> token.isUsableAt(now))
                .orElse(null);
    }

    private CachedToken awaitLeader(CompletableFuture<CachedToken> future) {
        try {
            return future.get();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new TokenFetchException(FailureReason.INTERRUPTED, 0, 0, ex);
        } catch (CompletionException | java.util.concurrent.ExecutionException ex) {
            Throwable cause = ex.getCause();
            if (cause instanceof RuntimeException re) {
                throw re;
            }
            if (cause instanceof Error err) {
                throw err;
            }
            throw new TokenFetchException(FailureReason.TOKEN_UNAVAILABLE, 0, 0, cause);
        }
    }

    private CachedToken fetchFromWechat(
            String appId,
            String appSecret,
            boolean forceRefresh,
            Codec codec,
            TokenTransport transport) {
        Instant now = clock.instant();
        var requestPayload = new LinkedHashMap<String, Object>();
        requestPayload.put("grant_type", "client_credential");
        requestPayload.put("appid", appId == null ? "" : appId);
        requestPayload.put("secret", appSecret == null ? "" : appSecret);
        requestPayload.put("force_refresh", forceRefresh);

        GatewayHttpResponse response;
        try {
            response = transport.postJson(TOKEN_URL, codec.encode(requestPayload));
        } catch (IOException ex) {
            if ("HTTP_INTERRUPTED".equals(ex.getMessage())) {
                throw new TokenFetchException(FailureReason.INTERRUPTED, 0, 0, ex);
            }
            if (ex.getMessage() != null && ex.getMessage().matches("HTTP_\\d{3}")) {
                int status = Integer.parseInt(ex.getMessage().substring(5));
                throw new TokenFetchException(FailureReason.HTTP_ERROR, status, 0, ex);
            }
            throw new TokenFetchException(FailureReason.IO_ERROR, 0, 0, ex);
        }

        if (response == null) {
            throw new TokenFetchException(FailureReason.MALFORMED_JSON, 0, 0, null);
        }
        if (response.status() != 200) {
            throw new TokenFetchException(FailureReason.HTTP_ERROR, response.status(), 0, null);
        }

        Map<String, Object> parsed = parseJsonObject(codec, response.body());
        Object rawToken = parsed.get("access_token");
        if (!(rawToken instanceof String tokenText) || tokenText.isBlank()) {
            Object rawErrCode = parsed.get("errcode");
            if (rawErrCode instanceof Number errNum) {
                throw new TokenFetchException(FailureReason.TOKEN_ERROR_CODE, 200, errNum.intValue(), null);
            }
            throw new TokenFetchException(FailureReason.TOKEN_UNAVAILABLE, 200, 0, null);
        }

        Object rawExpiresIn = parsed.get("expires_in");
        if (rawExpiresIn != null && !(rawExpiresIn instanceof Number)) {
            throw new TokenFetchException(FailureReason.EXPIRES_INVALID, 200, 0, null);
        }
        long ttl = rawExpiresIn instanceof Number ttlNumber ? ttlNumber.longValue() : DEFAULT_TTL_SECONDS;
        return new CachedToken(tokenText.strip(), now.plusSeconds(Math.max(MIN_TTL_SECONDS, ttl)));
    }

    private static Map<String, Object> parseJsonObject(Codec codec, String rawBody) {
        if (rawBody == null || rawBody.isBlank()) {
            throw new TokenFetchException(FailureReason.MALFORMED_JSON, 200, 0, null);
        }
        final Object decoded;
        try {
            decoded = codec.parse(rawBody);
        } catch (RuntimeException ex) {
            throw new TokenFetchException(FailureReason.MALFORMED_JSON, 200, 0, ex);
        }
        if (!(decoded instanceof Map<?, ?> rawMap)) {
            throw new TokenFetchException(FailureReason.MALFORMED_JSON, 200, 0, null);
        }
        var out = new LinkedHashMap<String, Object>(rawMap.size());
        for (var entry : rawMap.entrySet()) {
            if (!(entry.getKey() instanceof String key)) {
                throw new TokenFetchException(FailureReason.MALFORMED_JSON, 200, 0, null);
            }
            out.put(key, entry.getValue());
        }
        return out;
    }

    private String resolveCacheKey(String appId, String appSecret) {
        String safeAppId = appId == null ? "" : appId;
        String safeSecret = appSecret == null ? "" : appSecret;
        CredentialPair pair = new CredentialPair(safeAppId, safeSecret);
        String existing = cacheKeyByCredential.get(pair);
        if (existing != null) {
            return existing;
        }
        String computed = buildCacheKey(safeAppId, safeSecret);
        if (cacheKeyByCredential.size() < MAX_CACHED_KEYS) {
            cacheKeyByCredential.putIfAbsent(pair, computed);
        }
        return computed;
    }

    static String buildCacheKey(String appId, String appSecret) {
        String safeAppId = appId == null ? "" : appId;
        String safeSecret = appSecret == null ? "" : appSecret;
        return "wx_token:" + Crypto.sha256(safeAppId + "\0" + safeSecret);
    }

    private static final class InMemoryTokenStore implements TokenStore {
        private final ConcurrentHashMap<String, CachedToken> cache = new ConcurrentHashMap<>();

        @Override
        public Optional<CachedToken> get(String cacheKey) {
            return Optional.ofNullable(cache.get(cacheKey));
        }

        @Override
        public void put(String cacheKey, CachedToken token) {
            cache.put(cacheKey, token);
        }

        @Override
        public void evict(String cacheKey) {
            cache.remove(cacheKey);
        }
    }
}
