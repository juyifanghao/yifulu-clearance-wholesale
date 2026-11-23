package com.yifulu.market.domain.shared;
/** 持久化版本不是行为调用次数；Repository 以 expectedVersion 比较并写入显式新版本。 */
public interface Aggregate {
    String id();
    long version();
    default String ownerId() {
        return "";
    }
    default String merchantId() {
        return "";
    }
    default String state() {
        return "";
    }
}
