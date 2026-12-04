package com.yifulu.market.domain.aftersales.model.valobj;

import java.util.Optional;

/** 售后单时间线操作角色枚举（持久化保持既有大写字符串）。 */
public enum AfterSalesActorRole {
    BUYER, MERCHANT, PLATFORM, SYSTEM;

    public static Optional<AfterSalesActorRole> tryParse(String raw) {
        if (raw == null) {
            return Optional.empty();
        }
        for (AfterSalesActorRole role : values()) {
            if (role.name().equals(raw)) {
                return Optional.of(role);
            }
        }
        return Optional.empty();
    }

    public boolean isReviewer() {
        return this == MERCHANT || this == PLATFORM;
    }

    public boolean isPlatform() {
        return this == PLATFORM;
    }

    public static boolean isReviewer(String raw) {
        return tryParse(raw).filter(AfterSalesActorRole::isReviewer).isPresent();
    }

    public static boolean isPlatform(String raw) {
        return tryParse(raw).filter(AfterSalesActorRole::isPlatform).isPresent();
    }
}
