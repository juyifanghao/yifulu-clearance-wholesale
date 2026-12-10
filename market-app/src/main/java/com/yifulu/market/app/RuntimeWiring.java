package com.yifulu.market.app;

import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.CaseRuntime;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.CommandKernel;
import com.yifulu.market.cases.EventJournal;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.LogisticsQueryCases;
import com.yifulu.market.cases.ReliabilityJobs;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.TrustedProxyResolver;
import java.util.Map;
import java.util.function.BooleanSupplier;
import javax.sql.DataSource;

/** 运行期组件持有者与健康探测门面：Spring 生产路径由独立 {@code @Bean} 注入，测试路径委托 {@link StandaloneRuntimeAssembler}。 */
public final class RuntimeWiring implements AutoCloseable {
    private static final long HEALTH_PROBE_CACHE_NANOS = 1_000_000_000L;

    public final CaseSupport support;
    public final IdentityCases identity;
    public final ApiRouter router;
    public final TrustedProxyResolver proxyResolver;
    public final ReliabilityJobs jobs;
    public final WechatPaymentCases wechat;
    public final WechatShippingSyncCases wechatShipping;
    public final LogisticsQueryCases logistics;
    public final DiagnosticLogPort log;
    private final CatalogUnitOfWork uow;
    private final String activePiiKeyId;
    private final BlobPort blobStore;
    private final WechatPayPort wechatPayPort;
    private final Object healthCacheLock = new Object();
    private volatile long healthCachedAtNanos = 0L;
    private volatile boolean cachedStorageHealthy = true;
    private volatile boolean cachedDiskHealthy = true;
    private volatile boolean closed = false;
    private volatile BooleanSupplier schedulerHealthSupplier = () -> true;

    public RuntimeWiring(
            CaseRuntime caseRuntime,
            ActorAuthorization actorAuthorization,
            EventJournal eventJournal,
            CommandKernel commandKernel,
            CatalogUnitOfWork uow,
            BlobPort blobStore,
            IdentityCases identity,
            ApiRouter router,
            TrustedProxyResolver proxyResolver,
            ReliabilityJobs jobs,
            WechatPaymentCases wechat,
            WechatShippingSyncCases wechatShipping,
            LogisticsQueryCases logistics,
            DiagnosticLogPort log) {
        this(caseRuntime, actorAuthorization, eventJournal, commandKernel, uow, blobStore, null,
                identity, router, proxyResolver, jobs, wechat, wechatShipping, logistics, log);
    }

    public RuntimeWiring(
            CaseRuntime caseRuntime,
            ActorAuthorization actorAuthorization,
            EventJournal eventJournal,
            CommandKernel commandKernel,
            CatalogUnitOfWork uow,
            BlobPort blobStore,
            WechatPayPort wechatPayPort,
            IdentityCases identity,
            ApiRouter router,
            TrustedProxyResolver proxyResolver,
            ReliabilityJobs jobs,
            WechatPaymentCases wechat,
            WechatShippingSyncCases wechatShipping,
            LogisticsQueryCases logistics,
            DiagnosticLogPort log) {
        this.uow = uow;
        this.activePiiKeyId = uow.activeEncryptionKeyId();
        this.blobStore = blobStore;
        this.wechatPayPort = wechatPayPort;
        this.support = new CaseSupport(caseRuntime, actorAuthorization, eventJournal, commandKernel);
        this.identity = identity;
        this.router = router;
        this.proxyResolver = proxyResolver;
        this.jobs = jobs;
        this.wechat = wechat;
        this.wechatShipping = wechatShipping;
        this.logistics = logistics;
        this.log = log;
        attachHealthProbe(router);
    }

    private RuntimeWiring(StandaloneRuntimeAssembler.Components c) {
        this(c.runtime(), c.authorization(), c.journal(), c.kernel(), c.uow(), c.blobStore(), c.wechatPayPort(),
                c.identity(), c.router(), c.proxyResolver(), c.jobs(), c.wechat(),
                c.wechatShipping(), c.logistics(), c.log());
    }

    public RuntimeWiring(Map<String, String> env) {
        this(env, null, null, null);
    }

    public RuntimeWiring(Map<String, String> env, DataSource mysqlPool) {
        this(env, mysqlPool, null, null);
    }

    public RuntimeWiring(Map<String, String> env, DataSource mysqlPool, WechatShippingPort shippingPortOverride) {
        this(env, mysqlPool, shippingPortOverride, null);
    }

    public RuntimeWiring(Map<String, String> env, DataSource mysqlPool, WechatShippingPort shippingPortOverride,
            DiagnosticLogPort logOverride) {
        this(env, mysqlPool, shippingPortOverride, logOverride, null, null);
    }

    public RuntimeWiring(Map<String, String> env, DataSource mysqlPool, WechatShippingPort shippingPortOverride,
            DiagnosticLogPort logOverride, CatalogUnitOfWork uowOverride, BlobPort blobStoreOverride) {
        this(StandaloneRuntimeAssembler.assemble(
                env, shippingPortOverride, logOverride, uowOverride, blobStoreOverride));
    }

    private void attachHealthProbe(ApiRouter apiRouter) {
        apiRouter.enableHealthProbe(healthProbe());
    }

    public CatalogUnitOfWork uow() {
        return uow;
    }

    public BlobPort blobStore() {
        return blobStore;
    }

    public WechatPayPort wechatPayPort() {
        return wechatPayPort;
    }

    public ApiRouter.HealthProbe healthProbe() {
        return new ApiRouter.HealthProbe() {
            @Override
            public boolean storageHealthy() {
                return RuntimeWiring.this.storageHealthy();
            }

            @Override
            public boolean diskHealthy() {
                return RuntimeWiring.this.diskHealthy();
            }

            @Override
            public boolean schedulerHealthy() {
                return RuntimeWiring.this.schedulerHealthy();
            }
        };
    }

    public boolean storageHealthy() {
        if (closed) {
            return false;
        }
        refreshHealthProbesIfStale();
        return cachedStorageHealthy;
    }

    public boolean diskHealthy() {
        if (closed) {
            return false;
        }
        refreshHealthProbesIfStale();
        return cachedDiskHealthy;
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
            cachedDiskHealthy = !closed && blobStore.healthy();
            healthCachedAtNanos = System.nanoTime();
        }
    }

    public boolean schedulerHealthy() {
        return schedulerHealthSupplier.getAsBoolean();
    }

    public void attachSchedulerHeartbeat(BooleanSupplier supplier) {
        this.schedulerHealthSupplier = supplier == null ? () -> true : supplier;
    }

    public int reencryptSensitiveAggregates(int batchLimit) {
        int updated = uow.reencryptSensitiveAggregates(batchLimit);
        log.info("security.pii.reencrypted",
                Map.of("batchLimit", batchLimit, "reencrypted", updated, "activeKeyId", activePiiKeyId));
        return updated;
    }

    public UnitOfWork.PiiEncryptionStatus piiEncryptionStatus() {
        return uow.piiEncryptionStatus();
    }

    static boolean wechatPaySimulatorEnabled(Map<String, String> env, boolean live) {
        return MarketRuntimeConfig.wechatPaySimulatorEnabled(env, live);
    }

    @Override
    public void close() {
        closed = true;
        synchronized (healthCacheLock) {
            cachedStorageHealthy = false;
            healthCachedAtNanos = 0L;
        }
        uow.close();
    }
}
