package com.yifulu.market.infrastructure.json;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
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
import java.math.BigDecimal;
import java.time.Instant;

/**
 * 无第三方依赖的严格边界编解码器。
 * - HTTP 传输边界（decode/convert）：拒绝重复字段、未知 DTO 字段、超深嵌套、非整数截断与非法枚举值。
 * - 持久化快照边界（decodeSnapshot/convertSnapshot）：执行 SnapshotUpcasters，容忍已废弃旧字段并为缺省新增原始字段提供零值兜底。
 */
public final class RecordJsonCodec implements Codec {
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

    @Override
    public <T> T decodeReceipt(String json, Class<T> type) {
        return convertSnapshot(SnapshotUpcasters.historicalReceipt(type, parse(json)), type);
    }

    @Override
    public String encode(Object value) {
        StringBuilder b = new StringBuilder();
        write(value, b, 0);
        return b.toString();
    }

    private void write(Object value, StringBuilder jsonOutput, int depth) {
        if (depth > 64)
            throw new BusinessException(CodecErrorCode.JSON_TOO_DEEP);
        if (value == null) {
            jsonOutput.append("null");
            return;
        }
        if (value instanceof Enum<?> e) {
            quote(e.name(), jsonOutput);
            return;
        }
        if (value instanceof String || value instanceof Character || value instanceof Instant) {
            quote(value.toString(), jsonOutput);
            return;
        }
        if (value instanceof Boolean) {
            jsonOutput.append(value);
            return;
        }
        if (value instanceof Number n) {
            if (n instanceof Double || n instanceof Float) {
                throw new BusinessException(CodecErrorCode.FLOATING_POINT_NOT_ALLOWED);
            }
            jsonOutput.append(n);
            return;
        }
        if (value instanceof Map<?, ?> map) {
            jsonOutput.append('{');
            boolean first = true;
            var sorted = new TreeMap<String, Object>();
            map.forEach((k, x) -> {
                if (!(k instanceof String))
                    throw new BusinessException(CodecErrorCode.JSON_MAP_KEY);
                sorted.put((String) k, x);
            });
            for (var e : sorted.entrySet()) {
                if (!first)
                    jsonOutput.append(',');
                first = false;
                quote(e.getKey(), jsonOutput);
                jsonOutput.append(':');
                write(e.getValue(), jsonOutput, depth + 1);
            }
            jsonOutput.append('}');
            return;
        }
        if (value instanceof Iterable<?> values) {
            jsonOutput.append('[');
            boolean first = true;
            List<Object> list = new ArrayList<>();
            values.forEach(list::add);
            if (value instanceof Set<?>)
                list.sort(Comparator.comparing(this::encode));
            for (Object x : list) {
                if (!first)
                    jsonOutput.append(',');
                first = false;
                write(x, jsonOutput, depth + 1);
            }
            jsonOutput.append(']');
            return;
        }
        if (value.getClass().isRecord()) {
            var map = new TreeMap<String, Object>();
            try {
                for (var c : value.getClass().getRecordComponents()) {
                    map.put(c.getName(), c.getAccessor().invoke(value));
                }
            } catch (ReflectiveOperationException e) {
                throw new IllegalStateException(e);
            }
            write(map, jsonOutput, depth + 1);
            return;
        }
        throw new BusinessException(CodecErrorCode.UNSUPPORTED_JSON_TYPE);
    }

    private void quote(String s, StringBuilder jsonOutput) {
        jsonOutput.append('"');
        for (int i = 0; i < s.length(); i++) {
            char character = s.charAt(i);
            switch (character) {
                case '"' -> jsonOutput.append("\\\"");
                case '\\' -> jsonOutput.append("\\\\");
                case '\n' -> jsonOutput.append("\\n");
                case '\r' -> jsonOutput.append("\\r");
                case '\t' -> jsonOutput.append("\\t");
                default -> {
                    if (character < 32 || Character.isSurrogate(character))
                        jsonOutput.append(String.format("\\u%04x", (int) character));
                    else
                        jsonOutput.append(character);
                }
            }
        }
        jsonOutput.append('"');
    }

