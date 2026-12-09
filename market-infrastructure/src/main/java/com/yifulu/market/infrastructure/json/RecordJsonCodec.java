package com.yifulu.market.infrastructure.json;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.core.StreamWriteConstraints;
import com.fasterxml.jackson.core.exc.StreamConstraintsException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

/**
 * 基于 Jackson ObjectMapper 的严格边界编解码器。
 * - HTTP 传输边界（decode/convert）：拒绝重复字段、未知 DTO 字段、超深嵌套、非整数截断与非法枚举值。
 * - 持久化快照边界（decodeSnapshot/convertSnapshot/decodeReceipt）：执行 SnapshotUpcasters，容忍已废弃旧字段并为缺省新增原始字段提供零值兜底。
 */
public final class RecordJsonCodec implements Codec {
    private static final int MAX_DEPTH = 64;
    private static final int MAX_JSON_LENGTH = 64_000_000;
    private static final int MAX_NUMBER_LENGTH = 80;
    private static final int MAX_ARRAY_SIZE = 10_000;

    private static final ObjectMapper MAPPER = buildObjectMapper();

    private final SnapshotUpcasters upcasters;

    public RecordJsonCodec() {
        this(SnapshotUpcasters.defaults());
    }

    public RecordJsonCodec(SnapshotUpcasters upcasters) {
        this.upcasters = Objects.requireNonNull(upcasters, "upcasters");
    }

    public RecordJsonCodec withUpcasters(SnapshotUpcasters nextUpcasters) {
        return new RecordJsonCodec(nextUpcasters);
    }

    private static ObjectMapper buildObjectMapper() {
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
        return JsonMapper.builder(factory)
                .addModule(new JavaTimeModule())
                .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
                .enable(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY)
                .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                .build();
    }

    @Override
    public <T> T decodeReceipt(String json, Class<T> type) {
        return convertSnapshot(parse(json), type);
    }

    @Override
    public String encode(Object value) {
        return writeJson(canonicalizeForEncode(value, 0));
    }

    private String writeJson(Object canonicalValue) {
        try {
            return MAPPER.writeValueAsString(canonicalValue);
        } catch (JsonProcessingException ex) {
            StreamConstraintsException constraint = findStreamConstraint(ex);
            if (constraint != null) {
                throw mapStreamConstraintError(constraint);
            }
            throw new IllegalStateException(ex);
        }
    }

    private static StreamConstraintsException findStreamConstraint(Throwable ex) {
        for (Throwable current = ex; current != null; current = current.getCause()) {
            if (current instanceof StreamConstraintsException sce) {
                return sce;
            }
        }
        return null;
    }

    private Object canonicalizeForEncode(Object value, int depth) {
        if (depth > MAX_DEPTH) {
            throw new BusinessException(CodecErrorCode.JSON_TOO_DEEP);
        }
        if (value == null || value instanceof Enum<?> || value instanceof String || value instanceof Character
                || value instanceof Instant || value instanceof Boolean) {
            return value;
        }
        if (value instanceof Number n) {
            if (n instanceof Double || n instanceof Float) {
                throw new BusinessException(CodecErrorCode.FLOATING_POINT_NOT_ALLOWED);
            }
            return n;
        }
        if (value instanceof Map<?, ?> map) {
            var sorted = new TreeMap<String, Object>();
            map.forEach((k, v) -> {
                if (!(k instanceof String key)) {
                    throw new BusinessException(CodecErrorCode.JSON_MAP_KEY);
                }
                sorted.put(key, canonicalizeForEncode(v, depth + 1));
            });
            return sorted;
        }
        if (value instanceof Iterable<?> values) {
            var list = new ArrayList<Object>();
            for (Object item : values) {
                list.add(canonicalizeForEncode(item, depth + 1));
            }
            if (value instanceof Set<?>) {
                list.sort(Comparator.comparing(this::writeJson));
            }
            return list;
        }
        if (value.getClass().isRecord()) {
            var fields = new TreeMap<String, Object>();
            try {
                for (var component : value.getClass().getRecordComponents()) {
                    fields.put(component.getName(),
                            canonicalizeForEncode(component.getAccessor().invoke(value), depth + 1));
                }
            } catch (ReflectiveOperationException ex) {
                throw new IllegalStateException(ex);
            }
            return fields;
        }
        throw new BusinessException(CodecErrorCode.UNSUPPORTED_JSON_TYPE);
    }

