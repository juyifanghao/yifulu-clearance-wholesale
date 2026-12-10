package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.identity.CredentialsRequestDTO;
import com.yifulu.market.api.dto.identity.LoginResultResponseDTO;
import com.yifulu.market.api.dto.identity.WechatCodeRequestDTO;
import jakarta.validation.Valid;
import com.yifulu.market.api.dto.identity.LogoutResponseDTO;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.ReadModelMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Objects;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 账号注册、登录、微信登录与会话登出原生强类型控制器（4 条端点）。 */
@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final ReadOnlyCaseRuntime runtime;
    private final IdentityCases identity;
    private final ApiRateLimiters rateLimiters;

    public AuthController(
            ReadOnlyCaseRuntime runtime, IdentityCases identity, ApiRateLimiters rateLimiters) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.identity = Objects.requireNonNull(identity, "identity");
        this.rateLimiters = Objects.requireNonNull(rateLimiters, "rateLimiters");
    }

    @PostMapping("/register")
    public LoginResultResponseDTO register(
            @Valid @RequestBody CredentialsRequestDTO credentials,
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            HttpServletRequest request) {
        String ipKey = acquireOrNormalizeAuthIp(request);
        if (!runtime.settings().pcStorefrontEnabled()) {
            String bearer = authorization != null && authorization.startsWith("Bearer ")
                    ? authorization.substring(7).strip()
                    : "";
            identity.authorizeRegistration(bearer);
        }
        String normalizedLogin = ApiRateLimiters.normalizeLoginKey(credentials.login());
        rateLimiters.acquireAuthAccount(ipKey, normalizedLogin);
        return ReadModelMapper.from(identity.register(credentials.login(), credentials.password()));
    }

    @PostMapping("/login")
    public LoginResultResponseDTO login(
            @Valid @RequestBody CredentialsRequestDTO credentials, HttpServletRequest request) {
        String ipKey = acquireOrNormalizeAuthIp(request);
        String normalizedLogin = ApiRateLimiters.normalizeLoginKey(credentials.login());
        rateLimiters.acquireAuthAccount(ipKey, normalizedLogin);
        var result = rateLimiters.executeAuthLoginProtected(
                normalizedLogin, () -> identity.login(credentials.login(), credentials.password()));
        return ReadModelMapper.from(result);
    }

    @PostMapping("/wechat")
    public LoginResultResponseDTO wechatLogin(
            @Valid @RequestBody WechatCodeRequestDTO wechatCode, HttpServletRequest request) {
        acquireOrNormalizeAuthIp(request);
        return ReadModelMapper.from(identity.wechat(wechatCode.code()));
    }

    @PostMapping("/logout")
    public LogoutResponseDTO logout(HttpServletRequest request) {
        acquireOrNormalizeAuthIp(request);
        identity.logout(RequestContext.extractBearerToken(request));
        return new LogoutResponseDTO(true);
    }

    private String acquireOrNormalizeAuthIp(HttpServletRequest request) {
        String clientIp = RequestContext.resolveClientIp(request);
        return RequestContext.isPreflightVerified(request)
                ? ApiRateLimiters.normalizeIpKey(clientIp)
                : rateLimiters.acquireAuthIp(clientIp);
    }
}
