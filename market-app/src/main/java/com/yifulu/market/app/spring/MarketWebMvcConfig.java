package com.yifulu.market.app.spring;

import com.yifulu.market.trigger.http.StrictRecordJsonHttpMessageConverter;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.TimeUnit;
import org.springframework.boot.autoconfigure.web.WebProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.CacheControl;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * 原生 Spring MVC 装配配置：
 * <ol>
 *   <li>将 {@link StrictRecordJsonHttpMessageConverter} 置于消息转换器首位（去重防重复注册），
 *       仅接管平台 API DTO 与响应信封而不干扰 Actuator / {@code byte[]} / {@code String}。</li>
 *   <li>注册 {@link AuthenticatedActorResolver} 自动解析控制器签名中的 {@code Actor} 鉴权参数。</li>
 *   <li>基于 {@link WebProperties} 配置的静态资源根路径，为 {@code /console/assets/**} 附加不可变强缓存、
 *       为 {@code /console/**} 附加 {@code no-cache}，同时完整兼容自定义 {@code static-locations}。</li>
 * </ol>
 */
@Configuration
@Order(Ordered.LOWEST_PRECEDENCE)
public class MarketWebMvcConfig implements WebMvcConfigurer {
    private final StrictRecordJsonHttpMessageConverter strictJsonConverter;
    private final AuthenticatedActorResolver authenticatedActorResolver;
    private final WebProperties webProperties;

    public MarketWebMvcConfig(
            StrictRecordJsonHttpMessageConverter strictJsonConverter,
            AuthenticatedActorResolver authenticatedActorResolver,
            WebProperties webProperties) {
        this.strictJsonConverter = Objects.requireNonNull(strictJsonConverter, "strictJsonConverter");
        this.authenticatedActorResolver = Objects.requireNonNull(
                authenticatedActorResolver, "authenticatedActorResolver");
        this.webProperties = Objects.requireNonNull(webProperties, "webProperties");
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

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        String[] staticLocations = webProperties.getResources().getStaticLocations();
        String[] consoleAssetLocations = appendSubpath(staticLocations, "console/assets/");
        String[] consoleLocations = appendSubpath(staticLocations, "console/");
        registry.addResourceHandler("/console/assets/**")
                .addResourceLocations(consoleAssetLocations)
                .setCacheControl(CacheControl.maxAge(365, TimeUnit.DAYS).cachePublic().immutable());
        registry.addResourceHandler("/console/**")
                .addResourceLocations(consoleLocations)
                .setCacheControl(CacheControl.noCache());
    }

    private static String[] appendSubpath(String[] baseLocations, String subpath) {
        return Arrays.stream(baseLocations)
                .filter(Objects::nonNull)
                .map(loc -> (loc.endsWith("/") ? loc : loc + "/") + subpath)
                .toArray(String[]::new);
    }
}
