package com.yifulu.market.infrastructure.adapter.port.wechat;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.shared.adapter.port.WechatIdentityPort;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayJsonMaps;
import com.yifulu.market.infrastructure.gateway.dto.GatewayHttpResponse;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;

/** 新 AppID 身份。session_key 不返回前端、不持久化到业务日志。 */
public final class WechatIdentityAdapter implements WechatIdentityPort {
    public interface Wire {
        GatewayHttpResponse get(String uri);
    }

    private final String appId;
    private final String secret;
    private final Codec codec;
    private final Wire wire;

    public WechatIdentityAdapter(String appId, String secret, Codec codec) {
        this(appId, secret, codec, null);
    }

    public WechatIdentityAdapter(String appId, String secret, Codec codec, Wire wire) {
        this.appId = appId;
        this.secret = secret;
        this.codec = codec;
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
                response.status() == 200 && response.body() != null && response.body().length() < 16000,
                GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        var body = GatewayJsonMaps.parseObject(codec, response.body(), GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        String openId = GatewayJsonMaps.optionalString(body, "openid", "",
                GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        BusinessException.require(!openId.isBlank(), GatewayErrorCode.WECHAT_CODE_REJECTED);
        return openId;
    }

    private static Wire defaultWire() {
        var client = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        return uri -> {
            try {
                var request = HttpRequest.newBuilder(URI.create(uri)).timeout(Duration.ofSeconds(10)).GET().build();
                var response = client.send(request, HttpResponse.BodyHandlers.ofString());
                return new GatewayHttpResponse(response.statusCode(), response.body());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new BusinessException(GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
            } catch (IOException ioFailure) {
                throw new BusinessException(GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
            }
        };
    }

    private String encodeParam(String param) {
        return URLEncoder.encode(param == null ? "" : param, StandardCharsets.UTF_8);
    }
}
