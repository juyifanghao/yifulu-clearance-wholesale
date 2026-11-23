package com.yifulu.market.types;
import java.util.*;
public final class Checks {
    private Checks() {
    }
    public static String text(String value, String field, int max) {
        BusinessException.require(value != null && !value.isBlank() && value.length() <= max, "INVALID_" + field);
        BusinessException.require(value.chars().noneMatch(c -> c == 0), "INVALID_" + field);
        return value.strip();
    }
    public static int qty(int value) {
        BusinessException.require(value > 0 && value <= 1_000_000, "INVALID_QUANTITY");
        return value;
    }
    public static long amount(long value) {
        BusinessException.require(value >= 0 && value <= 9_000_000_000_000L, "INVALID_AMOUNT");
        return value;
    }
    public static <T> T notNull(T value, String field) {
        BusinessException.require(value != null, "MISSING_" + field);
        return value;
    }
}
