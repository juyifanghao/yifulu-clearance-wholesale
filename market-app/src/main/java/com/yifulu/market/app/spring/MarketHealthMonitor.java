package com.yifulu.market.app.spring;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.trigger.HealthProbe;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.Objects;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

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

    /** 将存储、磁盘与后台调度三项轻量级健康探测指标注册到 Micrometer（复用 1 秒缓存防压垮探测后端）。 */
    public void bindMetrics(MeterRegistry meterRegistry) {
        if (meterRegistry == null) {
            return;
        }
        Gauge.builder("market.health.storage", this,
                monitor -> probeAsGauge(monitor, MarketHealthMonitor::storageHealthy))
                .description("Database/storage health probe status (1 = UP, 0 = DOWN)")
                .register(meterRegistry);
        Gauge.builder("market.health.disk", this, monitor -> probeAsGauge(monitor, MarketHealthMonitor::diskHealthy))
                .description("Object/disk storage health probe status (1 = UP, 0 = DOWN)")
                .register(meterRegistry);
        Gauge.builder("market.health.scheduler", this,
                monitor -> probeAsGauge(monitor, MarketHealthMonitor::schedulerHealthy))
                .description("Background scheduler heartbeat health status (1 = UP, 0 = DOWN)")
                .register(meterRegistry);
    }

    private static double probeAsGauge(MarketHealthMonitor monitor, Predicate<MarketHealthMonitor> probe) {
        try {
            return probe.test(monitor) ? 1.0 : 0.0;
        } catch (RuntimeException ex) {
            return 0.0;
        }
    }

    private static boolean safeProbe(BooleanSupplier probe) {
        try {
            return probe.getAsBoolean();
        } catch (RuntimeException ex) {
            return false;
        }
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
            cachedStorageHealthy = !closed && safeProbe(uow::healthy);
            cachedDiskHealthy = !closed && safeProbe(objectStorage::healthy);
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