    @Override
    public Object parse(String json) {
        if (json == null || json.length() > MAX_JSON_LENGTH) {
            throw new BusinessException(CodecErrorCode.JSON_SIZE_LIMIT);
        }
        try {
            JsonNode root = MAPPER.readTree(json);
            if (root == null || root.isMissingNode()) {
                throw new BusinessException(CodecErrorCode.INVALID_JSON);
            }
            return toJavaValue(root);
        } catch (BusinessException ex) {
            throw ex;
        } catch (JsonProcessingException ex) {
            throw mapReadError(ex);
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

    private static BusinessException mapReadError(JsonProcessingException ex) {
        StreamConstraintsException constraint = findStreamConstraint(ex);
        if (constraint != null) {
            return mapStreamConstraintError(constraint);
        }
        String message = ex.getOriginalMessage();
        if (message != null && message.startsWith("Duplicate field")) {
            return new BusinessException(CodecErrorCode.DUPLICATE_JSON_FIELD);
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

    @Override
    public <T> T decode(String json, Class<T> type) {
        return convert(parse(json), type);
    }

    @Override
    public <T> T convert(Object value, Class<T> type) {
        if (value == null && type != Object.class) {
            throw rejectNullForType(type);
        }
        return castResult(convertType(value, type, false), type);
    }

    @Override
    public <T> T decodeSnapshot(String json, Class<T> type) {
        return convertSnapshot(parse(json), type);
    }

    @Override
    public <T> T convertSnapshot(Object value, Class<T> type) {
        return castResult(convertType(value, type, true), type);
    }

    @SuppressWarnings("unchecked")
    private static <T> T castResult(Object result, Class<T> type) {
        if (type.isPrimitive()) {
            return (T) result;
        }
        return type.cast(result);
    }

    private Object convertType(Object value, Type type, boolean snapshotMode) {
        if (value == null) {
            if (type instanceof Class<?> pc && pc.isPrimitive()) {
                throw new BusinessException(CodecErrorCode.JSON_REQUIRED_PRIMITIVE);
            }
            return null;
        }
        if (type instanceof ParameterizedType p) {
            Class<?> raw = (Class<?>) p.getRawType();
            Type[] args = p.getActualTypeArguments();
            if (raw == Map.class) {
                if (!(value instanceof Map<?, ?> m)) {
                    throw new BusinessException(CodecErrorCode.JSON_EXPECTED_MAP);
                }
                var out = new LinkedHashMap<>();
                m.forEach((k, v) -> out.put(convertType(k, args[0], snapshotMode),
                        convertType(v, args[1], snapshotMode)));
                return out;
            }
            if (raw == List.class || raw == Set.class) {
                if (!(value instanceof List<?> rawElements)) {
                    throw new BusinessException(CodecErrorCode.JSON_EXPECTED_LIST);
                }
                Collection<Object> convertedElements = raw == Set.class ? new LinkedHashSet<>() : new ArrayList<>();
                rawElements.forEach(rawItem -> {
                    if (!snapshotMode && rawItem == null && args[0] != Object.class) {
                        throw rejectNullForType(args[0]);
                    }
                    Object element = convertType(rawItem, args[0], snapshotMode);
                    if (!snapshotMode && element == null && args[0] instanceof Class<?> enumClass
                            && enumClass.isEnum()) {
                        throw invalidEnumException(enumClass);
                    }
                    convertedElements.add(element);
                });
                if (raw == Set.class && convertedElements.size() != rawElements.size()) {
                    throw new BusinessException(CodecErrorCode.DUPLICATE_SET_VALUE);
                }
                return convertedElements;
            }
            throw new BusinessException(CodecErrorCode.UNSUPPORTED_GENERIC_TYPE);
        }
        Class<?> targetClass = (Class<?>) type;
        if (targetClass == Object.class) {
            return value;
        }
        if (targetClass == String.class) {
            if (!(value instanceof String)) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_STRING);
            }
            return value;
        }
        if (targetClass.isEnum()) {
            if (!(value instanceof String rawEnum)) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_STRING);
            }
            String normalized = rawEnum.strip();
            if (normalized.isEmpty()) {
                return null;
            }
            for (Object constant : targetClass.getEnumConstants()) {
                if (((Enum<?>) constant).name().equals(normalized)) {
                    return constant;
                }
            }
            throw invalidEnumException(targetClass);
        }
        if (targetClass == boolean.class || targetClass == Boolean.class) {
            if (!(value instanceof Boolean)) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_BOOLEAN);
            }
            return value;
        }
        if (targetClass == long.class || targetClass == Long.class || targetClass == int.class
                || targetClass == Integer.class) {
            if (!(value instanceof Number)) {
                throw new BusinessException(CodecErrorCode.JSON_INTEGER_REQUIRED);
            }
            try {
                BigDecimal decimal = value instanceof BigDecimal bd ? bd : new BigDecimal(value.toString());
                if (targetClass == int.class || targetClass == Integer.class) {
                    return decimal.intValueExact();
                }
                return decimal.longValueExact();
            } catch (ArithmeticException | NumberFormatException ex) {
                throw new BusinessException(CodecErrorCode.JSON_INTEGER_REQUIRED);
            }
        }
        if (targetClass == Instant.class) {
            try {
                return Instant.parse((String) value);
            } catch (Exception ex) {
                throw new BusinessException(CommonErrorCode.INVALID_INSTANT);
            }
        }
        if (targetClass.isRecord()) {
            if (!(value instanceof Map<?, ?> rawMap)) {
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_OBJECT);
            }
            var stringKeyed = new LinkedHashMap<String, Object>();
            rawMap.forEach((k, v) -> {
                if (!(k instanceof String sk)) {
                    throw new BusinessException(CodecErrorCode.JSON_MAP_KEY);
                }
                stringKeyed.put(sk, v);
            });
            Map<String, Object> upcastFields = upcasters.apply(targetClass, stringKeyed);
            var components = targetClass.getRecordComponents();
            Set<String> names = new HashSet<>();
            for (var rc : components) {
                names.add(rc.getName());
            }
            if (!snapshotMode) {
                for (String key : upcastFields.keySet()) {
                    if (!names.contains(key)) {
                        throw unknownFieldException(key);
                    }
                }
            }
            Object[] parameters = new Object[components.length];
            Class<?>[] signature = new Class<?>[components.length];
            for (int componentIndex = 0; componentIndex < components.length; componentIndex++) {
                var rc = components[componentIndex];
                signature[componentIndex] = rc.getType();
                boolean keyPresent = upcastFields.containsKey(rc.getName());
                Object rawField = upcastFields.get(rc.getName());
                if (!keyPresent && snapshotMode && signature[componentIndex].isPrimitive()) {
                    parameters[componentIndex] = defaultPrimitiveValue(signature[componentIndex]);
                } else {
                    parameters[componentIndex] = convertType(rawField, rc.getGenericType(), snapshotMode);
                }
            }
            try {
                return targetClass.getDeclaredConstructor(signature).newInstance(parameters);
            } catch (InvocationTargetException ex) {
                if (ex.getCause() instanceof BusinessException biz) {
                    throw biz;
                }
                if (ex.getCause() instanceof RuntimeException) {
                    throw new BusinessException("INVALID_RECORD_" + targetClass.getSimpleName());
                }
                throw new IllegalStateException(ex);
            } catch (ReflectiveOperationException ex) {
                throw new IllegalStateException(ex);
            }
        }
        throw new BusinessException(CodecErrorCode.UNSUPPORTED_JSON_TYPE);
    }

    private static BusinessException rejectNullForType(Type expectedType) {
        if (expectedType instanceof ParameterizedType parameterized) {
            Class<?> raw = (Class<?>) parameterized.getRawType();
            if (List.class.isAssignableFrom(raw) || Set.class.isAssignableFrom(raw)) {
                return new BusinessException(CodecErrorCode.JSON_EXPECTED_LIST);
            }
            if (Map.class.isAssignableFrom(raw)) {
                return new BusinessException(CodecErrorCode.JSON_EXPECTED_MAP);
            }
            return new BusinessException(CodecErrorCode.JSON_EXPECTED_OBJECT);
        }
        if (expectedType instanceof Class<?> targetClass) {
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

    private static Object defaultPrimitiveValue(Class<?> primitiveType) {
        if (primitiveType == boolean.class) {
            return Boolean.FALSE;
        }
        if (primitiveType == int.class) {
            return Integer.valueOf(0);
        }
        if (primitiveType == long.class) {
            return Long.valueOf(0L);
        }
        throw new BusinessException(CodecErrorCode.JSON_REQUIRED_PRIMITIVE);
    }
}
