package com.yifulu.market.app;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.trigger.HealthProbe;
import com.yifulu.market.trigger.TrustedProxyResolver;
import java.util.Map;
import java.util.function.BooleanSupplier;
import javax.sql.DataSource;

/** 仅限测试夹具使用的运行期组件持有者：供 MySQL IT 与并发测试通过 {@code MockMvcApiDriver} 驱动原生 Spring MVC 控制器。 */
public final class RuntimeWiring implements AutoCloseable {
    private static final long HEALTH_PROBE_CACHE_NANOS = 1_000_000_000L;

    public final CaseSupport support;
    public final IdentityCases identity;
    public final TrustedProxyResolver proxyResolver;
    public final ReliabilityJobs jobs;
    public final WechatPaymentCases wechat;
    public final WechatShippingSyncCases wechatShipping;
    public final LogisticsQueryCases logistics;
    public final DiagnosticLogPort log;
    private final CatalogUnitOfWork uow;
    private final String activePiiKeyId;
    private final ObjectStorageAccessPort objectStorage;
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
            ObjectStorageAccessPort objectStorage,
            WechatPayPort wechatPayPort,
            IdentityCases identity,
            TrustedProxyResolver proxyResolver,
            ReliabilityJobs jobs,
            WechatPaymentCases wechat,
            WechatShippingSyncCases wechatShipping,
            LogisticsQueryCases logistics,
            DiagnosticLogPort log) {
        this.uow = uow;
        this.activePiiKeyId = uow.activeEncryptionKeyId();
        this.objectStorage = objectStorage;
        this.wechatPayPort = wechatPayPort;
        this.support = new CaseSupport(caseRuntime, actorAuthorization, eventJournal, commandKernel);
        this.identity = identity;
        this.proxyResolver = proxyResolver;
        this.jobs = jobs;
        this.wechat = wechat;
        this.wechatShipping = wechatShipping;
        this.logistics = logistics;
        this.log = log;
    }

    private RuntimeWiring(StandaloneRuntimeAssembler.Components c) {
        this(c.runtime(), c.authorization(), c.journal(), c.kernel(), c.uow(), c.objectStorage(), c.wechatPayPort(),
                c.identity(), c.proxyResolver(), c.jobs(), c.wechat(), c.wechatShipping(), c.logistics(), c.log());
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
            DiagnosticLogPort logOverride, CatalogUnitOfWork uowOverride,
            ObjectStorageAccessPort objectStorageOverride) {
        this(StandaloneRuntimeAssembler.assemble(
                env, shippingPortOverride, logOverride, uowOverride, objectStorageOverride));
    }

    public CatalogUnitOfWork uow() {
        return uow;
    }

    public ObjectStorageAccessPort objectStorage() {
        return objectStorage;
    }

    public WechatPayPort wechatPayPort() {
        return wechatPayPort;
    }

    public HealthProbe healthProbe() {
        return new HealthProbe() {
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
            cachedDiskHealthy = !closed && objectStorage.healthy();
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
