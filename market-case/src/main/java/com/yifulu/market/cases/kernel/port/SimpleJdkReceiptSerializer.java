package com.yifulu.market.cases.kernel.port;

import com.yifulu.market.cases.kernel.port.CanonicalJsonParser.JsonArray;
import com.yifulu.market.cases.kernel.port.CanonicalJsonParser.JsonBoolean;
import com.yifulu.market.cases.kernel.port.CanonicalJsonParser.JsonNode;
import com.yifulu.market.cases.kernel.port.CanonicalJsonParser.JsonNull;
import com.yifulu.market.cases.kernel.port.CanonicalJsonParser.JsonNumber;
import com.yifulu.market.cases.kernel.port.CanonicalJsonParser.JsonObject;
import com.yifulu.market.cases.kernel.port.CanonicalJsonParser.JsonString;
import java.lang.reflect.Constructor;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * 纯 JDK 确定性回执编解码器（支持 Java Record、基础类型、枚举、BigDecimal、Instant、List/Set/Map/Optional）。
 *
 * <p>集合 {@link Set} 按规范化元素序输出、{@link Map} 按键字典序输出，确保跨次序列化结果完全确定。
 */
public final class SimpleJdkReceiptSerializer implements ReceiptSerializerPort {
    @Override
    public String serialize(Object value) {
        StringBuilder output = new StringBuilder();
        writeValue(value, output);
        return output.toString();
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T> T deserialize(String payload, Class<T> type) {
        Objects.requireNonNull(type, "type");
        JsonNode root = CanonicalJsonParser.parse(payload);
        return (T) bindNode(root, type);
    }

    private void writeValue(Object value, StringBuilder output) {
        if (value == null) {
            output.append("null");
            return;
        }
        if (value instanceof Optional<?> optionalValue) {
            writeValue(optionalValue.orElse(null), output);
            return;
        }
        if (value instanceof String text) {
            writeQuotedString(text, output);
            return;
        }
        if (value instanceof Boolean || value instanceof Integer || value instanceof Long
                || value instanceof Short || value instanceof Byte) {
            output.append(value);
            return;
        }
        if (value instanceof BigDecimal decimalValue) {
            output.append(decimalValue.toPlainString());
            return;
        }
        if (value instanceof Enum<?> enumValue) {
            writeQuotedString(enumValue.name(), output);
            return;
        }
        if (value instanceof Instant || value instanceof LocalDate || value instanceof UUID) {
            writeQuotedString(value.toString(), output);
            return;
        }
        writeStructuredValue(value, output);
    }

    private void writeStructuredValue(Object value, StringBuilder output) {
        if (value instanceof Set<?> setValues) {
            writeSortedSet(setValues, output);
            return;
        }
        if (value instanceof Collection<?> items) {
            writeCollection(items, output);
            return;
        }
        if (value instanceof Map<?, ?> entries) {
            writeSortedMap(entries, output);
            return;
        }
        if (value.getClass().isRecord()) {
            writeRecord(value, output);
            return;
        }
        throw new IllegalArgumentException("不支持的回执序列化类型: " + value.getClass().getName());
    }

    private void writeSortedSet(Set<?> setValues, StringBuilder output) {
        List<String> encodedItems = new ArrayList<>(setValues.size());
        for (Object item : setValues) {
            encodedItems.add(serialize(item));
        }
        encodedItems.sort(Comparator.naturalOrder());
        output.append('[');
        for (int index = 0; index < encodedItems.size(); index++) {
            if (index > 0) {
                output.append(',');
            }
            output.append(encodedItems.get(index));
        }
        output.append(']');
    }

    private void writeCollection(Collection<?> items, StringBuilder output) {
        output.append('[');
        int index = 0;
        for (Object item : items) {
            if (index > 0) {
                output.append(',');
            }
            writeValue(item, output);
            index++;
        }
        output.append(']');
    }

    private void writeSortedMap(Map<?, ?> entries, StringBuilder output) {
        record EncodedEntry(String key, String encodedValue) {}
        List<EncodedEntry> encodedEntries = new ArrayList<>(entries.size());
        for (Map.Entry<?, ?> entry : entries.entrySet()) {
            String keyText = entry.getKey() instanceof Enum<?> enumKey
                    ? enumKey.name()
                    : String.valueOf(entry.getKey());
            encodedEntries.add(new EncodedEntry(keyText, serialize(entry.getValue())));
        }
        encodedEntries.sort(Comparator.comparing(EncodedEntry::key));
        output.append('{');
        for (int index = 0; index < encodedEntries.size(); index++) {
            if (index > 0) {
                output.append(',');
            }
            EncodedEntry entry = encodedEntries.get(index);
            writeQuotedString(entry.key(), output);
            output.append(':').append(entry.encodedValue());
        }
        output.append('}');
    }

    private void writeRecord(Object recordValue, StringBuilder output) {
        RecordComponent[] components = recordValue.getClass().getRecordComponents();
        output.append('{');
        for (int index = 0; index < components.length; index++) {
            if (index > 0) {
                output.append(',');
            }
            RecordComponent component = components[index];
            writeQuotedString(component.getName(), output);
            output.append(':');
            writeValue(readComponent(component, recordValue), output);
        }
        output.append('}');
    }

    private static Object readComponent(RecordComponent component, Object recordValue) {
        try {
            component.getAccessor().setAccessible(true);
            return component.getAccessor().invoke(recordValue);
        } catch (ReflectiveOperationException reflectionFailure) {
            throw new IllegalStateException("读取 Record 字段失败: " + component.getName(), reflectionFailure);
        }
    }

    private static void writeQuotedString(String text, StringBuilder output) {
        output.append('"');
        for (int index = 0; index < text.length(); index++) {
            appendEscapedChar(text.charAt(index), output);
        }
        output.append('"');
    }

    private static void appendEscapedChar(char current, StringBuilder output) {
        switch (current) {
            case '"' -> output.append("\\\"");
            case '\\' -> output.append("\\\\");
            case '\b' -> output.append("\\b");
            case '\f' -> output.append("\\f");
            case '\n' -> output.append("\\n");
            case '\r' -> output.append("\\r");
            case '\t' -> output.append("\\t");
            default -> {
                if (current < 0x20) {
                    output.append(String.format("\\u%04x", (int) current));
                } else {
                    output.append(current);
                }
            }
        }
    }

    private Object bindNode(JsonNode node, Type targetType) {
        if (node instanceof JsonNull) {
            return bindNull(targetType);
        }
        if (targetType instanceof ParameterizedType parameterizedType) {
            return bindParameterized(node, parameterizedType);
        }
        if (targetType instanceof Class<?> rawClass) {
            return bindRawClass(node, rawClass);
        }
        throw new IllegalArgumentException("不支持的目标反序列化类型: " + targetType.getTypeName());
    }

    private Object bindNull(Type targetType) {
        if (targetType instanceof ParameterizedType parameterizedType
                && parameterizedType.getRawType() == Optional.class) {
            return Optional.empty();
        }
        return null;
    }

    private Object bindParameterized(JsonNode node, ParameterizedType parameterizedType) {
        Type rawType = parameterizedType.getRawType();
        Type[] typeArguments = parameterizedType.getActualTypeArguments();
        if (rawType == Optional.class) {
            return Optional.ofNullable(bindNode(node, typeArguments[0]));
        }
        if (rawType == List.class) {
            return bindList(node, typeArguments[0]);
        }
        if (rawType == Set.class) {
            return new LinkedHashSet<>(bindList(node, typeArguments[0]));
        }
        if (rawType == Map.class) {
            return bindMap(node, typeArguments[0], typeArguments[1]);
        }
        throw new IllegalArgumentException("不支持的泛型反序列化类型: " + parameterizedType.getTypeName());
    }

    private List<Object> bindList(JsonNode node, Type elementType) {
        if (!(node instanceof JsonArray arrayNode)) {
            throw new IllegalArgumentException("期望 JSON 数组但实际为: " + node.getClass().getSimpleName());
        }
        List<Object> result = new ArrayList<>(arrayNode.elements().size());
        for (JsonNode element : arrayNode.elements()) {
            result.add(bindNode(element, elementType));
        }
        return result;
    }

    private Map<Object, Object> bindMap(JsonNode node, Type keyType, Type valueType) {
        if (!(node instanceof JsonObject objectNode)) {
            throw new IllegalArgumentException("期望 JSON 对象但实际为: " + node.getClass().getSimpleName());
        }
        Map<Object, Object> result = new LinkedHashMap<>();
        for (Map.Entry<String, JsonNode> entry : objectNode.fields().entrySet()) {
            Object parsedKey = bindKey(entry.getKey(), keyType);
            result.put(parsedKey, bindNode(entry.getValue(), valueType));
        }
        return result;
    }

    private Object bindKey(String rawKey, Type keyType) {
        if (keyType == String.class) {
            return rawKey;
        }
        if (!(keyType instanceof Class<?> rawClass)) {
            throw new IllegalArgumentException("不支持的 Map 键反序列化类型: " + keyType.getTypeName());
        }
        if (rawClass == Integer.class || rawClass == Long.class
                || rawClass == Short.class || rawClass == Byte.class
                || rawClass == BigDecimal.class) {
            return bindRawClass(new JsonNumber(rawKey), rawClass);
        }
        if (rawClass == Boolean.class) {
            return Boolean.valueOf(rawKey);
        }
        return bindRawClass(new JsonString(rawKey), rawClass);
    }

    private Object bindRawClass(JsonNode node, Class<?> rawClass) {
        if (rawClass == String.class) {
            return expectString(node);
        }
        if (rawClass == boolean.class || rawClass == Boolean.class) {
            return expectBoolean(node);
        }
        if (rawClass == int.class || rawClass == Integer.class) {
            return Integer.parseInt(expectNumber(node));
        }
        if (rawClass == long.class || rawClass == Long.class) {
            return Long.parseLong(expectNumber(node));
        }
        if (rawClass == short.class || rawClass == Short.class) {
            return Short.parseShort(expectNumber(node));
        }
        if (rawClass == byte.class || rawClass == Byte.class) {
            return Byte.parseByte(expectNumber(node));
        }
        if (rawClass == BigDecimal.class) {
            return new BigDecimal(expectNumber(node));
        }
        return bindSpecialOrRecord(node, rawClass);
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private Object bindSpecialOrRecord(JsonNode node, Class<?> rawClass) {
        if (rawClass == Instant.class) {
            return Instant.parse(expectString(node));
        }
        if (rawClass == LocalDate.class) {
            return LocalDate.parse(expectString(node));
        }
        if (rawClass == UUID.class) {
            return UUID.fromString(expectString(node));
        }
        if (rawClass.isEnum()) {
            return Enum.valueOf((Class<? extends Enum>) rawClass, expectString(node));
        }
        if (rawClass.isRecord()) {
            return bindRecord(node, rawClass);
        }
        throw new IllegalArgumentException("不支持的目标类反序列化: " + rawClass.getName());
    }

    private Object bindRecord(JsonNode node, Class<?> recordClass) {
        if (!(node instanceof JsonObject objectNode)) {
            throw new IllegalArgumentException("反序列化 Record 期望 JSON 对象: " + recordClass.getName());
        }
        RecordComponent[] components = recordClass.getRecordComponents();
        Class<?>[] paramTypes = new Class<?>[components.length];
        Object[] args = new Object[components.length];
        for (int index = 0; index < components.length; index++) {
            RecordComponent component = components[index];
            paramTypes[index] = component.getType();
            JsonNode fieldNode = objectNode.fields().getOrDefault(component.getName(), JsonNull.INSTANCE);
            args[index] = bindNode(fieldNode, component.getGenericType());
        }
        try {
            Constructor<?> canonicalConstructor = recordClass.getDeclaredConstructor(paramTypes);
            canonicalConstructor.setAccessible(true);
            return canonicalConstructor.newInstance(args);
        } catch (ReflectiveOperationException reflectionFailure) {
            throw new IllegalStateException("构造 Record 实例失败: " + recordClass.getName(), reflectionFailure);
        }
    }

    private static String expectString(JsonNode node) {
        if (node instanceof JsonString stringNode) {
            return stringNode.value();
        }
        throw new IllegalArgumentException("期望 JSON 字符串但实际为: " + node.getClass().getSimpleName());
    }

    private static boolean expectBoolean(JsonNode node) {
        if (node instanceof JsonBoolean booleanNode) {
            return booleanNode.value();
        }
        throw new IllegalArgumentException("期望 JSON 布尔值但实际为: " + node.getClass().getSimpleName());
    }

    private static String expectNumber(JsonNode node) {
        if (node instanceof JsonNumber numberNode) {
            return numberNode.rawText();
        }
        throw new IllegalArgumentException("期望 JSON 数值但实际为: " + node.getClass().getSimpleName());
    }
}
