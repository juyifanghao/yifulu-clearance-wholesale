package com.yifulu.market.domain.shared;
public interface BlobPort {
    String store(String id, byte[] bytes);
    byte[] read(String key);
    default void deleteIfExists(String key) {
    }
    default boolean healthy() {
        return true;
    }
}
