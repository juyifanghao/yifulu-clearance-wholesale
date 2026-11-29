package com.yifulu.market.domain.shared.adapter.port;
public interface BlobPort {
    String store(String id, byte[] bytes);
    byte[] read(String key);
    void deleteIfExists(String key);
    default boolean healthy() {
        return true;
    }
}
