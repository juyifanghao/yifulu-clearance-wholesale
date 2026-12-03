package com.yifulu.market.types;

import java.util.Collections;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/** 全局受控错误码注册表；拒绝跨枚举重复定义同一字符串编码。 */
public final class ErrorCodeRegistry {
    private static final ConcurrentHashMap<String, ErrorCode> REGISTERED = new ConcurrentHashMap<>();

    private ErrorCodeRegistry() {
    }

    public static void register(ErrorCode... entries) {
        Objects.requireNonNull(entries, "entries");
        for (ErrorCode entry : entries) {
            Objects.requireNonNull(entry, "errorCode entry");
            String key = entry.code();
            if (key == null || key.isBlank()) {
                throw new IllegalArgumentException("ErrorCode must not be blank: " + entry);
            }
            ErrorCode existing = REGISTERED.putIfAbsent(key, entry);
            if (existing != null && existing != entry) {
                throw new IllegalStateException("Duplicate ErrorCode registration for " + key + ": "
                        + existing.getClass().getName() + " vs " + entry.getClass().getName());
            }
        }
    }

    public static Optional<ErrorCode> find(String code) {
        if (code == null || code.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(REGISTERED.get(code));
    }

    public static Map<String, ErrorCode> snapshot() {
        return Collections.unmodifiableMap(REGISTERED);
    }
}
