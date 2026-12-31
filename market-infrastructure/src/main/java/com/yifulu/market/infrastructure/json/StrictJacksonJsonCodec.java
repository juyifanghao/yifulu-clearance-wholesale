package com.yifulu.market.infrastructure.json;

import com.fasterxml.jackson.annotation.JsonAutoDetect;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.PropertyAccessor;
import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.core.StreamWriteConstraints;
import com.fasterxml.jackson.core.exc.InputCoercionException;
import com.fasterxml.jackson.core.exc.StreamConstraintsException;
import com.fasterxml.jackson.databind.BeanDescription;
import com.fasterxml.jackson.databind.BeanProperty;
import com.fasterxml.jackson.databind.DeserializationConfig;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JavaType;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonMappingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.JsonSerializer;
import com.fasterxml.jackson.databind.KeyDeserializer;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectWriter;
import com.fasterxml.jackson.databind.SerializationConfig;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.SerializerProvider;
import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.deser.BeanDeserializerBase;
import com.fasterxml.jackson.databind.deser.BeanDeserializerModifier;
import com.fasterxml.jackson.databind.deser.ContextualDeserializer;
import com.fasterxml.jackson.databind.deser.Deserializers;
import com.fasterxml.jackson.databind.deser.KeyDeserializers;
import com.fasterxml.jackson.databind.deser.SettableBeanProperty;
import com.fasterxml.jackson.databind.deser.std.DelegatingDeserializer;
import com.fasterxml.jackson.databind.deser.std.StdDeserializer;
import com.fasterxml.jackson.databind.exc.MismatchedInputException;
import com.fasterxml.jackson.databind.exc.UnrecognizedPropertyException;
import com.fasterxml.jackson.databind.exc.ValueInstantiationException;
import com.fasterxml.jackson.databind.introspect.BeanPropertyDefinition;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.databind.module.SimpleModule;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.ser.BeanPropertyWriter;
import com.fasterxml.jackson.databind.ser.BeanSerializerModifier;
import com.fasterxml.jackson.databind.ser.std.StdSerializer;
import com.fasterxml.jackson.databind.type.CollectionType;
import com.fasterxml.jackson.databind.type.LogicalType;
import com.fasterxml.jackson.databind.type.MapType;
import com.fasterxml.jackson.databind.type.ReferenceType;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.OmitIfEmpty;
import com.yifulu.market.types.OmitIfNull;
import java.io.IOException;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 严格配置的原生 Jackson {@link ObjectMapper} 编解码器（零手写反射）。
 *
 * <ul>
 *   <li>HTTP 传输边界（{@link #decode}/{@link #convert}）：显式开启 {@code STRICT_DUPLICATE_DETECTION}、
 *       {@code FAIL_ON_UNKNOWN_PROPERTIES}、{@code FAIL_ON_NULL_FOR_PRIMITIVES}、{@code FAIL_ON_TRAILING_TOKENS}，
 *       显式关闭 {@code ACCEPT_FLOAT_AS_INT} 与 {@code ALLOW_COERCION_OF_SCALARS} 并收紧 {@code CoercionConfig}，
 *       通过 {@code StreamReadConstraints}/{@code StreamWriteConstraints} 防御超深嵌套与超大载荷。</li>
 *   <li>编码确定性：字典序字段、排序 {@code Map}/{@code Set}、UTC ISO-8601 {@code Instant}、禁浮点、禁非字符串 Map 键。</li>
 *   <li>快照与回执边界（{@link #decodeSnapshot}/{@link #convertSnapshot}/{@link #decodeReceipt}）：
 *       允许忽略已废弃历史字段并为缺失的新增原始字段提供零值兜底。</li>
 * </ul>
 */
public final class StrictJacksonJsonCodec implements Codec {
    public static final int MAX_DEPTH = 64;
    public static final int MAX_JSON_LENGTH = 64_000_000;
    public static final int MAX_NUMBER_LENGTH = 80;
    public static final int MAX_ARRAY_SIZE = 10_000;

    private static final ObjectMapper DEFAULT_STRICT_MAPPER = createObjectMapper(false);
    private static final ObjectMapper DEFAULT_SNAPSHOT_MAPPER = createObjectMapper(true);

    private final ObjectMapper strictMapper;
    private final ObjectMapper snapshotMapper;
    private final ObjectWriter streamingWriter;
    private final Set<Class<?>> omittedNullTypes;
    private final ConcurrentHashMap<List<Class<?>>, StrictJacksonJsonCodec> omittingNullCache = new ConcurrentHashMap<>();

    public StrictJacksonJsonCodec() {
        this(DEFAULT_STRICT_MAPPER, DEFAULT_SNAPSHOT_MAPPER, Set.of());
    }

    private StrictJacksonJsonCodec(
            ObjectMapper strictMapper, ObjectMapper snapshotMapper, Set<Class<?>> omittedNullTypes) {
        this.strictMapper = Objects.requireNonNull(strictMapper, "strictMapper");
        this.snapshotMapper = Objects.requireNonNull(snapshotMapper, "snapshotMapper");
        this.streamingWriter = this.strictMapper.writer().without(JsonGenerator.Feature.AUTO_CLOSE_TARGET);
        this.omittedNullTypes = omittedNullTypes;
    }

    /** 构造全新严格模式原生 Jackson {@link ObjectMapper}（可供需要独立定制 MixIn 的宿主复用）。 */
    public static ObjectMapper createStrictObjectMapper() {
        return createObjectMapper(false);
    }

    /** 返回当前实例使用的严格模式原生 Jackson {@link ObjectMapper}。 */
    public ObjectMapper strictObjectMapper() {
        return strictMapper;
    }

    @Override
    public Codec omittingNullFieldsFor(Class<?>... types) {
        if (types == null || types.length == 0) {
            return this;
        }
        var normalized = new ArrayList<Class<?>>(types.length);
        boolean allAlreadyOmitted = true;
        for (Class<?> type : types) {
            if (type != null) {
                normalized.add(type);
                if (!omittedNullTypes.contains(type)) {
                    allAlreadyOmitted = false;
                }
            }
        }
        if (normalized.isEmpty() || allAlreadyOmitted) {
            return this;
        }
        List<Class<?>> cacheKey = List.copyOf(normalized);
        return omittingNullCache.computeIfAbsent(cacheKey, key -> {
            ObjectMapper customized = strictMapper.copy();
            var combined = new HashSet<Class<?>>(omittedNullTypes);
            for (Class<?> type : key) {
                customized.addMixIn(type, OmitNullFieldsMixIn.class);
                combined.add(type);
            }
            return new StrictJacksonJsonCodec(customized, snapshotMapper, Set.copyOf(combined));
        });
    }

    @Override
    public String encode(Object value) {
        return writeJson(strictMapper, value);
    }

    @Override
    public void encodeTo(Object value, OutputStream out) throws IOException {
        Objects.requireNonNull(out, "out");
        writeJsonTo(streamingWriter, value, out);
    }

    @Override
    public Object parse(String json) {
        if (json == null || json.length() > MAX_JSON_LENGTH) {
            throw new BusinessException(CodecErrorCode.JSON_SIZE_LIMIT);
        }
        if (json.isBlank()) {
            throw new BusinessException(CodecErrorCode.INVALID_JSON);
        }
        try {
            JsonNode root = strictMapper.readTree(json);
            if (root == null || root.isMissingNode()) {
                throw new BusinessException(CodecErrorCode.INVALID_JSON);
            }
            return toJavaValue(root);
        } catch (BusinessException ex) {
            throw ex;
        } catch (JsonProcessingException ex) {
            throw mapReadError(ex, Object.class);
        }
    }

    @Override
    public <T> T decode(String json, Class<T> type) {
        return decodeInternal(json, type, strictMapper, false);
    }

    @Override
    public <T> T convert(Object value, Class<T> type) {
        return convertInternal(value, type, strictMapper, false);
    }

    @Override
    public <T> T decodeSnapshot(String json, Class<T> type) {
        return decodeInternal(json, type, snapshotMapper, true);
    }

    @Override
    public <T> T decodeReceipt(String json, Class<T> type) {
        return decodeSnapshot(json, type);
    }

    @Override
    public <T> T convertSnapshot(Object value, Class<T> type) {
        return convertInternal(value, type, snapshotMapper, true);
    }

    private <T> T decodeInternal(String json, Class<T> type, ObjectMapper mapper, boolean snapshotMode) {
        Objects.requireNonNull(type, "type");
        if (json == null || json.length() > MAX_JSON_LENGTH) {
            throw new BusinessException(CodecErrorCode.JSON_SIZE_LIMIT);
        }
        if (json.isBlank()) {
            throw new BusinessException(CodecErrorCode.INVALID_JSON);
        }
        if (type == Object.class) {
            return type.cast(parse(json));
        }
        try {
            T result = mapper.readValue(json, type);
            if (result == null) {
                if (!snapshotMode) {
                    throw rejectNullForClass(type);
                }
                if (type.isPrimitive()) {
                    throw new BusinessException(CodecErrorCode.JSON_REQUIRED_PRIMITIVE);
                }
            }
            return result;
        } catch (BusinessException ex) {
            throw ex;
        } catch (JsonProcessingException ex) {
            throw mapReadError(ex, type);
        }
    }

    private <T> T convertInternal(Object value, Class<T> type, ObjectMapper mapper, boolean snapshotMode) {
        Objects.requireNonNull(type, "type");
        if (value == null) {
            if (type == Object.class) {
                return null;
            }
            if (!snapshotMode) {
                throw rejectNullForClass(type);
            }
            if (type.isPrimitive()) {
                throw new BusinessException(CodecErrorCode.JSON_REQUIRED_PRIMITIVE);
            }
            return null;
        }
        if (type == Object.class) {
            return type.cast(value);
        }
        try {
            T result = mapper.convertValue(value, type);
            if (result == null && !snapshotMode) {
                throw rejectNullForClass(type);
            }
            return result;
        } catch (BusinessException ex) {
            throw ex;
        } catch (IllegalArgumentException ex) {
            BusinessException direct = findBusinessException(ex);
            if (direct != null) {
                throw direct;
            }
            if (ex.getCause() instanceof JsonProcessingException jpe) {
                throw mapReadError(jpe, type);
            }
            throw new BusinessException(CodecErrorCode.INVALID_JSON);
        }
    }

    private static ObjectMapper createObjectMapper(boolean snapshotMode) {
        JsonFactory factory = JsonFactory.builder()
                .streamReadConstraints(StreamReadConstraints.builder()
                        .maxNestingDepth(MAX_DEPTH)
                        .maxNumberLength(MAX_NUMBER_LENGTH)
                        .maxStringLength(MAX_JSON_LENGTH)
                        .maxDocumentLength(MAX_JSON_LENGTH)
                        .build())
                .streamWriteConstraints(StreamWriteConstraints.builder()
                        .maxNestingDepth(MAX_DEPTH)
                        .build())
                .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                .build();

        JsonMapper.Builder builder = JsonMapper.builder(factory)
                .addModule(new JavaTimeModule())
                .addModule(buildStrictModule(snapshotMode))
                .visibility(PropertyAccessor.ALL, JsonAutoDetect.Visibility.NONE)
                .visibility(PropertyAccessor.FIELD, JsonAutoDetect.Visibility.ANY)
                .visibility(PropertyAccessor.CREATOR, JsonAutoDetect.Visibility.ANY)
                .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .disable(SerializationFeature.FAIL_ON_EMPTY_BEANS)
                .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
                .enable(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY)
                .disable(MapperFeature.SORT_CREATOR_PROPERTIES_FIRST)
                .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
                .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
                .disable(DeserializationFeature.ACCEPT_EMPTY_STRING_AS_NULL_OBJECT)
                .disable(DeserializationFeature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
                .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, !snapshotMode)
                .configure(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES, !snapshotMode);

        configureStrictCoercions(builder);
        return builder.build();
    }

    private static void configureStrictCoercions(JsonMapper.Builder builder) {
        builder.withCoercionConfig(LogicalType.Integer, cfg -> cfg
                .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.String, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.EmptyString, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Array, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Object, CoercionAction.Fail)
                .setAcceptBlankAsEmpty(false));
        builder.withCoercionConfig(LogicalType.Boolean, cfg -> cfg
                .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.String, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.EmptyString, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Array, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Object, CoercionAction.Fail)
                .setAcceptBlankAsEmpty(false));
        builder.withCoercionConfig(LogicalType.Textual, cfg -> cfg
                .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Array, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Object, CoercionAction.Fail));
        builder.withCoercionConfig(LogicalType.Enum, cfg -> cfg
                .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Array, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Object, CoercionAction.Fail));
    }

    private static SimpleModule buildStrictModule(boolean snapshotMode) {
        SimpleModule module = new SimpleModule("StrictJacksonJsonCodecModule") {
            @Override
            public void setupModule(SetupContext context) {
                super.setupModule(context);
                context.addDeserializers(new StrictUnsupportedTypeDeserializers());
                context.addKeyDeserializers(new StrictEnumKeyDeserializers());
            }
        };

        var rejectDouble = new RejectFloatingPointSerializer<>(Double.class);
        var rejectPrimitiveDouble = new RejectFloatingPointSerializer<>(double.class);
        var rejectFloat = new RejectFloatingPointSerializer<>(Float.class);
        var rejectPrimitiveFloat = new RejectFloatingPointSerializer<>(float.class);
        module.addSerializer(Double.class, rejectDouble);
        module.addSerializer(double.class, rejectPrimitiveDouble);
        module.addSerializer(Float.class, rejectFloat);
        module.addSerializer(float.class, rejectPrimitiveFloat);
        module.addSerializer(BigDecimal.class, new IntegralPreservingBigDecimalSerializer());
        module.addSerializer(Delivery.class, new DeliverySerializer());
        module.addDeserializer(Instant.class, new StrictInstantDeserializer());
        module.addDeserializer(Delivery.class, new DeliveryDeserializer(snapshotMode));

        module.setSerializerModifier(new StrictSerializerModifier());
        module.setDeserializerModifier(new StrictDeserializerModifier(snapshotMode));
        return module;
    }

    private static String writeJson(ObjectMapper mapper, Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (BusinessException ex) {
            throw ex;
        } catch (JsonProcessingException ex) {
            BusinessException direct = findBusinessException(ex);
            if (direct != null) {
                throw direct;
            }
            StreamConstraintsException constraint = findStreamConstraint(ex);
            if (constraint != null) {
                throw mapStreamConstraintError(constraint);
            }
            throw new IllegalStateException(ex);
        }
    }

    private static void writeJsonTo(ObjectWriter writer, Object value, OutputStream out) throws IOException {
        try {
            writer.writeValue(out, value);
        } catch (BusinessException ex) {
            throw ex;
        } catch (JsonProcessingException ex) {
            BusinessException direct = findBusinessException(ex);
            if (direct != null) {
                throw direct;
            }
            StreamConstraintsException constraint = findStreamConstraint(ex);
            if (constraint != null) {
                throw mapStreamConstraintError(constraint);
            }
            throw new IllegalStateException(ex);
        }
    }

    private static Object toJavaValue(JsonNode node) {
        if (node.isNull()) {
            return null;
        }
        if (node.isObject()) {
            var map = new LinkedHashMap<String, Object>();
            for (var entry : node.properties()) {
                map.put(entry.getKey(), toJavaValue(entry.getValue()));
            }
            return map;
        }
        if (node.isArray()) {
            if (node.size() > MAX_ARRAY_SIZE + 1) {
                throw new BusinessException(CodecErrorCode.JSON_ARRAY_LIMIT);
            }
            var list = new ArrayList<Object>(node.size());
            for (JsonNode item : node) {
                list.add(toJavaValue(item));
            }
            return list;
        }
        if (node.isTextual()) {
            return node.textValue();
        }
        if (node.isNumber()) {
            return node.decimalValue();
        }
        if (node.isBoolean()) {
            return node.booleanValue();
        }
        throw new BusinessException(CodecErrorCode.INVALID_JSON);
    }

    private static BusinessException mapReadError(JsonProcessingException ex, Class<?> requestedType) {
        BusinessException direct = findBusinessException(ex);
        if (direct != null) {
            return direct;
        }
        StreamConstraintsException constraint = findStreamConstraint(ex);
        if (constraint != null) {
            return mapStreamConstraintError(constraint);
        }
        if (ex instanceof UnrecognizedPropertyException upe) {
            return unknownFieldException(upe.getPropertyName());
        }
        if (ex instanceof ValueInstantiationException vie) {
            if (vie.getCause() instanceof RuntimeException
                    && vie.getType() != null
                    && vie.getType().getRawClass().isRecord()) {
                return new BusinessException("INVALID_RECORD_" + vie.getType().getRawClass().getSimpleName());
            }
        }
        if (ex instanceof InputCoercionException ice) {
            return mapTypeMismatch(ice.getTargetType(), ice.getOriginalMessage(), requestedType);
        }
        if (ex instanceof MismatchedInputException mie) {
            String message = mie.getOriginalMessage();
            if (message != null && message.contains("No content to map due to end-of-input")) {
                return new BusinessException(CodecErrorCode.INVALID_JSON);
            }
            if (message != null
                    && (message.contains("FAIL_ON_NULL_FOR_PRIMITIVES")
                            || message.contains("Cannot map `null` into type"))) {
                return new BusinessException(CodecErrorCode.JSON_REQUIRED_PRIMITIVE);
            }
            return mapTypeMismatch(mie.getTargetType(), message, requestedType);
        }
        String message = ex.getOriginalMessage();
        if (message != null && message.startsWith("Duplicate field")) {
            return new BusinessException(CodecErrorCode.DUPLICATE_JSON_FIELD);
        }
        return new BusinessException(CodecErrorCode.INVALID_JSON);
    }

    private static BusinessException mapTypeMismatch(
            Class<?> targetType, String originalMessage, Class<?> requestedType) {
        Class<?> effective = targetType != null ? targetType : requestedType;
        if (effective == null) {
            return new BusinessException(CodecErrorCode.INVALID_JSON);
        }
        if (effective == String.class || effective.isEnum()) {
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_STRING);
        }
        if (effective == boolean.class || effective == Boolean.class) {
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_BOOLEAN);
        }
        if (effective == int.class
                || effective == Integer.class
                || effective == long.class
                || effective == Long.class
                || Number.class.isAssignableFrom(effective)) {
            return new BusinessException(CodecErrorCode.JSON_INTEGER_REQUIRED);
        }
        if (effective == Instant.class) {
            return new BusinessException(CommonErrorCode.INVALID_INSTANT);
        }
        if (Map.class.isAssignableFrom(effective)) {
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_MAP);
        }
        if (List.class.isAssignableFrom(effective) || Set.class.isAssignableFrom(effective)) {
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_LIST);
        }
        if (effective.isRecord() || effective == Delivery.class) {
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_OBJECT);
        }
        return new BusinessException(CodecErrorCode.INVALID_JSON);
    }

    private static BusinessException mapStreamConstraintError(StreamConstraintsException ex) {
        String message = ex.getOriginalMessage();
        if (message != null) {
            String lower = message.toLowerCase(Locale.ROOT);
            if (lower.contains("nesting depth")) {
                return new BusinessException(CodecErrorCode.JSON_TOO_DEEP);
            }
            if (lower.contains("number")) {
                return new BusinessException(CodecErrorCode.INVALID_JSON);
            }
            if (lower.contains("length")) {
                return new BusinessException(CodecErrorCode.JSON_SIZE_LIMIT);
            }
        }
        return new BusinessException(CodecErrorCode.INVALID_JSON);
    }

    private static BusinessException findBusinessException(Throwable ex) {
        for (Throwable current = ex; current != null; current = current.getCause()) {
            if (current instanceof BusinessException biz) {
                return biz;
            }
        }
        return null;
    }

    private static StreamConstraintsException findStreamConstraint(Throwable ex) {
        for (Throwable current = ex; current != null; current = current.getCause()) {
            if (current instanceof StreamConstraintsException sce) {
                return sce;
            }
        }
        return null;
    }

    private static BusinessException rejectNullForJavaType(JavaType expectedType) {
        return rejectNullForClass(expectedType.getRawClass());
    }

    private static BusinessException rejectNullForClass(Class<?> targetClass) {
        if (targetClass.isPrimitive()) {
            return new BusinessException(CodecErrorCode.JSON_REQUIRED_PRIMITIVE);
        }
        if (List.class.isAssignableFrom(targetClass) || Set.class.isAssignableFrom(targetClass)) {
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_LIST);
        }
        if (Map.class.isAssignableFrom(targetClass)) {
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_MAP);
        }
        if (targetClass == String.class || targetClass.isEnum()) {
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_STRING);
        }
        if (targetClass == Boolean.class) {
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_BOOLEAN);
        }
        if (Number.class.isAssignableFrom(targetClass)) {
            return new BusinessException(CodecErrorCode.JSON_INTEGER_REQUIRED);
        }
        return new BusinessException(CodecErrorCode.JSON_EXPECTED_OBJECT);
    }

    private static BusinessException invalidEnumException(Class<?> targetClass) {
        Object[] constants = targetClass.getEnumConstants();
        if (constants != null && constants.length > 0 && constants[0] instanceof CodedEnum coded) {
            ErrorCode invalidError = coded.invalidError();
            if (invalidError != null) {
                return new BusinessException(invalidError);
            }
            return new BusinessException(coded.invalidCode());
        }
        return new BusinessException("INVALID_ENUM_" + targetClass.getSimpleName().toUpperCase(Locale.ROOT));
    }

    private static BusinessException unknownFieldException(String key) {
        if (key != null && !key.isEmpty() && key.length() <= 64 && key.matches("[A-Za-z0-9_.-]+")) {
            return new BusinessException("UNKNOWN_FIELD_" + key);
        }
        return new BusinessException(CodecErrorCode.UNKNOWN_FIELD);
    }

    private static boolean isAllowedEncodeClass(Class<?> cls) {
        return cls.isRecord()
                || cls == Delivery.class
                || cls.isEnum()
                || cls == String.class
                || cls == Character.class
                || cls == char.class
                || cls == Boolean.class
                || cls == boolean.class
                || cls == Instant.class
                || Number.class.isAssignableFrom(cls)
                || cls.isPrimitive()
                || Map.class.isAssignableFrom(cls)
                || Iterable.class.isAssignableFrom(cls);
    }

    private static boolean isSupportedDecodeClass(Class<?> cls) {
        return cls.isRecord()
                || cls == Delivery.class
                || cls.isEnum()
                || cls == Object.class
                || cls == String.class
                || cls == Boolean.class
                || cls == boolean.class
                || cls == Integer.class
                || cls == int.class
                || cls == Long.class
                || cls == long.class
                || cls == Instant.class
                || Map.class.isAssignableFrom(cls)
                || List.class.isAssignableFrom(cls)
                || Set.class.isAssignableFrom(cls);
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    private interface OmitNullFieldsMixIn {
    }

    private static final class RejectFloatingPointSerializer<T> extends StdSerializer<T> {
        private RejectFloatingPointSerializer(Class<T> type) {
            super(type);
        }

        @Override
        public void serialize(T value, JsonGenerator gen, SerializerProvider provider) {
            throw new BusinessException(CodecErrorCode.FLOATING_POINT_NOT_ALLOWED);
        }
    }

    private static final class IntegralPreservingBigDecimalSerializer extends StdSerializer<BigDecimal> {
        private IntegralPreservingBigDecimalSerializer() {
            super(BigDecimal.class);
        }

        @Override
        public void serialize(BigDecimal value, JsonGenerator gen, SerializerProvider provider) throws IOException {
            if (value.scale() <= 0) {
                gen.writeNumber(value.toBigIntegerExact());
            } else {
                gen.writeNumber(value);
            }
        }
    }

    private static final class StrictSerializerModifier extends BeanSerializerModifier {
        @Override
        public List<BeanPropertyWriter> changeProperties(
                SerializationConfig config,
                BeanDescription beanDesc,
                List<BeanPropertyWriter> beanProperties) {
            for (int i = 0; i < beanProperties.size(); i++) {
                BeanPropertyWriter writer = beanProperties.get(i);
                if (writer.getMember() != null && writer.getMember().hasAnnotation(OmitIfNull.class)) {
                    beanProperties.set(i, new OmitNullBeanPropertyWriter(writer));
                } else if (writer.getMember() != null && writer.getMember().hasAnnotation(OmitIfEmpty.class)) {
                    beanProperties.set(i, new OmitEmptyBeanPropertyWriter(writer));
                }
            }
            return beanProperties;
        }

        @Override
        public JsonSerializer<?> modifyMapSerializer(
                SerializationConfig config,
                MapType valueType,
                BeanDescription beanDesc,
                JsonSerializer<?> serializer) {
            return new StrictMapSerializer();
        }

        @Override
        public JsonSerializer<?> modifyCollectionSerializer(
                SerializationConfig config,
                CollectionType valueType,
                BeanDescription beanDesc,
                JsonSerializer<?> serializer) {
            if (Set.class.isAssignableFrom(valueType.getRawClass())) {
                return new StrictSetSerializer();
            }
            return serializer;
        }

        @Override
        public JsonSerializer<?> modifySerializer(
                SerializationConfig config, BeanDescription beanDesc, JsonSerializer<?> serializer) {
            if (!isAllowedEncodeClass(beanDesc.getBeanClass())) {
                return new RejectUnsupportedTypeSerializer();
            }
            return serializer;
        }
    }

    private static final class OmitNullBeanPropertyWriter extends BeanPropertyWriter {
        private OmitNullBeanPropertyWriter(BeanPropertyWriter base) {
            super(base);
        }

        @Override
        public void serializeAsField(Object bean, JsonGenerator gen, SerializerProvider prov) throws Exception {
            if (get(bean) == null) {
                return;
            }
            super.serializeAsField(bean, gen, prov);
        }
    }

    private static final class OmitEmptyBeanPropertyWriter extends BeanPropertyWriter {
        private OmitEmptyBeanPropertyWriter(BeanPropertyWriter base) {
            super(base);
        }

        @Override
        public void serializeAsField(Object bean, JsonGenerator gen, SerializerProvider prov) throws Exception {
            Object value = get(bean);
            if (value == null
                    || (value instanceof Collection<?> c && c.isEmpty())
                    || (value instanceof Map<?, ?> m && m.isEmpty())
                    || (value instanceof String s && s.isEmpty())) {
                return;
            }
            super.serializeAsField(bean, gen, prov);
        }
    }

    private static final class RejectUnsupportedTypeSerializer extends StdSerializer<Object> {
        private RejectUnsupportedTypeSerializer() {
            super(Object.class);
        }

        @Override
        public void serialize(Object value, JsonGenerator gen, SerializerProvider provider) {
            throw new BusinessException(CodecErrorCode.UNSUPPORTED_JSON_TYPE);
        }
    }

    private static final class StrictMapSerializer extends StdSerializer<Map<?, ?>> {
        private StrictMapSerializer() {
            super(Map.class, false);
        }

        @Override
        public void serialize(Map<?, ?> value, JsonGenerator gen, SerializerProvider provider) throws IOException {
            var sorted = new TreeMap<String, Object>();
            for (Map.Entry<?, ?> entry : value.entrySet()) {
                if (!(entry.getKey() instanceof String key)) {
                    throw new BusinessException(CodecErrorCode.JSON_MAP_KEY);
                }
                sorted.put(key, entry.getValue());
            }
            gen.writeStartObject(value, sorted.size());
            for (Map.Entry<String, Object> entry : sorted.entrySet()) {
                gen.writeFieldName(entry.getKey());
                provider.defaultSerializeValue(entry.getValue(), gen);
            }
            gen.writeEndObject();
        }
    }

    private static final class StrictSetSerializer extends StdSerializer<Set<?>> {
        private StrictSetSerializer() {
            super(Set.class, false);
        }

        @Override
        public void serialize(Set<?> value, JsonGenerator gen, SerializerProvider provider) throws IOException {
            gen.writeStartArray(value, value.size());
            if (value.size() <= 1) {
                for (Object item : value) {
                    provider.defaultSerializeValue(item, gen);
                }
            } else {
                ObjectMapper elementEncoder = gen.getCodec() instanceof ObjectMapper om ? om : DEFAULT_STRICT_MAPPER;
                record EncodedEntry(Object value, String canonicalJson) {}
                List<EncodedEntry> entries = new ArrayList<>(value.size());
                for (Object item : value) {
                    entries.add(new EncodedEntry(item, writeJson(elementEncoder, item)));
                }
                entries.sort(Comparator.comparing(EncodedEntry::canonicalJson));
                for (EncodedEntry entry : entries) {
                    provider.defaultSerializeValue(entry.value(), gen);
                }
            }
            gen.writeEndArray();
        }
    }

    private static final class StrictUnsupportedTypeDeserializers extends Deserializers.Base {
        @Override
        public JsonDeserializer<?> findBeanDeserializer(
                JavaType type, DeserializationConfig config, BeanDescription beanDesc) {
            Class<?> raw = type.getRawClass();
            if (type.hasGenericTypes() && !raw.isRecord()
                    && !Map.class.isAssignableFrom(raw)
                    && !List.class.isAssignableFrom(raw)
                    && !Set.class.isAssignableFrom(raw)) {
                return new RejectDeserializer(CodecErrorCode.UNSUPPORTED_GENERIC_TYPE);
            }
            if (!isSupportedDecodeClass(raw)) {
                return new RejectDeserializer(CodecErrorCode.UNSUPPORTED_JSON_TYPE);
            }
            return null;
        }
    }

    private static final class StrictDeserializerModifier extends BeanDeserializerModifier {
        private final boolean snapshotMode;

        private StrictDeserializerModifier(boolean snapshotMode) {
            this.snapshotMode = snapshotMode;
        }

        @Override
        public JsonDeserializer<?> modifyCollectionDeserializer(
                DeserializationConfig config,
                CollectionType type,
                BeanDescription beanDesc,
                JsonDeserializer<?> deserializer) {
            Class<?> raw = type.getRawClass();
            if (!List.class.isAssignableFrom(raw) && !Set.class.isAssignableFrom(raw)) {
                return new RejectDeserializer(CodecErrorCode.UNSUPPORTED_GENERIC_TYPE);
            }
            return new StrictCollectionDeserializer(type, snapshotMode, null);
        }

        @Override
        public JsonDeserializer<?> modifyReferenceDeserializer(
                DeserializationConfig config,
                ReferenceType type,
                BeanDescription beanDesc,
                JsonDeserializer<?> deserializer) {
            return new RejectDeserializer(CodecErrorCode.UNSUPPORTED_GENERIC_TYPE);
        }

        @Override
        public JsonDeserializer<?> modifyEnumDeserializer(
                DeserializationConfig config,
                JavaType type,
                BeanDescription beanDesc,
                JsonDeserializer<?> deserializer) {
            return new StrictEnumDeserializer(type.getRawClass());
        }

        @Override
        public JsonDeserializer<?> modifyDeserializer(
                DeserializationConfig config, BeanDescription beanDesc, JsonDeserializer<?> deserializer) {
            JavaType type = beanDesc.getType();
            Class<?> raw = type.getRawClass();
            if (type.hasGenericTypes() && !raw.isRecord()
                    && !Map.class.isAssignableFrom(raw)
                    && !List.class.isAssignableFrom(raw)
                    && !Set.class.isAssignableFrom(raw)) {
                return new RejectDeserializer(CodecErrorCode.UNSUPPORTED_GENERIC_TYPE);
            }
            if (!isSupportedDecodeClass(raw)) {
                return new RejectDeserializer(CodecErrorCode.UNSUPPORTED_JSON_TYPE);
            }
            if (!snapshotMode && raw.isRecord()) {
                List<String> orderedPropertyNames = new ArrayList<>();
                Set<String> primitiveProperties = new HashSet<>();
                if (deserializer instanceof BeanDeserializerBase bdb) {
                    SettableBeanProperty[] creatorProps = bdb.getValueInstantiator().getFromObjectArguments(config);
                    if (creatorProps != null && creatorProps.length > 0) {
                        for (SettableBeanProperty prop : creatorProps) {
                            orderedPropertyNames.add(prop.getName());
                            if (prop.getType().isPrimitive()) {
                                primitiveProperties.add(prop.getName());
                            }
                        }
                    }
                }
                if (orderedPropertyNames.isEmpty()) {
                    for (BeanPropertyDefinition prop : beanDesc.findProperties()) {
                        orderedPropertyNames.add(prop.getName());
                        if (prop.getPrimaryType().isPrimitive()) {
                            primitiveProperties.add(prop.getName());
                        }
                    }
                }
                Set<String> knownProperties = new HashSet<>(orderedPropertyNames);
                return new StrictRecordDeserializer(
                        deserializer, knownProperties, orderedPropertyNames, primitiveProperties);
            }
            return deserializer;
        }
    }

    private static final class StrictRecordDeserializer extends DelegatingDeserializer {
        private final Set<String> knownProperties;
        private final List<String> orderedPropertyNames;
        private final Set<String> primitiveProperties;

        private StrictRecordDeserializer(
                JsonDeserializer<?> delegate,
                Set<String> knownProperties,
                List<String> orderedPropertyNames,
                Set<String> primitiveProperties) {
            super(delegate);
            this.knownProperties = knownProperties;
            this.orderedPropertyNames = orderedPropertyNames;
            this.primitiveProperties = primitiveProperties;
        }

        @Override
        protected JsonDeserializer<?> newDelegatingInstance(JsonDeserializer<?> newDelegatee) {
            return new StrictRecordDeserializer(
                    newDelegatee, knownProperties, orderedPropertyNames, primitiveProperties);
        }

        @Override
        public Object deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            if (p.currentToken() != JsonToken.START_OBJECT) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_OBJECT);
            }
            JsonNode rawNode = ctxt.readTree(p);
            if (!(rawNode instanceof ObjectNode objectNode)) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_OBJECT);
            }
            var fieldNames = objectNode.fieldNames();
            while (fieldNames.hasNext()) {
                String fieldName = fieldNames.next();
                if (!knownProperties.contains(fieldName)) {
                    throw unknownFieldException(fieldName);
                }
            }
            ObjectNode orderedNode = ctxt.getNodeFactory().objectNode();
            for (String propName : orderedPropertyNames) {
                if (objectNode.has(propName)) {
                    orderedNode.set(propName, objectNode.get(propName));
                } else if (primitiveProperties.contains(propName)) {
                    orderedNode.putNull(propName);
                }
            }
            try (JsonParser treeParser = orderedNode.traverse(p.getCodec())) {
                treeParser.nextToken();
                return _delegatee.deserialize(treeParser, ctxt);
            }
        }
    }

    private static final class DeliverySerializer extends StdSerializer<Delivery> {
        private DeliverySerializer() {
            super(Delivery.class);
        }

        @Override
        public void serialize(Delivery value, JsonGenerator gen, SerializerProvider provider) throws IOException {
            gen.writeStartObject();
            gen.writeStringField("address", value.address());
            gen.writeStringField("method", value.method().name());
            gen.writeStringField("phone", value.phone());
            gen.writeStringField("pickupPointHours", value.pickupPointHours());
            gen.writeStringField("pickupPointId", value.pickupPointId());
            gen.writeStringField("pickupPointName", value.pickupPointName());
            gen.writeStringField("pickupPointPhone", value.pickupPointPhone());
            gen.writeStringField("receiver", value.receiver());
            gen.writeEndObject();
        }
    }

    private static final class DeliveryDeserializer extends StdDeserializer<Delivery> {
        private static final Set<String> KNOWN_FIELDS = Set.of(
                "method",
                "receiver",
                "phone",
                "address",
                "pickupPointId",
                "pickupPointName",
                "pickupPointPhone",
                "pickupPointHours");

        private final boolean snapshotMode;

        private DeliveryDeserializer(boolean snapshotMode) {
            super(Delivery.class);
            this.snapshotMode = snapshotMode;
        }

        @Override
        public Delivery deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            if (p.currentToken() != JsonToken.START_OBJECT) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_OBJECT);
            }
            JsonNode rawNode = ctxt.readTree(p);
            if (!(rawNode instanceof ObjectNode objectNode)) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_OBJECT);
            }
            if (!snapshotMode) {
                var fieldNames = objectNode.fieldNames();
                while (fieldNames.hasNext()) {
                    String fieldName = fieldNames.next();
                    if (!KNOWN_FIELDS.contains(fieldName)) {
                        throw unknownFieldException(fieldName);
                    }
                }
            }
            String methodRaw = readNullableString(objectNode, "method");
            DeliveryMethod method = methodRaw == null || methodRaw.strip().isEmpty()
                    ? null
                    : DeliveryMethod.parse(methodRaw.strip());
            return new Delivery(
                    method,
                    readNullableString(objectNode, "receiver"),
                    readNullableString(objectNode, "phone"),
                    readNullableString(objectNode, "address"),
                    readNullableString(objectNode, "pickupPointId"),
                    readNullableString(objectNode, "pickupPointName"),
                    readNullableString(objectNode, "pickupPointPhone"),
                    readNullableString(objectNode, "pickupPointHours"));
        }

        private static String readNullableString(ObjectNode objectNode, String field) {
            JsonNode node = objectNode.get(field);
            if (node == null || node.isNull()) {
                return null;
            }
            if (!node.isTextual()) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_STRING);
            }
            return node.textValue();
        }
    }

    private static final class RejectDeserializer extends StdDeserializer<Object> {
        private final CodecErrorCode errorCode;

        private RejectDeserializer(CodecErrorCode errorCode) {
            super(Object.class);
            this.errorCode = errorCode;
        }

        @Override
        public Object deserialize(JsonParser p, DeserializationContext ctxt) {
            throw new BusinessException(errorCode);
        }
    }

    private static final class StrictInstantDeserializer extends StdDeserializer<Instant> {
        private StrictInstantDeserializer() {
            super(Instant.class);
        }

        @Override
        public Instant deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            if (p.currentToken() != JsonToken.VALUE_STRING) {
                throw new BusinessException(CommonErrorCode.INVALID_INSTANT);
            }
            try {
                return Instant.parse(p.getText());
            } catch (DateTimeParseException ex) {
                throw new BusinessException(CommonErrorCode.INVALID_INSTANT);
            }
        }
    }

    private static final class StrictEnumDeserializer extends StdDeserializer<Object> {
        private final Class<?> enumClass;
        private final Map<String, Enum<?>> constantsByName;

        private StrictEnumDeserializer(Class<?> enumClass) {
            super(enumClass);
            this.enumClass = enumClass;
            Object[] constants = enumClass.getEnumConstants();
            var index = new HashMap<String, Enum<?>>();
            if (constants != null) {
                for (Object constant : constants) {
                    Enum<?> enumVal = (Enum<?>) constant;
                    index.put(enumVal.name(), enumVal);
                }
            }
            this.constantsByName = index;
        }

        @Override
        public Object deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            if (p.currentToken() != JsonToken.VALUE_STRING) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_STRING);
            }
            String normalized = p.getText().strip();
            if (normalized.isEmpty()) {
                return null;
            }
            Enum<?> matched = constantsByName.get(normalized);
            if (matched != null) {
                return matched;
            }
            throw invalidEnumException(enumClass);
        }
    }

    private static final class StrictEnumKeyDeserializers implements KeyDeserializers {
        @Override
        public KeyDeserializer findKeyDeserializer(
                JavaType type, DeserializationConfig config, BeanDescription beanDesc) {
            Class<?> raw = type.getRawClass();
            if (!raw.isEnum()) {
                return null;
            }
            var index = new HashMap<String, Enum<?>>();
            Object[] constants = raw.getEnumConstants();
            if (constants != null) {
                for (Object constant : constants) {
                    Enum<?> enumVal = (Enum<?>) constant;
                    index.put(enumVal.name(), enumVal);
                }
            }
            return new KeyDeserializer() {
                @Override
                public Object deserializeKey(String key, DeserializationContext ctxt) {
                    if (key == null) {
                        throw new BusinessException(CodecErrorCode.JSON_MAP_KEY);
                    }
                    String normalized = key.strip();
                    if (normalized.isEmpty()) {
                        return null;
                    }
                    Enum<?> matched = index.get(normalized);
                    if (matched != null) {
                        return matched;
                    }
                    throw invalidEnumException(raw);
                }
            };
        }
    }

    private static final class StrictCollectionDeserializer extends StdDeserializer<Collection<Object>>
            implements
                ContextualDeserializer {
        private final CollectionType collectionType;
        private final boolean snapshotMode;
        private final JsonDeserializer<?> elementDeserializer;

        private StrictCollectionDeserializer(
                CollectionType collectionType, boolean snapshotMode, JsonDeserializer<?> elementDeserializer) {
            super(collectionType);
            this.collectionType = collectionType;
            this.snapshotMode = snapshotMode;
            this.elementDeserializer = elementDeserializer;
        }

        @Override
        public JsonDeserializer<?> createContextual(DeserializationContext ctxt, BeanProperty property)
                throws JsonMappingException {
            JavaType elemType = collectionType.getContentType();
            JsonDeserializer<?> elemDeser = elemType != null
                    ? ctxt.findContextualValueDeserializer(elemType, property)
                    : null;
            return new StrictCollectionDeserializer(collectionType, snapshotMode, elemDeser);
        }

        @Override
        public Collection<Object> deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            if (p.currentToken() != JsonToken.START_ARRAY) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_LIST);
            }
            boolean isSet = Set.class.isAssignableFrom(collectionType.getRawClass());
            Collection<Object> result = isSet ? new LinkedHashSet<>() : new ArrayList<>();
            JavaType elemType = collectionType.getContentType();
            int count = 0;
            JsonToken token;
            while ((token = p.nextToken()) != JsonToken.END_ARRAY) {
                count++;
                if (count > MAX_ARRAY_SIZE + 1) {
                    throw new BusinessException(CodecErrorCode.JSON_ARRAY_LIMIT);
                }
                if (token == JsonToken.VALUE_NULL) {
                    if (!snapshotMode && elemType != null && elemType.getRawClass() != Object.class) {
                        throw rejectNullForJavaType(elemType);
                    }
                    result.add(null);
                    continue;
                }
                Object element;
                if (elemType != null && elemType.getRawClass() == Object.class) {
                    element = toJavaValue(ctxt.readTree(p));
                } else if (elementDeserializer != null) {
                    element = elementDeserializer.deserialize(p, ctxt);
                } else {
                    element = toJavaValue(ctxt.readTree(p));
                }
                if (!snapshotMode && element == null && elemType != null && elemType.isEnumType()) {
                    throw invalidEnumException(elemType.getRawClass());
                }
                boolean added = result.add(element);
                if (isSet && !added) {
                    throw new BusinessException(CodecErrorCode.DUPLICATE_SET_VALUE);
                }
            }
            return result;
        }
    }
}
