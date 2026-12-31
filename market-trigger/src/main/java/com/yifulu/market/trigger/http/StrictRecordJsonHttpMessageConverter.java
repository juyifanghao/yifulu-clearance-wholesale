package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.cart.CartViewResponseDTO;
import com.yifulu.market.api.dto.catalog.CatalogItemResponseDTO;
import com.yifulu.market.api.dto.catalog.CategorySaveRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceReviseRequestDTO;
import com.yifulu.market.api.dto.catalog.RepriceRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleReviseRequestDTO;
import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.merchant.MerchantReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantSellerTypeChangeRequestDTO;
import com.yifulu.market.api.dto.operations.DashboardResponseDTO;
import com.yifulu.market.api.dto.operations.HealthResponseDTO;
import com.yifulu.market.api.dto.trade.PreviewRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.trigger.CommandRequestMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.lang.ref.WeakReference;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.WeakHashMap;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpOutputMessage;
import org.springframework.http.MediaType;
import org.springframework.http.converter.AbstractGenericHttpMessageConverter;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.http.converter.HttpMessageNotWritableException;
import org.springframework.stereotype.Component;

/**
 * 面向 {@code com.yifulu.market.api.dto..} 与 {@link HttpData} 的严格 JSON 消息转换器（零手写反射）：
 * <ul>
 *   <li>仅匹配平台 API DTO 与响应信封，不干扰 Spring Actuator、{@code byte[]}（媒体/CSV）或原始 {@code String}（微信回调验签）。</li>
 *   <li>反序列化委托严格原生 Jackson {@link Codec#decode(String, Class)}，完整保留重复键、超深嵌套、数组上限、整数精度、重复 Set、未知字段与空 Body 的确定性业务错误码。</li>
 *   <li>序列化直接通过原生 Jackson MixIn 省略特定响应 DTO 的 null 字段，并严格保持字母键序、有序 Set、禁浮点与 UTC ISO-8601 {@code Instant}。</li>
 * </ul>
 */
@Component
public final class StrictRecordJsonHttpMessageConverter extends AbstractGenericHttpMessageConverter<Object> {
    private static final String API_DTO_PACKAGE = "com.yifulu.market.api.dto";
    private static final MediaType UTF8_APPLICATION_JSON = new MediaType(
            MediaType.APPLICATION_JSON, StandardCharsets.UTF_8);
    private static final Class<?>[] OMIT_NULL_RESPONSE_TYPES = {
            HealthResponseDTO.class,
            DashboardResponseDTO.class,
            DashboardResponseDTO.MetricDefinitionsDTO.class,
            CatalogItemResponseDTO.class,
            CatalogItemResponseDTO.SiblingSkuDTO.class,
            CartViewResponseDTO.CartLineDTO.class
    };
    private static final Map<Class<?>, Class<?>> DUAL_CONTRACT_PUBLISHED_TYPES = Map.of(
            MerchantReviewRequestDTO.class, Commands.MerchantReview.class,
            MerchantSellerTypeChangeRequestDTO.class, Commands.MerchantSellerTypeChange.class,
            CategorySaveRequestDTO.class, Commands.CategorySave.class,
            ClearanceCreateRequestDTO.class, Commands.ClearanceCreate.class,
            ClearanceReviseRequestDTO.class, Commands.ClearanceRevise.class,
            WholesaleCreateRequestDTO.class, Commands.WholesaleCreate.class,
            WholesaleReviseRequestDTO.class, Commands.WholesaleRevise.class,
            RepriceRequestDTO.class, Commands.Reprice.class,
            PreviewRequestDTO.class, Commands.Preview.class);

    private static final Object SELF_WIRE_CODEC = new Object();
    private static final WeakHashMap<Codec, Object> WIRE_CODEC_CACHE = new WeakHashMap<>();

    private final Codec codec;
    private final Codec wireCodec;

    public StrictRecordJsonHttpMessageConverter(Codec codec) {
        super(MediaType.APPLICATION_JSON, new MediaType("application", "*+json"));
        setDefaultCharset(StandardCharsets.UTF_8);
        this.codec = Objects.requireNonNull(codec, "codec");
        this.wireCodec = wireCodecFor(this.codec);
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
        Class<?> publishedType = DUAL_CONTRACT_PUBLISHED_TYPES.get(clazz);
        Object decoded;
        if (publishedType == null) {
            decoded = codec.decode(rawUtf8, clazz);
        } else {
            try {
                decoded = codec.decode(rawUtf8, clazz);
            } catch (BusinessException dtoError) {
                // 仅在 DTO 解码拒绝的慢路径按历史 publishedType 复核嵌套错误码优先级，正常请求零额外 Jackson 开销。
                codec.decode(rawUtf8, publishedType);
                throw dtoError;
            }
        }
        if (decoded == null) {
            throw codecException("JSON_EXPECTED_OBJECT");
        }
        if (publishedType != null) {
            CommandRequestMapper.validatePublishedDomainContract(decoded);
        }
        return decoded;
    }

    @Override
    protected void writeInternal(Object value, Type type, HttpOutputMessage outputMessage)
            throws IOException, HttpMessageNotWritableException {
        Objects.requireNonNull(value, "value");
        outputMessage.getHeaders().setContentType(UTF8_APPLICATION_JSON);
        wireCodec.encodeTo(value, outputMessage.getBody());
    }

    static Codec wireCodecFor(Codec codec) {
        Objects.requireNonNull(codec, "codec");
        synchronized (WIRE_CODEC_CACHE) {
            Object cached = WIRE_CODEC_CACHE.get(codec);
            if (cached == SELF_WIRE_CODEC) {
                return codec;
            }
            if (cached instanceof WeakReference<?> ref && ref.get() instanceof Codec resolved) {
                return resolved;
            }
        }
        Codec derived = codec.omittingNullFieldsFor(OMIT_NULL_RESPONSE_TYPES);
        Object valueToStore = derived == codec ? SELF_WIRE_CODEC : new WeakReference<>(derived);
        synchronized (WIRE_CODEC_CACHE) {
            Object existing = WIRE_CODEC_CACHE.get(codec);
            if (existing == SELF_WIRE_CODEC) {
                return codec;
            }
            if (existing instanceof WeakReference<?> ref && ref.get() instanceof Codec resolved) {
                return resolved;
            }
            WIRE_CODEC_CACHE.put(codec, valueToStore);
        }
        return derived;
    }

    static byte[] encodeWithWireCodec(Codec wireCodec, Object value) {
        Objects.requireNonNull(wireCodec, "wireCodec");
        Objects.requireNonNull(value, "value");
        var buffer = new ByteArrayOutputStream(256);
        try {
            wireCodec.encodeTo(value, buffer);
        } catch (IOException ex) {
            throw new IllegalStateException("Unexpected IOException while encoding JSON to byte buffer", ex);
        }
        return buffer.toByteArray();
    }

    public static byte[] encodeHttpData(Codec codec, HttpData data) {
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(data, "data");
        return encodeWithWireCodec(wireCodecFor(codec), data);
    }

    public static byte[] encodeDto(Codec codec, Object dto) {
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(dto, "dto");
        return encodeWithWireCodec(wireCodecFor(codec), dto);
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
