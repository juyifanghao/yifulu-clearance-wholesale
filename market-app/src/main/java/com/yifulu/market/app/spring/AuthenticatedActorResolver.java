package com.yifulu.market.app.spring;

import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.http.RequestContext;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Objects;
import org.springframework.core.MethodParameter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

/**
 * 原生 Spring MVC {@link Actor} 参数解析器：
 * 优先复用预检阶段写入 {@link RequestContext#ACTOR} 的已鉴权主体；未预检时提取 {@code Authorization: Bearer <token>}
 * 调用 {@link IdentityCases#authenticate(String)} 并回写 {@link RequestContext}，避免同请求重复鉴权。
 */
@Component
public final class AuthenticatedActorResolver implements HandlerMethodArgumentResolver {
    private final IdentityCases identityCases;

    public AuthenticatedActorResolver(IdentityCases identityCases) {
        this.identityCases = Objects.requireNonNull(identityCases, "identityCases");
    }

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return Actor.class.equals(parameter.getParameterType());
    }

    @Override
    public Object resolveArgument(
            MethodParameter parameter,
            ModelAndViewContainer mavContainer,
            NativeWebRequest webRequest,
            WebDataBinderFactory binderFactory) {
        HttpServletRequest servletRequest = webRequest.getNativeRequest(HttpServletRequest.class);
        if (servletRequest != null) {
            var cached = RequestContext.getActor(servletRequest);
            if (cached.isPresent()) {
                return cached.get();
            }
            String token = RequestContext.extractBearerToken(servletRequest);
            Actor authenticated = identityCases.authenticate(token);
            RequestContext.setActor(servletRequest, authenticated);
            return authenticated;
        }
        String token = RequestContext.extractBearerTokenHeader(webRequest.getHeader("Authorization"));
        return identityCases.authenticate(token);
    }
}
