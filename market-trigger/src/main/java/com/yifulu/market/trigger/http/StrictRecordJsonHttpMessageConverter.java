package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.catalog.CategorySaveRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceReviseRequestDTO;
import com.yifulu.market.api.dto.catalog.RepriceRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleReviseRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantReviewRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantSellerTypeChangeRequestDTO;
import com.yifulu.market.api.dto.trade.PreviewRequestDTO;
import com.yifulu.market.api.dto.common.ApiCommandResponseDTO;
import com.yifulu.market.api.dto.common.ApiDataResponseDTO;
import com.yifulu.market.api.dto.cart.CartViewResponseDTO;
import com.yifulu.market.api.dto.catalog.CatalogItemResponseDTO;
import com.yifulu.market.api.dto.operations.DashboardResponseDTO;
import com.yifulu.market.api.dto.operations.HealthResponseDTO;
import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.common.PageResponseDTO;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.io.IOException;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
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
 *   <li>序列化通过严格线协议编码出口，严格保持字母键序、有序 Set、禁浮点与 UTC ISO-8601 {@code Instant}，并遵守 ArchUnit 唯一编码出口红线。</li>
 * </ul>
 */
@Component
public final class StrictRecordJsonHttpMessageConverter extends AbstractGenericHttpMessageConverter<Object> {
    private static final String API_DTO_PACKAGE = "com.yifulu.market.api.dto";
    private static final MediaType UTF8_APPLICATION_JSON = new MediaType(
            MediaType.APPLICATION_JSON, StandardCharsets.UTF_8);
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
        Class<?> publishedType = DUAL_CONTRACT_PUBLISHED_TYPES.get(clazz);
        Object decoded;
        if (publishedType == null) {
            decoded = codec.decode(rawUtf8, clazz);
        } else {
            Object fields = codec.parse(rawUtf8);
            try {
                decoded = codec.convert(fields, clazz);
            } catch (BusinessException dtoError) {
                // 9 条双类型命令的错误序保真：拒绝时按历史 publishedType 校验一次嵌套构造错误序，成功转换绝不放行。
                codec.convert(fields, publishedType);
                throw dtoError;
            }
            // 在 @Valid 之前先执行嵌套领域值对象构造校验，保持历史嵌套错误码（如 INVALID_ADDRESS / PRICE_MUST_BE_POSITIVE）零回归。
            codec.convert(fields, publishedType);
        }
        if (decoded == null) {
            throw codecException("JSON_EXPECTED_OBJECT");
        }
        return decoded;
    }

    @Override
    protected void writeInternal(Object value, Type type, HttpOutputMessage outputMessage)
            throws IOException, HttpMessageNotWritableException {
        byte[] encoded = value instanceof HttpData httpData
                ? encodeHttpData(codec, httpData)
                : encodeDto(codec, value);
        outputMessage.getHeaders().setContentType(UTF8_APPLICATION_JSON);
        outputMessage.getBody().write(encoded);
    }

    public static byte[] encodeHttpData(Codec codec, HttpData data) {
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(data, "data");
        return codec.encode(prepareForWire(data)).getBytes(StandardCharsets.UTF_8);
    }

    public static byte[] encodeDto(Codec codec, Object dto) {
        Objects.requireNonNull(codec, "codec");
        Objects.requireNonNull(dto, "dto");
        return codec.encode(prepareForWire(dto)).getBytes(StandardCharsets.UTF_8);
    }

    private static Object prepareForWire(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof ApiDataResponseDTO<?> env) {
            var map = new LinkedHashMap<String, Object>();
            map.put("requestId", env.requestId());
            map.put("data", prepareForWire(env.data()));
            return map;
        }
        if (value instanceof ApiCommandResponseDTO<?> env) {
            var map = new LinkedHashMap<String, Object>();
            map.put("requestId", env.requestId());
            map.put("txOutcome", env.txOutcome());
            map.put("replayed", env.replayed());
            map.put("data", prepareForWire(env.data()));
            return map;
        }
        if (value instanceof PageResponseDTO<?> page) {
            var map = new LinkedHashMap<String, Object>();
            map.put("items", page.items().stream().map(StrictRecordJsonHttpMessageConverter::prepareForWire).toList());
            map.put("nextCursor", page.nextCursor());
            return map;
        }
        if (value instanceof List<?> list) {
            return list.stream().map(StrictRecordJsonHttpMessageConverter::prepareForWire).toList();
        }
        if (value instanceof HealthResponseDTO
                || value instanceof DashboardResponseDTO
                || value instanceof DashboardResponseDTO.MetricDefinitionsDTO
                || value instanceof CatalogItemResponseDTO
                || value instanceof CartViewResponseDTO.CartLineDTO) {
            return omitNullRecordComponents((Record) value);
        }
        if (value instanceof CartViewResponseDTO cart) {
            var map = new LinkedHashMap<String, Object>();
            map.put("id", cart.id());
            map.put("version", cart.version());
            map.put("ownerId", cart.ownerId());
            map.put("items", cart.items());
            map.put("merchantGroups", cart.merchantGroups().stream()
                    .map(StrictRecordJsonHttpMessageConverter::prepareCartMerchantGroup)
                    .toList());
            return map;
        }
        return value;
    }

    private static Map<String, Object> prepareCartMerchantGroup(CartViewResponseDTO.CartMerchantGroupDTO group) {
        var map = new LinkedHashMap<String, Object>();
        map.put("merchantId", group.merchantId());
        map.put("merchantName", group.merchantName());
        map.put("sellerType", group.sellerType());
        map.put("merchantActive", group.merchantActive());
        map.put("lines", group.lines().stream().map(StrictRecordJsonHttpMessageConverter::prepareForWire).toList());
        map.put("mixedProgress", group.mixedProgress());
        map.put("selectedCount", group.selectedCount());
        map.put("selectedGoodsCents", group.selectedGoodsCents());
        map.put("canCheckout", group.canCheckout());
        return map;
    }

    private static Map<String, Object> omitNullRecordComponents(Record record) {
        var map = new LinkedHashMap<String, Object>();
        try {
            for (var component : record.getClass().getRecordComponents()) {
                Object fieldValue = component.getAccessor().invoke(record);
                if (fieldValue != null) {
                    map.put(component.getName(), prepareForWire(fieldValue));
                }
            }
        } catch (ReflectiveOperationException ex) {
            throw new IllegalStateException(ex);
        }
        return map;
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
