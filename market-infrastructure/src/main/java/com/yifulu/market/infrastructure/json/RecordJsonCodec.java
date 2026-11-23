package com.yifulu.market.infrastructure.json;

import com.yifulu.market.types.*;
import java.lang.reflect.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;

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
    public String encode(Object value) {
        StringBuilder b = new StringBuilder();
        write(value, b, 0);
        return b.toString();
    }

    private void write(Object v, StringBuilder b, int depth) {
        if (depth > 64)
            throw new BusinessException("JSON_TOO_DEEP");
        if (v == null) {
            b.append("null");
            return;
        }
        if (v instanceof Enum<?> e) {
            quote(e.name(), b);
            return;
        }
        if (v instanceof String || v instanceof Character || v instanceof Instant) {
            quote(v.toString(), b);
            return;
        }
        if (v instanceof Boolean) {
            b.append(v);
            return;
        }
        if (v instanceof Number n) {
            if (n instanceof Double || n instanceof Float) {
                throw new BusinessException("FLOATING_POINT_NOT_ALLOWED");
            }
            b.append(n);
            return;
        }
        if (v instanceof Map<?, ?> map) {
            b.append('{');
            boolean first = true;
            var sorted = new TreeMap<String, Object>();
            map.forEach((k, x) -> {
                if (!(k instanceof String))
                    throw new BusinessException("JSON_MAP_KEY");
                sorted.put((String) k, x);
            });
            for (var e : sorted.entrySet()) {
                if (!first)
                    b.append(',');
                first = false;
                quote(e.getKey(), b);
                b.append(':');
                write(e.getValue(), b, depth + 1);
            }
            b.append('}');
            return;
        }
        if (v instanceof Iterable<?> values) {
            b.append('[');
            boolean first = true;
            List<Object> list = new ArrayList<>();
            values.forEach(list::add);
            if (v instanceof Set<?>)
                list.sort(Comparator.comparing(this::encode));
            for (Object x : list) {
                if (!first)
                    b.append(',');
                first = false;
                write(x, b, depth + 1);
            }
            b.append(']');
            return;
        }
        if (v.getClass().isRecord()) {
            var map = new TreeMap<String, Object>();
            try {
                for (var c : v.getClass().getRecordComponents()) {
                    map.put(c.getName(), c.getAccessor().invoke(v));
                }
            } catch (ReflectiveOperationException e) {
                throw new IllegalStateException(e);
            }
            write(map, b, depth + 1);
            return;
        }
        throw new BusinessException("UNSUPPORTED_JSON_TYPE");
    }

    private void quote(String s, StringBuilder b) {
        b.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> b.append("\\\"");
                case '\\' -> b.append("\\\\");
                case '\n' -> b.append("\\n");
                case '\r' -> b.append("\\r");
                case '\t' -> b.append("\\t");
                default -> {
                    if (c < 32 || Character.isSurrogate(c))
                        b.append(String.format("\\u%04x", (int) c));
                    else
                        b.append(c);
                }
            }
        }
        b.append('"');
    }

    @Override
    public Object parse(String json) {
        if (json == null || json.length() > 64_000_000)
            throw new BusinessException("JSON_SIZE_LIMIT");
        return new Parser(json).all();
    }

    @Override
    public <T> T decode(String json, Class<T> type) {
        return convert(parse(json), type);
    }

    @Override
    public <T> T convert(Object value, Class<T> type) {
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
                throw new BusinessException("JSON_REQUIRED_PRIMITIVE");
            }
            return null;
        }
        if (type instanceof ParameterizedType p) {
            Class<?> raw = (Class<?>) p.getRawType();
            Type[] args = p.getActualTypeArguments();
            if (raw == Map.class) {
                if (!(value instanceof Map<?, ?> m))
                    throw new BusinessException("JSON_EXPECTED_MAP");
                var out = new LinkedHashMap<>();
                m.forEach((k, v) -> out.put(convertType(k, args[0], snapshotMode),
                        convertType(v, args[1], snapshotMode)));
                return out;
            }
            if (raw == List.class || raw == Set.class) {
                if (!(value instanceof List<?> l))
                    throw new BusinessException("JSON_EXPECTED_LIST");
                Collection<Object> out = raw == Set.class ? new LinkedHashSet<>() : new ArrayList<>();
                l.forEach(x -> out.add(convertType(x, args[0], snapshotMode)));
                if (raw == Set.class && out.size() != l.size())
                    throw new BusinessException("DUPLICATE_SET_VALUE");
                return out;
            }
            throw new BusinessException("UNSUPPORTED_GENERIC_TYPE");
        }
        Class<?> c = (Class<?>) type;
        if (c == Object.class)
            return value;
        if (c == String.class) {
            if (!(value instanceof String))
                throw new BusinessException("JSON_EXPECTED_STRING");
            return value;
        }
        if (c.isEnum()) {
            if (!(value instanceof String rawEnum))
                throw new BusinessException("JSON_EXPECTED_STRING");
            String normalized = rawEnum.strip();
            if (normalized.isEmpty()) {
                return null;
            }
            Object[] constants = c.getEnumConstants();
            for (Object constant : constants) {
                if (((Enum<?>) constant).name().equals(normalized)) {
                    return constant;
                }
            }
            if (constants != null && constants.length > 0 && constants[0] instanceof CodedEnum coded) {
                throw new BusinessException(coded.invalidCode());
            }
            throw new BusinessException("INVALID_ENUM_" + c.getSimpleName().toUpperCase(Locale.ROOT));
        }
        if (c == boolean.class || c == Boolean.class) {
            if (!(value instanceof Boolean))
                throw new BusinessException("JSON_EXPECTED_BOOLEAN");
            return value;
        }
        if (c == long.class || c == Long.class || c == int.class || c == Integer.class) {
            try {
                var n = value instanceof Number ? new BigDecimal(value.toString()) : null;
                if (n == null)
                    throw new ArithmeticException();
                if (c == int.class || c == Integer.class)
                    return n.intValueExact();
                return n.longValueExact();
            } catch (ArithmeticException e) {
                throw new BusinessException("JSON_INTEGER_REQUIRED");
            }
        }
        if (c == Instant.class) {
            try {
                return Instant.parse((String) value);
            } catch (Exception e) {
                throw new BusinessException("INVALID_INSTANT");
            }
        }
        if (c.isRecord()) {
            if (!(value instanceof Map<?, ?> rawMap))
                throw new BusinessException("JSON_EXPECTED_OBJECT");
            var stringKeyed = new LinkedHashMap<String, Object>();
            rawMap.forEach((k, v) -> {
                if (!(k instanceof String sk))
                    throw new BusinessException("JSON_MAP_KEY");
                stringKeyed.put(sk, v);
            });
            Map<String, Object> m = upcasters.apply(c, stringKeyed);
            var components = c.getRecordComponents();
            Set<String> names = new HashSet<>();
            for (var rc : components)
                names.add(rc.getName());
            if (!snapshotMode) {
                for (String key : m.keySet()) {
                    if (!names.contains(key))
                        throw new BusinessException("UNKNOWN_FIELD_" + key);
                }
            }
            Object[] parameters = new Object[components.length];
            Class<?>[] signature = new Class<?>[components.length];
            for (int i = 0; i < components.length; i++) {
                var rc = components[i];
                signature[i] = rc.getType();
                boolean keyPresent = m.containsKey(rc.getName());
                Object rawField = m.get(rc.getName());
                if (!keyPresent && snapshotMode && signature[i].isPrimitive()) {
                    parameters[i] = defaultPrimitiveValue(signature[i]);
                } else {
                    parameters[i] = convertType(rawField, rc.getGenericType(), snapshotMode);
                }
            }
            try {
                return c.getDeclaredConstructor(signature).newInstance(parameters);
            } catch (InvocationTargetException e) {
                if (e.getCause() instanceof BusinessException ex)
                    throw ex;
                if (e.getCause() instanceof RuntimeException ex)
                    throw new BusinessException("INVALID_RECORD_" + c.getSimpleName());
                throw new IllegalStateException(e);
            } catch (ReflectiveOperationException e) {
                throw new IllegalStateException(e);
            }
        }
        throw new BusinessException("UNSUPPORTED_JSON_TYPE");
    }

    private static Object defaultPrimitiveValue(Class<?> primitiveType) {
        if (primitiveType == boolean.class)
            return Boolean.FALSE;
        if (primitiveType == int.class)
            return Integer.valueOf(0);
        if (primitiveType == long.class)
            return Long.valueOf(0L);
        throw new BusinessException("JSON_REQUIRED_PRIMITIVE");
    }

    private static final class Parser {
        final String s;
        int p;

        Parser(String s) {
            this.s = s;
        }

        Object all() {
            Object v = value(0);
            space();
            if (p != s.length())
                bad();
            return v;
        }

        void space() {
            while (p < s.length() && " \n\r\t".indexOf(s.charAt(p)) >= 0)
                p++;
        }

        void bad() {
            throw new BusinessException("INVALID_JSON");
        }

        Object value(int depth) {
            if (depth > 64)
                throw new BusinessException("JSON_TOO_DEEP");
            space();
            if (p >= s.length()) {
                bad();
                return null;
            }
            char c = s.charAt(p);
            if (c == '"')
                return string();
            if (c == '{') {
                p++;
                var m = new LinkedHashMap<String, Object>();
                space();
                if (take('}'))
                    return m;
                while (true) {
                    space();
                    if (p >= s.length() || s.charAt(p) != '"')
                        bad();
                    String key = string();
                    space();
                    if (!take(':'))
                        bad();
                    if (m.containsKey(key))
                        throw new BusinessException("DUPLICATE_JSON_FIELD");
                    m.put(key, value(depth + 1));
                    space();
                    if (take('}'))
                        return m;
                    if (!take(','))
                        bad();
                }
            }
            if (c == '[') {
                p++;
                var list = new ArrayList<>();
                space();
                if (take(']'))
                    return list;
                while (true) {
                    if (list.size() > 10000)
                        throw new BusinessException("JSON_ARRAY_LIMIT");
                    list.add(value(depth + 1));
                    space();
                    if (take(']'))
                        return list;
                    if (!take(','))
                        bad();
                }
            }
            if (s.startsWith("true", p)) {
                p += 4;
                return true;
            }
            if (s.startsWith("false", p)) {
                p += 5;
                return false;
            }
            if (s.startsWith("null", p)) {
                p += 4;
                return null;
            }
            int start = p;
            while (p < s.length() && "-+0123456789.eE".indexOf(s.charAt(p)) >= 0)
                p++;
            String n = s.substring(start, p);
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
            if (p < s.length() && s.charAt(p) == c) {
                p++;
                return true;
            }
            return false;
        }

        String string() {
            if (!take('"'))
                bad();
            StringBuilder b = new StringBuilder();
            while (p < s.length()) {
                char c = s.charAt(p++);
                if (c == '"')
                    return b.toString();
                if (c < 32)
                    bad();
                if (c == '\\') {
                    if (p >= s.length())
                        bad();
                    char e = s.charAt(p++);
                    switch (e) {
                        case '"', '\\', '/' -> b.append(e);
                        case 'b' -> b.append('\b');
                        case 'f' -> b.append('\f');
                        case 'n' -> b.append('\n');
                        case 'r' -> b.append('\r');
                        case 't' -> b.append('\t');
                        case 'u' -> {
                            if (p + 4 > s.length())
                                bad();
                            try {
                                b.append((char) Integer.parseInt(s.substring(p, p + 4), 16));
                            } catch (NumberFormatException x) {
                                bad();
                            }
                            p += 4;
                        }
                        default -> bad();
                    }
                } else
                    b.append(c);
            }
            bad();
            return null;
        }
    }
}
