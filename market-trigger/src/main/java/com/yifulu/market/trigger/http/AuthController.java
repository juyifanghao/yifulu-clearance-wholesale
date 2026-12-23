package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.identity.AdminResetPasswordRequestDTO;
import com.yifulu.market.api.dto.identity.BindCredentialsRequestDTO;
import com.yifulu.market.api.dto.identity.ChangePasswordRequestDTO;
import com.yifulu.market.api.dto.identity.CredentialsRequestDTO;
import com.yifulu.market.api.dto.identity.LoginResultResponseDTO;
import com.yifulu.market.api.dto.identity.LogoutResponseDTO;
import com.yifulu.market.api.dto.identity.UserAccountResponseDTO;
import com.yifulu.market.api.dto.identity.WechatCodeRequestDTO;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.ReadModelMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.Objects;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 账号注册、登录、微信登录、微信手机号绑定、会话登出、密码安全与跨端凭证绑定原生强类型控制器（8 条端点）。 */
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

    @PostMapping("/change-password")
    public LoginResultResponseDTO changePassword(
            Actor actor,
            @Valid @RequestBody ChangePasswordRequestDTO requestBody,
            HttpServletRequest request) {
        String ipKey = acquireOrNormalizeAuthIp(request);
        rateLimiters.acquirePasswordSecurity(ipKey, actor.userId());
        var result = rateLimiters.executePasswordVerifyProtected(
                actor.userId(),
                () -> identity.changePassword(actor, requestBody.currentPassword(), requestBody.newPassword()));
        return ReadModelMapper.from(result);
    }

    @PostMapping("/bind-credentials")
    public UserAccountResponseDTO bindCredentials(
            Actor actor,
            @Valid @RequestBody BindCredentialsRequestDTO requestBody,
            HttpServletRequest request) {
        String ipKey = acquireOrNormalizeAuthIp(request);
        rateLimiters.acquirePasswordSecurity(ipKey, actor.userId());
        var updated = identity.bindCredentials(actor, requestBody.login(), requestBody.password());
        return toSelfUserAccountResponse(updated);
    }

    @PostMapping("/wechat-phone")
    public UserAccountResponseDTO bindWechatPhone(
            Actor actor,
            @Valid @RequestBody WechatCodeRequestDTO wechatPhoneCode,
            HttpServletRequest request) {
        String ipKey = acquireOrNormalizeAuthIp(request);
        rateLimiters.acquirePasswordSecurity(ipKey, actor.userId());
        var updated = identity.bindWechatPhone(actor, wechatPhoneCode.code());
        return toSelfUserAccountResponse(updated);
    }

    @PostMapping("/admin/reset-password")
    public UserAccountResponseDTO adminResetPassword(
            Actor actor,
            @Valid @RequestBody AdminResetPasswordRequestDTO requestBody,
            HttpServletRequest request) {
        String ipKey = acquireOrNormalizeAuthIp(request);
        rateLimiters.acquirePasswordSecurity(ipKey, actor.userId());
        var updated = identity.adminResetPassword(
                actor, requestBody.userId(), requestBody.newPassword(), requestBody.reason());
        return toAdminUserAccountResponse(updated);
    }

    private static UserAccountResponseDTO toSelfUserAccountResponse(UserAccount updated) {
        return new UserAccountResponseDTO(
                updated.id(),
                updated.version(),
                updated.login(),
                updated.phone(),
                updated.platformRoles(),
                updated.enabled());
    }

    private static UserAccountResponseDTO toAdminUserAccountResponse(UserAccount updated) {
        return new UserAccountResponseDTO(
                updated.id(),
                updated.version(),
                updated.login(),
                "",
                updated.platformRoles(),
                updated.enabled());
    }

    private String acquireOrNormalizeAuthIp(HttpServletRequest request) {
        String clientIp = RequestContext.resolveClientIp(request);
        return RequestContext.isPreflightVerified(request)
                ? ApiRateLimiters.normalizeIpKey(clientIp)
                : rateLimiters.acquireAuthIp(clientIp);
    }
}
