package com.yifulu.market.types;

public final class Checks {
    private Checks() {
    }

    public static String text(String value, String field, int max) {
        BusinessException.require(value != null && !value.isBlank() && value.length() <= max, "INVALID_" + field);
        BusinessException.require(value.chars().noneMatch(c -> c == 0), "INVALID_" + field);
        return value.strip();
    }

    public static int qty(int value) {
        BusinessException.require(value > 0 && value <= 1_000_000, CommonErrorCode.INVALID_QUANTITY);
        return value;
    }

    public static int qty(Integer value) {
        BusinessException.require(value != null, CommonErrorCode.INVALID_QUANTITY);
        return qty(value.intValue());
    }

    public static long amount(long value) {
        BusinessException.require(value >= 0 && value <= 9_000_000_000_000L, CommonErrorCode.INVALID_AMOUNT);
        return value;
    }

    public static long addAmount(long left, long right) {
        try {
            return amount(Math.addExact(left, right));
        } catch (ArithmeticException ex) {
            throw new BusinessException(CommonErrorCode.INVALID_AMOUNT);
        }
    }

    public static long multiplyAmount(long unitCents, int quantity) {
        qty(quantity);
        try {
            return amount(Math.multiplyExact(unitCents, quantity));
        } catch (ArithmeticException ex) {
            throw new BusinessException(CommonErrorCode.INVALID_AMOUNT);
        }
    }

    public static <T> T notNull(T value, String field) {
        BusinessException.require(value != null, "MISSING_" + field);
        return value;
    }
}
