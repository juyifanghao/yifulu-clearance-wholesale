package com.yifulu.market.app.spring;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.trigger.HealthProbe;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.Objects;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

/** Spring 生产运行期健康探测监控器（带 1 秒缓存防探针风暴，替代旧 {@code RuntimeWiring} 健康门面）。 */
public final class MarketHealthMonitor implements HealthProbe, AutoCloseable {
    private static final long HEALTH_PROBE_CACHE_NANOS = 1_000_000_000L;

    private final CatalogUnitOfWork uow;
    private final ObjectStorageAccessPort objectStorage;
    private final Object healthCacheLock = new Object();
    private final AtomicBoolean metricsBound = new AtomicBoolean(false);
    private final AtomicBoolean refreshInFlight = new AtomicBoolean(false);
    private final ExecutorService refreshExecutor = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "market-health-probe-refresh");
        thread.setDaemon(true);
        return thread;
    });
    private volatile boolean cacheInitialized = false;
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
        return !closed && cachedStorageHealthy;
    }

    @Override
    public boolean diskHealthy() {
        if (closed) {
            return false;
        }
        refreshHealthProbesIfStale();
        return !closed && cachedDiskHealthy;
    }

    @Override
    public boolean schedulerHealthy() {
        return !closed && schedulerHealthSupplier.getAsBoolean();
    }

    public void attachSchedulerHeartbeat(BooleanSupplier supplier) {
        this.schedulerHealthSupplier = supplier == null ? () -> true : supplier;
    }

    /** 将存储、磁盘与后台调度三项轻量级健康探测指标幂等注册到 Micrometer（采集路径非阻塞读取缓存并单飞异步刷新）。 */
    public void bindMetrics(MeterRegistry meterRegistry) {
        if (meterRegistry == null || !metricsBound.compareAndSet(false, true)) {
            return;
        }
        Gauge.builder("market.health.storage", this,
                monitor -> probeAsGauge(monitor, MarketHealthMonitor::storageHealthyForGauge))
                .description("Database/storage health probe status (1 = UP, 0 = DOWN)")
                .register(meterRegistry);
        Gauge.builder("market.health.disk", this,
                monitor -> probeAsGauge(monitor, MarketHealthMonitor::diskHealthyForGauge))
                .description("Object/disk storage health probe status (1 = UP, 0 = DOWN)")
                .register(meterRegistry);
        Gauge.builder("market.health.scheduler", this,
                monitor -> probeAsGauge(monitor, MarketHealthMonitor::schedulerHealthy))
                .description("Background scheduler heartbeat health status (1 = UP, 0 = DOWN)")
                .register(meterRegistry);
    }

    private boolean storageHealthyForGauge() {
        if (closed) {
            return false;
        }
        triggerAsyncRefreshIfStale();
        return !closed && cachedStorageHealthy;
    }

    private boolean diskHealthyForGauge() {
        if (closed) {
            return false;
        }
        triggerAsyncRefreshIfStale();
        return !closed && cachedDiskHealthy;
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

    private boolean isCacheFresh(long nowNanos) {
        return cacheInitialized && nowNanos - healthCachedAtNanos < HEALTH_PROBE_CACHE_NANOS;
    }

    private void triggerAsyncRefreshIfStale() {
        if (closed || isCacheFresh(System.nanoTime())) {
            return;
        }
        if (!refreshInFlight.compareAndSet(false, true)) {
            return;
        }
        try {
            refreshExecutor.execute(() -> {
                try {
                    if (!closed) {
                        refreshHealthProbesIfStale();
                    }
                } finally {
                    refreshInFlight.set(false);
                }
            });
        } catch (RejectedExecutionException ex) {
            refreshInFlight.set(false);
        }
    }

    private void refreshHealthProbesIfStale() {
        if (isCacheFresh(System.nanoTime())) {
            return;
        }
        synchronized (healthCacheLock) {
            if (closed || isCacheFresh(System.nanoTime())) {
                return;
            }
            boolean storageUp = !closed && safeProbe(uow::healthy);
            boolean diskUp = !closed && safeProbe(objectStorage::healthy);
            if (!closed) {
                cachedStorageHealthy = storageUp;
                cachedDiskHealthy = diskUp;
                healthCachedAtNanos = System.nanoTime();
                cacheInitialized = true;
            }
        }
    }

    @Override
    public void close() {
        closed = true;
        cachedStorageHealthy = false;
        cachedDiskHealthy = false;
        cacheInitialized = false;
        healthCachedAtNanos = 0L;
        refreshExecutor.shutdownNow();
        refreshInFlight.set(false);
    }
}
