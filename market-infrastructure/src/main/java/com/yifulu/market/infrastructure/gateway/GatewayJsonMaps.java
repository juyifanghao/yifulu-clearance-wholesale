package com.yifulu.market.infrastructure.gateway;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.ErrorCode;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 外部 HTTP 网关 JSON 响应安全解析辅助器：阻断畸形 JSON（数组、纯文本、非法字段类型、非法时间格式）
 * 引起的未受控 ClassCastException 或 DateTimeParseException。
 */
public final class GatewayJsonMaps {
    private GatewayJsonMaps() {
    }

    public static Map<String, Object> parseObject(Codec codec, String rawBody, ErrorCode invalidCode) {
        if (rawBody == null || rawBody.isBlank()) {
            throw new BusinessException(invalidCode);
        }
        final Object decoded;
        try {
            decoded = codec.parse(rawBody);
        } catch (BusinessException codecEx) {
            throw new BusinessException(invalidCode);
        }
        return asObject(decoded, invalidCode);
    }

    public static Map<String, Object> asObject(Object candidate, ErrorCode invalidCode) {
        if (!(candidate instanceof Map<?, ?> rawMap)) {
            throw new BusinessException(invalidCode);
        }
        var out = new LinkedHashMap<String, Object>(rawMap.size());
        for (var entry : rawMap.entrySet()) {
            if (!(entry.getKey() instanceof String key)) {
                throw new BusinessException(invalidCode);
            }
            out.put(key, entry.getValue());
        }
        return Collections.unmodifiableMap(out);
    }

    public static String requiredString(Map<?, ?> payload, String key, ErrorCode invalidCode) {
        Object rawValue = payload.get(key);
        if (!(rawValue instanceof String text) || text.isBlank()) {
            throw new BusinessException(invalidCode);
        }
        return text;
    }

    public static String optionalString(Map<?, ?> payload, String key, String defaultValue, ErrorCode invalidCode) {
        Object rawValue = payload.get(key);
        if (rawValue == null) {
            return defaultValue;
        }
        if (!(rawValue instanceof String text)) {
            throw new BusinessException(invalidCode);
        }
        return text;
    }

    public static Instant parseInstant(Object rawValue, Instant defaultWhenNull, ErrorCode invalidCode) {
        if (rawValue == null) {
            if (defaultWhenNull != null) {
                return defaultWhenNull;
            }
            throw new BusinessException(invalidCode);
        }
        if (!(rawValue instanceof String timestamp) || timestamp.isBlank()) {
            throw new BusinessException(invalidCode);
        }
        String trimmed = timestamp.strip();
        try {
            return Instant.parse(trimmed);
        } catch (DateTimeParseException first) {
            try {
                return OffsetDateTime.parse(trimmed).toInstant();
            } catch (DateTimeParseException second) {
                throw new BusinessException(invalidCode);
            }
        }
    }
}