    @Override
    public Object parse(String json) {
        if (json == null || json.length() > 64_000_000)
            throw new BusinessException(CodecErrorCode.JSON_SIZE_LIMIT);
        return new Parser(json).all();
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
                if (!(value instanceof Map<?, ?> m))
                    throw new BusinessException(CodecErrorCode.JSON_EXPECTED_MAP);
                var out = new LinkedHashMap<>();
                m.forEach((k, v) -> out.put(convertType(k, args[0], snapshotMode),
                        convertType(v, args[1], snapshotMode)));
                return out;
            }
            if (raw == List.class || raw == Set.class) {
                if (!(value instanceof List<?> rawElements))
                    throw new BusinessException(CodecErrorCode.JSON_EXPECTED_LIST);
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
                if (raw == Set.class && convertedElements.size() != rawElements.size())
                    throw new BusinessException(CodecErrorCode.DUPLICATE_SET_VALUE);
                return convertedElements;
            }
            throw new BusinessException(CodecErrorCode.UNSUPPORTED_GENERIC_TYPE);
        }
        Class<?> targetClass = (Class<?>) type;
        if (targetClass == Object.class)
            return value;
        if (targetClass == String.class) {
            if (!(value instanceof String))
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_STRING);
            return value;
        }
        if (targetClass.isEnum()) {
            if (!(value instanceof String rawEnum))
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_STRING);
            String normalized = rawEnum.strip();
            if (normalized.isEmpty()) {
                return null;
            }
            Object[] constants = targetClass.getEnumConstants();
            for (Object constant : constants) {
                if (((Enum<?>) constant).name().equals(normalized)) {
                    return constant;
                }
            }
            throw invalidEnumException(targetClass);
        }
        if (targetClass == boolean.class || targetClass == Boolean.class) {
            if (!(value instanceof Boolean))
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_BOOLEAN);
            return value;
        }
        if (targetClass == long.class || targetClass == Long.class || targetClass == int.class
                || targetClass == Integer.class) {
            try {
                var n = value instanceof Number ? new BigDecimal(value.toString()) : null;
                if (n == null)
                    throw new ArithmeticException();
                if (targetClass == int.class || targetClass == Integer.class)
                    return n.intValueExact();
                return n.longValueExact();
            } catch (ArithmeticException e) {
                throw new BusinessException(CodecErrorCode.JSON_INTEGER_REQUIRED);
            }
        }
        if (targetClass == Instant.class) {
            try {
                return Instant.parse((String) value);
            } catch (Exception e) {
                throw new BusinessException(CommonErrorCode.INVALID_INSTANT);
            }
        }
        if (targetClass.isRecord()) {
            if (!(value instanceof Map<?, ?> rawMap))
                throw new BusinessException(CodecErrorCode.JSON_EXPECTED_OBJECT);
            var stringKeyed = new LinkedHashMap<String, Object>();
            rawMap.forEach((k, v) -> {
                if (!(k instanceof String sk))
                    throw new BusinessException(CodecErrorCode.JSON_MAP_KEY);
                stringKeyed.put(sk, v);
            });
            Map<String, Object> upcastFields = upcasters.apply(targetClass, stringKeyed);
            var components = targetClass.getRecordComponents();
            Set<String> names = new HashSet<>();
            for (var rc : components)
                names.add(rc.getName());
            if (!snapshotMode) {
                for (String key : upcastFields.keySet()) {
                    if (!names.contains(key))
                        throw unknownFieldException(key);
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
            } catch (InvocationTargetException e) {
                if (e.getCause() instanceof BusinessException ex)
                    throw ex;
                if (e.getCause() instanceof RuntimeException ex)
                    throw new BusinessException("INVALID_RECORD_" + targetClass.getSimpleName());
                throw new IllegalStateException(e);
            } catch (ReflectiveOperationException e) {
                throw new IllegalStateException(e);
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
        if (primitiveType == boolean.class)
            return Boolean.FALSE;
        if (primitiveType == int.class)
            return Integer.valueOf(0);
        if (primitiveType == long.class)
            return Long.valueOf(0L);
        throw new BusinessException(CodecErrorCode.JSON_REQUIRED_PRIMITIVE);
    }

    private static final class Parser {
        final String jsonText;
        int offset;

        Parser(String s) {
            this.jsonText = s;
        }

        Object all() {
            Object v = value(0);
            space();
            if (offset != jsonText.length())
                bad();
            return v;
        }

        void space() {
            while (offset < jsonText.length() && " \n\r\t".indexOf(jsonText.charAt(offset)) >= 0)
                offset++;
        }

        void bad() {
            throw new BusinessException(CodecErrorCode.INVALID_JSON);
        }

        Object value(int depth) {
            if (depth > 64)
                throw new BusinessException(CodecErrorCode.JSON_TOO_DEEP);
            space();
            if (offset >= jsonText.length()) {
                bad();
                return null;
            }
            char leadingChar = jsonText.charAt(offset);
            if (leadingChar == '"')
                return string();
            if (leadingChar == '{') {
                offset++;
                var objectFields = new LinkedHashMap<String, Object>();
                space();
                if (take('}'))
                    return objectFields;
                while (true) {
                    space();
                    if (offset >= jsonText.length() || jsonText.charAt(offset) != '"')
                        bad();
                    String key = string();
                    space();
                    if (!take(':'))
                        bad();
                    if (objectFields.containsKey(key))
                        throw new BusinessException(CodecErrorCode.DUPLICATE_JSON_FIELD);
                    objectFields.put(key, value(depth + 1));
                    space();
                    if (take('}'))
                        return objectFields;
                    if (!take(','))
                        bad();
                }
            }
            if (leadingChar == '[') {
                offset++;
                var list = new ArrayList<>();
                space();
                if (take(']'))
                    return list;
                while (true) {
                    if (list.size() > 10000)
                        throw new BusinessException(CodecErrorCode.JSON_ARRAY_LIMIT);
                    list.add(value(depth + 1));
                    space();
                    if (take(']'))
                        return list;
                    if (!take(','))
                        bad();
                }
            }
            if (jsonText.startsWith("true", offset)) {
                offset += 4;
                return true;
            }
            if (jsonText.startsWith("false", offset)) {
                offset += 5;
                return false;
            }
            if (jsonText.startsWith("null", offset)) {
                offset += 4;
                return null;
            }
            int start = offset;
            while (offset < jsonText.length() && "-+0123456789.eE".indexOf(jsonText.charAt(offset)) >= 0)
                offset++;
            String n = jsonText.substring(start, offset);
            if (n.length() > 80 || !n.matches("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?"))
                bad();
            try {
                return new BigDecimal(n);
            } catch (NumberFormatException e) {
                bad();
                return null;
            }
        }

        boolean take(char c) {
            if (offset < jsonText.length() && jsonText.charAt(offset) == c) {
                offset++;
                return true;
            }
            return false;
        }

        String string() {
            if (!take('"'))
                bad();
            StringBuilder decodedString = new StringBuilder();
            while (offset < jsonText.length()) {
                char character = jsonText.charAt(offset++);
                if (character == '"')
                    return decodedString.toString();
                if (character < 32)
                    bad();
                if (character == '\\') {
                    if (offset >= jsonText.length())
                        bad();
                    char e = jsonText.charAt(offset++);
                    switch (e) {
                        case '"', '\\', '/' -> decodedString.append(e);
                        case 'b' -> decodedString.append('\b');
                        case 'f' -> decodedString.append('\f');
                        case 'n' -> decodedString.append('\n');
                        case 'r' -> decodedString.append('\r');
                        case 't' -> decodedString.append('\t');
                        case 'u' -> {
                            if (offset + 4 > jsonText.length())
                                bad();
                            try {
                                decodedString
                                        .append((char) Integer.parseInt(jsonText.substring(offset, offset + 4), 16));
                            } catch (NumberFormatException x) {
                                bad();
                            }
                            offset += 4;
                        }
                        default -> bad();
                    }
                } else
                    decodedString.append(character);
            }
            bad();
            return null;
        }
    }
}
