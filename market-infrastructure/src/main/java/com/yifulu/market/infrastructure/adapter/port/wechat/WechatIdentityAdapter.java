package com.yifulu.market.infrastructure.adapter.port.wechat;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.infrastructure.gateway.GatewayErrorCode;
import com.yifulu.market.domain.shared.adapter.port.WechatIdentityPort;
import com.yifulu.market.types.*;
import java.net.*;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
/** 新 AppID 身份。session_key 不返回前端、不持久化到业务日志。 */
public final class WechatIdentityAdapter implements WechatIdentityPort {
    private final String appId, secret;
    private final Codec codec;
    private final HttpClient client;
    public WechatIdentityAdapter(String appId, String secret, Codec codec) {
        this.appId = appId;
        this.secret = secret;
        this.codec = codec;
        this.client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER).build();
    }
    @Override
    public boolean configured() {
        return appId != null && !appId.isBlank() && secret != null && !secret.isBlank();
    }
    @SuppressWarnings("unchecked")
    public String exchangeCode(String code) {
        BusinessException.require(configured(),
                IdentityErrorCode.WECHAT_LOGIN_NOT_CONFIGURED);
        try {
            String uri = "https://api.weixin.qq.com/sns/jscode2session?appid=" + enc(appId) + "&secret=" + enc(secret)
                    + "&js_code=" + enc(code) + "&grant_type=authorization_code";
            var request = HttpRequest.newBuilder(URI.create(uri)).timeout(Duration.ofSeconds(10)).GET().build();
            var response = client.send(request, HttpResponse.BodyHandlers.ofString());
            BusinessException.require(response.statusCode() == 200 && response.body().length() < 16000,
                    GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
            Map<String, Object> body = (Map<String, Object>) codec.parse(response.body());
            Object openId = body.get("openid");
            BusinessException.require(openId instanceof String && !((String) openId).isBlank(),
                    GatewayErrorCode.WECHAT_CODE_REJECTED);
            return (String) openId;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new BusinessException(GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        } catch (java.io.IOException e) {
            throw new BusinessException(GatewayErrorCode.WECHAT_IDENTITY_UNAVAILABLE);
        }
    }
    private String enc(String s) {
        return URLEncoder.encode(s, java.nio.charset.StandardCharsets.UTF_8);
    }
}
