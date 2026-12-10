package com.yifulu.market.app.spring;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.trigger.HealthProbe;
import java.util.Objects;
import java.util.function.BooleanSupplier;

/** Spring 生产运行期健康探测监控器（带 1 秒缓存防探针风暴，替代旧 {@code RuntimeWiring} 健康门面）。 */
public final class MarketHealthMonitor implements HealthProbe, AutoCloseable {
    private static final long HEALTH_PROBE_CACHE_NANOS = 1_000_000_000L;

    private final CatalogUnitOfWork uow;
    private final ObjectStorageAccessPort objectStorage;
    private final Object healthCacheLock = new Object();
    private volatile long healthCachedAtNanos = 0L;
    private volatile boolean cachedStorageHealthy = true;
    private volatile boolean cachedDiskHealthy = true;
    private volatile boolean closed = false;
    private volatile BooleanSupplier schedulerHealthSupplier = () -> true;

    public MarketHealthMonitor(CatalogUnitOfWork uow, ObjectStorageAccessPort objectStorage) {
        this.uow = Objects.requireNonNull(uow, "uow");
        this.objectStorage = Objects.requireNonNull(objectStorage, "objectStorage");
    }

    @Override
    public boolean storageHealthy() {
        if (closed) {
            return false;
        }
        refreshHealthProbesIfStale();
        return cachedStorageHealthy;
    }

    @Override
    public boolean diskHealthy() {
        if (closed) {
            return false;
        }
        refreshHealthProbesIfStale();
        return cachedDiskHealthy;
    }

    @Override
    public boolean schedulerHealthy() {
        return !closed && schedulerHealthSupplier.getAsBoolean();
    }

    public void attachSchedulerHeartbeat(BooleanSupplier supplier) {
        this.schedulerHealthSupplier = supplier == null ? () -> true : supplier;
    }

    private void refreshHealthProbesIfStale() {
        long now = System.nanoTime();
        long last = healthCachedAtNanos;
        if (last != 0L && now - last < HEALTH_PROBE_CACHE_NANOS) {
            return;
        }
        synchronized (healthCacheLock) {
            now = System.nanoTime();
            if (healthCachedAtNanos != 0L && now - healthCachedAtNanos < HEALTH_PROBE_CACHE_NANOS) {
                return;
            }
            cachedStorageHealthy = !closed && uow.healthy();
            cachedDiskHealthy = !closed && objectStorage.healthy();
            healthCachedAtNanos = System.nanoTime();
        }
    }

    @Override
    public void close() {
        closed = true;
        synchronized (healthCacheLock) {
            cachedStorageHealthy = false;
            cachedDiskHealthy = false;
            healthCachedAtNanos = 0L;
        }
    }
}
