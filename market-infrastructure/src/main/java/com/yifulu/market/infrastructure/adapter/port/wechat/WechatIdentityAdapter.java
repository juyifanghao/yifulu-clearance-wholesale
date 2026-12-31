package com.yifulu.market.infrastructure.adapter.port.wechat;

import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.shared.adapter.port.WechatIdentityPort;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayHttpClients;
import com.yifulu.market.infrastructure.gateway.GatewayJsonMaps;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.io.IOException;
import java.net.URLEncoder;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.Map;
import java.util.regex.Pattern;

/** 新 AppID 身份与微信手机号动态令牌换取。session_key / access_token 不返回前端、不持久化到业务日志。 */
public final class WechatIdentityAdapter implements WechatIdentityPort {
    public static final String GET_PHONE_URL = "https://api.weixin.qq.com/wxa/business/getuserphonenumber?access_token=";
    private static final int MAX_RESPONSE_BYTES = 16000;
    private static final Pattern SAFE_PHONE_PATTERN = Pattern.compile("^[0-9+\\-]{6,32}$");

    public interface Wire {
        GatewayHttpResponse get(String uri);

        default GatewayHttpResponse postJson(String uri, String body) throws IOException {
            return defaultPostJson(uri, body);
        }
    }

    private final String appId;
    private final String secret;
    private final Codec codec;
    private final WechatAccessTokenManager tokenManager;
    private final Wire wire;

    public WechatIdentityAdapter(String appId, String secret, Codec codec) {
        this(appId, secret, codec, new WechatAccessTokenManager(Clock.systemUTC()), null);
    }

    public WechatIdentityAdapter(String appId, String secret, Codec codec, Wire wire) {
        this(appId, secret, codec, new WechatAccessTokenManager(Clock.systemUTC()), wire);
    }

    public WechatIdentityAdapter(
            String appId,
            String secret,
            Codec codec,
            WechatAccessTokenManager tokenManager,
            Wire wire) {
        this.appId = appId;
        this.secret = secret;
        this.codec = codec;
        this.tokenManager = tokenManager != null ? tokenManager : new WechatAccessTokenManager(Clock.systemUTC());
        this.wire = wire != null ? wire : defaultWire();
    }

    @Override
    public boolean configured() {
        return appId != null && !appId.isBlank() && secret != null && !secret.isBlank();
    }

