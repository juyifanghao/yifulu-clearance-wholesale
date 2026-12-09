package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.trigger.HttpEnvelope;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.io.IOException;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpOutputMessage;
import org.springframework.http.MediaType;
import org.springframework.http.converter.AbstractGenericHttpMessageConverter;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.http.converter.HttpMessageNotWritableException;
import org.springframework.stereotype.Component;

/**
 * 面向 {@code com.yifulu.market.api.dto..} 与 {@link HttpData} 的严格 JSON 消息转换器：
 * <ul>
 *   <li>仅匹配平台 API DTO 与响应信封，不干扰 Spring Actuator、{@code byte[]}（媒体/CSV）或原始 {@code String}（微信回调验签）。</li>
 *   <li>反序列化委托 {@link Codec#decode(String, Class)}，完整保留重复键、超深嵌套、数组上限、整数精度、重复 Set、未知字段与空 Body 的确定性业务错误码。</li>
 *   <li>序列化委托 {@link HttpEnvelope}，严格保持字母键序、有序 Set、禁浮点与 UTC ISO-8601 {@code Instant}，并遵守 ArchUnit 唯一编码出口红线。</li>
 * </ul>
 */
@Component
public final class StrictRecordJsonHttpMessageConverter extends AbstractGenericHttpMessageConverter<Object> {
    private static final String API_DTO_PACKAGE = "com.yifulu.market.api.dto";
    private static final MediaType UTF8_APPLICATION_JSON = new MediaType(
            MediaType.APPLICATION_JSON, StandardCharsets.UTF_8);

    private final Codec codec;

    public StrictRecordJsonHttpMessageConverter(Codec codec) {
        super(MediaType.APPLICATION_JSON, new MediaType("application", "*+json"));
        setDefaultCharset(StandardCharsets.UTF_8);
        this.codec = Objects.requireNonNull(codec, "codec");
    }

    @Override
    protected boolean supports(Class<?> clazz) {
        return isSupportedDtoClass(clazz);
    }

    @Override
    public boolean canRead(Type type, Class<?> contextClass, MediaType mediaType) {
        Class<?> rawClass = resolveRawClass(type);
        return rawClass != null && isSupportedDtoClass(rawClass) && canRead(mediaType);
    }

    @Override
    public boolean canWrite(Type type, Class<?> clazz, MediaType mediaType) {
        if (!canWrite(mediaType)) {
            return false;
        }
        if (isSupportedDtoClass(clazz)) {
            return true;
        }
        return type != null && isSupportedWriteType(type);
    }

    @Override
    public Object read(Type type, Class<?> contextClass, HttpInputMessage inputMessage)
            throws IOException, HttpMessageNotReadableException {
        Class<?> targetClass = resolveRawClass(type);
        if (targetClass == null || !isSupportedDtoClass(targetClass)) {
            throw codecException("UNSUPPORTED_JSON_TYPE");
        }
        return readInternal(targetClass, inputMessage);
    }

    @Override
    protected Object readInternal(Class<?> clazz, HttpInputMessage inputMessage)
            throws IOException, HttpMessageNotReadableException {
        byte[] rawBytes = inputMessage.getBody().readAllBytes();
        String rawUtf8 = new String(rawBytes, StandardCharsets.UTF_8);
        if (rawUtf8.isBlank()) {
            codec.decode(rawUtf8, clazz);
            throw codecException("INVALID_JSON");
        }
        Object decoded = codec.decode(rawUtf8, clazz);
        if (decoded == null) {
            throw codecException("JSON_EXPECTED_OBJECT");
        }
        return decoded;
    }

    @Override
    protected void writeInternal(Object value, Type type, HttpOutputMessage outputMessage)
            throws IOException, HttpMessageNotWritableException {
        byte[] encoded = value instanceof HttpData httpData
                ? HttpEnvelope.encodeHttpData(codec, httpData)
                : HttpEnvelope.encodeDto(codec, value);
        outputMessage.getHeaders().setContentType(UTF8_APPLICATION_JSON);
        outputMessage.getBody().write(encoded);
    }

    static boolean isSupportedDtoClass(Class<?> clazz) {
        if (clazz == null
                || clazz == byte[].class
                || clazz == String.class
                || CharSequence.class.isAssignableFrom(clazz)
                || clazz.isPrimitive()
                || clazz.isArray()) {
            return false;
        }
        if (HttpData.class.isAssignableFrom(clazz)) {
            return true;
        }
        String pkg = clazz.getPackageName();
        return API_DTO_PACKAGE.equals(pkg) || pkg.startsWith(API_DTO_PACKAGE + ".");
    }

    private static boolean isSupportedWriteType(Type type) {
        if (type instanceof Class<?> clazz) {
            return isSupportedDtoClass(clazz);
        }
        if (type instanceof ParameterizedType parameterized) {
            Type raw = parameterized.getRawType();
            if (raw instanceof Class<?> rawClass) {
                if (isSupportedDtoClass(rawClass)) {
                    return true;
                }
                if ((List.class.isAssignableFrom(rawClass) || Set.class.isAssignableFrom(rawClass))
                        && parameterized.getActualTypeArguments().length == 1) {
                    Class<?> elementClass = resolveRawClass(parameterized.getActualTypeArguments()[0]);
                    return elementClass != null && isSupportedDtoClass(elementClass);
                }
            }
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

    private static BusinessException codecException(String code) {
        return ErrorCodeRegistry.find(code)
                .map(BusinessException::new)
                .orElseGet(() -> new BusinessException(code));
    }
}
