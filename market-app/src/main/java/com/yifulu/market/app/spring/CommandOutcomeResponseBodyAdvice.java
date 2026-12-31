package com.yifulu.market.app.spring;

import com.yifulu.market.api.dto.common.ApiCommandErrorResponseDTO;
import com.yifulu.market.api.dto.common.ApiCommandResponseDTO;
import com.yifulu.market.api.dto.common.ApiDataResponseDTO;
import com.yifulu.market.api.dto.common.ApiErrorResponseDTO;
import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.common.PageResponseDTO;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.TxOutcome;
import com.yifulu.market.trigger.http.CommandEndpoint;
import com.yifulu.market.trigger.http.RequestContext;
import jakarta.servlet.http.HttpServletRequest;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.core.MethodParameter;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

/**
 * 原生 Spring MVC 强类型响应信封切面：
 * <ul>
 *   <li>仅作用于 {@code com.yifulu.market.trigger.http} 中返回 {@link HttpData}（含集合）或标注 {@link CommandEndpoint} 的端点，
 *       对存量返回 {@code ResponseEntity<byte[]>}、{@code byte[]}、{@code Void}、{@code String} 与 Actuator 零干扰。</li>
 *   <li>标注 {@link CommandEndpoint} 的成功响应统一包装为 {@link ApiCommandResponseDTO}（携带 {@code txOutcome} 与 {@code replayed}），
 *       普通读端点包装为 {@link ApiDataResponseDTO}；已包装信封（含错误信封）原样透传避免双重套壳。</li>
 *   <li>统一补齐 {@code X-Request-Id}、{@code Cache-Control: no-store}、{@code X-Content-Type-Options: nosniff} 响应头。</li>
 * </ul>
 */
@RestControllerAdvice(basePackages = "com.yifulu.market.trigger.http")
public final class CommandOutcomeResponseBodyAdvice implements ResponseBodyAdvice<Object> {
    private static final String HEADER_REQUEST_ID = "X-Request-Id";
    private static final String HEADER_CONTENT_TYPE_OPTIONS = "X-Content-Type-Options";

    private record ReturnTypeMeta(boolean supported, boolean commandEndpoint) {}

    private final ConcurrentHashMap<Method, ReturnTypeMeta> returnTypeCache = new ConcurrentHashMap<>();

    @Override
    public boolean supports(
            MethodParameter returnType, Class<? extends HttpMessageConverter<?>> converterType) {
        return resolveReturnTypeMeta(returnType).supported();
    }

    private ReturnTypeMeta resolveReturnTypeMeta(MethodParameter returnType) {
        Method method = returnType.getMethod();
        if (method == null) {
            return computeReturnTypeMeta(returnType);
        }
        return returnTypeCache.computeIfAbsent(method, ignored -> computeReturnTypeMeta(returnType));
    }

    private static ReturnTypeMeta computeReturnTypeMeta(MethodParameter returnType) {
        Type unwrapped = unwrapResponseEntityType(returnType.getGenericParameterType(), returnType.getParameterType());
        Class<?> rawClass = resolveRawClass(unwrapped);
        boolean commandEndpoint = returnType.hasMethodAnnotation(CommandEndpoint.class);
        if (isPassthroughRawType(rawClass)) {
            return new ReturnTypeMeta(false, commandEndpoint);
        }
        if (commandEndpoint) {
            return new ReturnTypeMeta(true, true);
        }
        return new ReturnTypeMeta(isSupportedJsonBodyType(unwrapped, rawClass), false);
    }

    @Override
    public Object beforeBodyWrite(
            Object body,
            MethodParameter returnType,
            MediaType selectedContentType,
            Class<? extends HttpMessageConverter<?>> selectedConverterType,
            ServerHttpRequest request,
            ServerHttpResponse response) {
        if (body == null || body instanceof byte[] || body instanceof String || body instanceof Resource) {
            return body;
        }
        HttpServletRequest servlet = request instanceof ServletServerHttpRequest servletRequest
                ? servletRequest.getServletRequest()
                : null;

        String existingEnvelopeRequestId = extractEnvelopeRequestId(body);
        if (existingEnvelopeRequestId != null || isAlreadyEnvelope(body)) {
            String requestId = resolveRequestId(servlet, request, existingEnvelopeRequestId);
            applyStandardSecurityHeaders(response.getHeaders(), requestId);
            return body;
        }

        String requestId = resolveRequestId(servlet, request, null);
        applyStandardSecurityHeaders(response.getHeaders(), requestId);

        boolean commandEndpoint = resolveReturnTypeMeta(returnType).commandEndpoint()
                || (servlet != null && RequestContext.isCommandEndpoint(servlet));
        if (commandEndpoint) {
            CommandExecutionOutcome outcome = servlet != null ? RequestContext.getCommandOutcome(servlet) : null;
            CommandExecutionOutcome resolved = outcome != null && outcome.txOutcome() == TxOutcome.COMMITTED
                    ? outcome
                    : CommandExecutionOutcome.committed(false);
            return new ApiCommandResponseDTO<>(requestId, resolved.txOutcome().name(), resolved.replayed(), body);
        }
        return new ApiDataResponseDTO<>(requestId, body);
    }