    @Override
    public String exchangeCode(String code) {
        BusinessException.require(configured(),
                IdentityErrorCode.WECHAT_LOGIN_NOT_CONFIGURED);
        String uri = "https://api.weixin.qq.com/sns/jscode2session?appid=" + encodeParam(appId)
                + "&secret=" + encodeParam(secret)
                + "&js_code=" + encodeParam(code) + "&grant_type=authorization_code";
        var response = wire.get(uri);
        BusinessException.require(
                response.status() == 200 && response.body() != null && response.body().length() < MAX_RESPONSE_BYTES,
                GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        var body = GatewayJsonMaps.parseObject(codec, response.body(), GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        String openId = GatewayJsonMaps.optionalString(body, "openid", "",
                GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        BusinessException.require(!openId.isBlank(), GatewayErrorCode.WECHAT_CODE_REJECTED);
        return openId;
    }

    @Override
    public String exchangePhoneCode(String phoneCode) {
        BusinessException.require(configured(), IdentityErrorCode.WECHAT_LOGIN_NOT_CONFIGURED);
        BusinessException.require(
                phoneCode != null && !phoneCode.isBlank() && phoneCode.strip().length() <= 200,
                GatewayErrorCode.WECHAT_CODE_REJECTED);
        String normalizedCode = phoneCode.strip();
        String token = fetchAccessToken(false, null);
        Map<String, Object> body = callGetPhoneNumber(token, normalizedCode);
        int errCode = readErrCode(body);
        if (errCode == 40001 || errCode == 42001) {
            token = fetchAccessToken(true, token);
            body = callGetPhoneNumber(token, normalizedCode);
            errCode = readErrCode(body);
        }
        BusinessException.require(errCode == 0, GatewayErrorCode.WECHAT_CODE_REJECTED);
        Object rawInfo = body.get("phone_info");
        BusinessException.require(rawInfo instanceof Map<?, ?>, GatewayErrorCode.WECHAT_RESPONSE_INVALID);
        @SuppressWarnings("unchecked")
        Map<String, Object> phoneInfo = (Map<String, Object>) rawInfo;
        String pure = GatewayJsonMaps.optionalString(phoneInfo, "purePhoneNumber", "",
                GatewayErrorCode.WECHAT_RESPONSE_INVALID).strip();
        String fallback = GatewayJsonMaps.optionalString(phoneInfo, "phoneNumber", "",
                GatewayErrorCode.WECHAT_RESPONSE_INVALID).strip();
        String chosen = !pure.isBlank() ? pure : fallback;
        String cleaned = chosen.replace(" ", "");
        BusinessException.require(SAFE_PHONE_PATTERN.matcher(cleaned).matches(),
                GatewayErrorCode.WECHAT_RESPONSE_INVALID);
        return cleaned;
    }

    private String fetchAccessToken(boolean forceRefresh, String failedToken) {
        try {
            return forceRefresh
                    ? tokenManager.forceRefreshAccessToken(appId, secret, failedToken, codec, wire::postJson)
                    : tokenManager.getAccessToken(appId, secret, codec, wire::postJson);
        } catch (WechatAccessTokenManager.TokenFetchException ex) {
            throw new BusinessException(GatewayErrorCode.WECHAT_TOKEN_UNAVAILABLE);
        }
    }

    private Map<String, Object> callGetPhoneNumber(String accessToken, String phoneCode) {
        String uri = GET_PHONE_URL + encodeParam(accessToken);
        String payload = codec.encode(Map.of("code", phoneCode));
        GatewayHttpResponse response;
        try {
            response = wire.postJson(uri, payload);
        } catch (IOException ioFailure) {
            throw new BusinessException(GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        }
        BusinessException.require(
                response.status() == 200 && response.body() != null && response.body().length() < MAX_RESPONSE_BYTES,
                GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        return GatewayJsonMaps.parseObject(codec, response.body(), GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
    }

    private static int readErrCode(Map<String, Object> body) {
        Object raw = body.get("errcode");
        if (raw == null) {
            return 0;
        }
        if (raw instanceof Number number) {
            return number.intValue();
        }
        throw new BusinessException(GatewayErrorCode.WECHAT_RESPONSE_INVALID);
    }

    private static Wire defaultWire() {
        return uri -> {
            try {
                var request = GatewayHttpClients
                        .requestBuilder(uri, GatewayHttpClients.DEFAULT_REQUEST_TIMEOUT)
                        .GET()
                        .build();
                var response = GatewayHttpClients.sendUtf8Bounded(
                        GatewayHttpClients.DEFAULT_CONNECT_TIMEOUT, request, MAX_RESPONSE_BYTES);
                return new GatewayHttpResponse(response.statusCode(), response.body());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new BusinessException(GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
            } catch (IOException ioFailure) {
                throw new BusinessException(GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
            }
        };
    }

    private static GatewayHttpResponse defaultPostJson(String uri, String body) throws IOException {
        try {
            var request = GatewayHttpClients
                    .requestBuilder(uri, GatewayHttpClients.DEFAULT_REQUEST_TIMEOUT)
                    .header("Content-Type", "application/json; charset=UTF-8")
                    .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                    .build();
            var response = GatewayHttpClients.sendUtf8Bounded(
                    GatewayHttpClients.DEFAULT_CONNECT_TIMEOUT, request, MAX_RESPONSE_BYTES);
            return new GatewayHttpResponse(response.statusCode(), response.body());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted while calling WeChat identity endpoint", interrupted);
        }
    }

    private String encodeParam(String param) {
        return URLEncoder.encode(param == null ? "" : param, StandardCharsets.UTF_8);
    }
}
