package com.yifulu.market.app.spring;

import com.yifulu.market.trigger.http.StrictRecordJsonHttpMessageConverter;
import java.util.List;
import java.util.Objects;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * 原生 Spring MVC 装配配置：
 * <ol>
 *   <li>将 {@link StrictRecordJsonHttpMessageConverter} 置于消息转换器首位（去重防重复注册），
 *       仅接管平台 API DTO 与响应信封而不干扰 Actuator / {@code byte[]} / {@code String}。</li>
 *   <li>注册 {@link AuthenticatedActorResolver} 自动解析控制器签名中的 {@code Actor} 鉴权参数。</li>
 * </ol>
 */
@Configuration
@Order(Ordered.LOWEST_PRECEDENCE)
public class MarketWebMvcConfig implements WebMvcConfigurer {
    private final StrictRecordJsonHttpMessageConverter strictJsonConverter;
    private final AuthenticatedActorResolver authenticatedActorResolver;

    public MarketWebMvcConfig(
            StrictRecordJsonHttpMessageConverter strictJsonConverter,
            AuthenticatedActorResolver authenticatedActorResolver) {
        this.strictJsonConverter = Objects.requireNonNull(strictJsonConverter, "strictJsonConverter");
        this.authenticatedActorResolver = Objects.requireNonNull(
                authenticatedActorResolver, "authenticatedActorResolver");
    }

    @Override
    public void extendMessageConverters(List<HttpMessageConverter<?>> converters) {
        converters.removeIf(c -> c == strictJsonConverter || c instanceof StrictRecordJsonHttpMessageConverter);
        converters.add(0, strictJsonConverter);
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(authenticatedActorResolver);
    }
}
