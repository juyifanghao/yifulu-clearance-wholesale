package com.yifulu.market.verification;

import java.lang.reflect.*;
import java.time.Instant;
import java.util.*;

/** Every command result must have a closed wire type, including collection elements and map values. */
final class CommandContractVerification {
    static void verifyType(Type type) {
        if (type instanceof ParameterizedType parameterized) {
            Type[] args = parameterized.getActualTypeArguments();
            if (parameterized.getRawType() == Map.class && args[0] == String.class) {
                verifyType(args[1]);
                return;
            }
            if (parameterized.getRawType() == List.class || parameterized.getRawType() == Set.class) {
                verifyType(args[0]);
                return;
            }
        }
        if (type instanceof Class<?> c) {
            if (Set.of(String.class, Instant.class, long.class, int.class, boolean.class,
                    Long.class, Integer.class, Boolean.class).contains(c)) {
                return;
            }
            if (c.isRecord() && c.getPackageName().equals("com.yifulu.market.api.dto")) {
                for (var component : c.getRecordComponents()) {
                    verifyType(component.getGenericType());
                }
                return;
            }
        }
        throw new AssertionError("Unpublished HTTP response type: " + type);
    }
}