    private static Type unwrapResponseEntityType(Type genericType, Class<?> parameterType) {
        if (ResponseEntity.class.isAssignableFrom(parameterType)) {
            if (genericType instanceof ParameterizedType parameterized
                    && parameterized.getActualTypeArguments().length == 1) {
                return parameterized.getActualTypeArguments()[0];
            }
            return Object.class;
        }
        return genericType != null ? genericType : parameterType;
    }

    private static boolean isPassthroughRawType(Class<?> rawClass) {
        return rawClass == void.class
                || rawClass == Void.class
                || rawClass == byte[].class
                || rawClass == String.class
                || (rawClass != null && CharSequence.class.isAssignableFrom(rawClass))
                || (rawClass != null && Resource.class.isAssignableFrom(rawClass))
                || (rawClass != null && InputStream.class.isAssignableFrom(rawClass));
    }

    private static boolean isSupportedJsonBodyType(Type type, Class<?> rawClass) {
        if (rawClass != null && (HttpData.class.isAssignableFrom(rawClass)
                || PageResponseDTO.class.equals(rawClass)
                || isEnvelopeClass(rawClass))) {
            return true;
        }
        if (type instanceof ParameterizedType parameterized
                && rawClass != null
                && (List.class.isAssignableFrom(rawClass) || Set.class.isAssignableFrom(rawClass))
                && parameterized.getActualTypeArguments().length == 1) {
            Class<?> elementClass = resolveRawClass(parameterized.getActualTypeArguments()[0]);
            return elementClass != null && HttpData.class.isAssignableFrom(elementClass);
        }
        return false;
    }

    private static Class<?> resolveRawClass(Type type) {
        if (type instanceof Class<?> clazz) {
            return clazz;
        }
        if (type instanceof ParameterizedType parameterized && parameterized.getRawType() instanceof Class<?> raw) {
            return raw;
        }
        return null;
    }

    private static boolean isEnvelopeClass(Class<?> rawClass) {
        return ApiDataResponseDTO.class.equals(rawClass)
                || ApiCommandResponseDTO.class.equals(rawClass)
                || ApiErrorResponseDTO.class.equals(rawClass)
                || ApiCommandErrorResponseDTO.class.equals(rawClass);
    }

    private static boolean isAlreadyEnvelope(Object body) {
        return body instanceof ApiDataResponseDTO<?>
                || body instanceof ApiCommandResponseDTO<?>
                || body instanceof ApiErrorResponseDTO
                || body instanceof ApiCommandErrorResponseDTO;
    }

    private static String extractEnvelopeRequestId(Object body) {
        if (body instanceof ApiDataResponseDTO<?> env) {
            return env.requestId();
        }
        if (body instanceof ApiCommandResponseDTO<?> env) {
            return env.requestId();
        }
        if (body instanceof ApiErrorResponseDTO env) {
            return env.requestId();
        }
        if (body instanceof ApiCommandErrorResponseDTO env) {
            return env.requestId();
        }
        return null;
    }

    private static String resolveRequestId(
            HttpServletRequest servlet, ServerHttpRequest request, String envelopeRequestId) {
        if (servlet != null) {
            String fromAttr = RequestContext.getRequestId(servlet);
            if (fromAttr != null) {
                return fromAttr;
            }
            if (envelopeRequestId != null && !envelopeRequestId.isBlank()) {
                RequestContext.setRequestId(servlet, envelopeRequestId);
                return envelopeRequestId;
            }
            return RequestContext.resolveOrAssignRequestId(servlet);
        }
        if (envelopeRequestId != null && !envelopeRequestId.isBlank()) {
            return envelopeRequestId;
        }
        return RequestContext.resolveRequestIdHeader(request.getHeaders().getFirst(HEADER_REQUEST_ID));
    }

    private static void applyStandardSecurityHeaders(HttpHeaders headers, String requestId) {
        headers.set(HEADER_REQUEST_ID, requestId);
        headers.set(HttpHeaders.CACHE_CONTROL, "no-store");
        headers.set(HEADER_CONTENT_TYPE_OPTIONS, "nosniff");
    }
}
