package com.yifulu.market.infrastructure.mybatis;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * 关系型 JSON 列编解码工具（面向 V1 透明基线中的 JSON 数组/对象列）。
 *
 * <p>仅用于受控持久化边界对确定结构字段（如 {@code categories_json}、{@code images_json}、
 * {@code tiers_json}、{@code specs_json}、{@code timeline_json}、{@code mismatches_json}）做确定性编解码。
 */
public final class MyBatisJson {
    private static final ObjectMapper MAPPER = JsonMapper.builder()
            .addModule(new JavaTimeModule())
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .disable(MapperFeature.AUTO_DETECT_IS_GETTERS)
            .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .build();

    private static final TypeReference<List<String>> STRING_LIST_TYPE = new TypeReference<>() {
    };
    private static final TypeReference<Map<String, String>> STRING_MAP_TYPE = new TypeReference<>() {
    };

    private MyBatisJson() {
    }

    public static String writeStringSet(Set<String> values) {
        if (values == null || values.isEmpty()) {
            return "[]";
        }
        return writeValue(List.copyOf(new TreeSet<>(values)));
    }

    public static Set<String> readStringSet(String json) {
        if (json == null || json.isBlank()) {
            return Set.of();
        }
        List<String> list = readValue(json, STRING_LIST_TYPE);
        return list.isEmpty() ? Set.of() : Collections.unmodifiableSet(new LinkedHashSet<>(list));
    }

    public static String writeStringList(List<String> values) {
        if (values == null || values.isEmpty()) {
            return "[]";
        }
        return writeValue(values);
    }

    public static List<String> readStringList(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        List<String> list = readValue(json, STRING_LIST_TYPE);
        return list.isEmpty() ? List.of() : List.copyOf(list);
    }

    public static String writeStringMap(Map<String, String> values) {
        if (values == null || values.isEmpty()) {
            return "{}";
        }
        return writeValue(new TreeMap<>(values));
    }

    public static Map<String, String> readStringMap(String json) {
        if (json == null || json.isBlank()) {
            return Map.of();
        }
        Map<String, String> map = readValue(json, STRING_MAP_TYPE);
        return map.isEmpty() ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(map));
    }

    public static String writeValue(Object value) {
        try {
            return MAPPER.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("JSON 列序列化失败", ex);
        }
    }

    public static <T> T readValue(String json, TypeReference<T> typeReference) {
        try {
            return MAPPER.readValue(json, typeReference);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("JSON 列反序列化失败", ex);
        }
    }
}
