package com.yifulu.market.app.spring;

import com.yifulu.market.app.MarketRuntimeConfig;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.trigger.ApiRateLimiters;
import java.time.Clock;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.EnumerablePropertySource;
import org.springframework.core.env.Environment;
import org.springframework.core.env.PropertySource;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

@Configuration
@EnableScheduling
@ComponentScan("com.yifulu.market.cases")
@Import({MarketDefaultPortsSelector.class, MarketAspectConfig.class})
public class MarketConfiguration {
    private static final List<String> KNOWN_ENV_KEYS = List.of(
            "LIVE_MODE", "STORE_BACKEND", "STORAGE_BACKEND", "PICKUP_SECRET",
            "PII_KEYS", "PII_ACTIVE_KEY_ID", "PII_BLIND_INDEX_KEY",
            "PII_ALLOW_PLAINTEXT_READ", "BACKUP_ENCRYPTION_KEY", "DATA_DIR", "DISK_MIN_FREE_BYTES",
            "JDBC_URL", "DB_USER", "DB_PASSWORD", "DB_POOL_MAX", "DB_POOL_MIN_IDLE", "DB_CONN_TIMEOUT_MS",
            "FLYWAY_ENABLED", "FLYWAY_LOCATIONS",
            "S3_ENDPOINT", "S3_REGION", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY",
            "S3_PUBLIC_BUCKET", "S3_PRIVATE_BUCKET", "S3_PUBLIC_CDN_BASE_URL",
            "S3_PUBLIC_BASE_URL", "CDN_PUBLIC_ORIGIN",
            "S3_WEBP_TRANSFORM_QUERY", "S3_PATH_STYLE_ACCESS",
            "S3_MAX_PRESIGN_TTL_SECONDS", "S3_MAX_OBJECT_BYTES",
            "ALLOWED_CATEGORIES", "ENABLED_SCENES", "ALLOWED_SELLER_TYPES", "PC_STOREFRONT_ENABLED",
            "BANK_TRANSFER_ENABLED", "BANK_ACCOUNT_NAME", "BANK_OPEN_BRANCH", "BANK_ACCOUNT_NO",
            "TEST_PAYMENTS_ENABLED",
            "FUNDS_APPROVAL_REF", "CATEGORY_APPROVAL_REF", "RESERVATION_MINUTES", "BANK_RESERVATION_TTL_MINUTES",
            "BANK_VOUCHER_UPLOAD_TTL_MINUTES",
            "BOOTSTRAP_ADMIN_LOGIN", "BOOTSTRAP_ADMIN_PASSWORD",
            "WECHAT_APP_ID", "WECHAT_APP_SECRET", "WECHAT_PAY_ENABLED", "WECHAT_PAY_SIMULATOR_ENABLED",
            "WECHAT_PAY_ACCOUNTS_FILE", "WECHAT_MCH_ID", "WECHAT_MERCHANT_SERIAL", "WECHAT_PRIVATE_KEY_FILE",
            "WECHAT_API_V3_KEY", "WX_MERCHANT_API_V3_KEY", "WECHAT_SHIPPING_UPLOAD_ENABLED",
            "WECHAT_SHIPPING_SIMULATOR_ENABLED",
            "LOGISTICS_TRACKING_PROVIDER", "LOGISTICS_TRACKING_ENDPOINT", "LOGISTICS_TRACKING_API_KEY",
            "WAYBILL_PROVIDER", "WAYBILL_ENDPOINT", "WAYBILL_API_KEY", "TRUSTED_PROXY_CIDRS");

    @Bean(destroyMethod = "close")
    MarketHealthMonitor marketHealthMonitor(CatalogUnitOfWork uow, ObjectStorageAccessPort objectStorage) {
        return new MarketHealthMonitor(uow, objectStorage);
    }

    @Bean
    ApiRateLimiters apiRateLimiters(Clock clock) {
        return new ApiRateLimiters(clock);
    }

    /**
     * 启动期极简收口接线：完成微信发货同步事件挂载与默认管理员引导，彻底替代已退役的 {@code MarketUseCaseConfig}。
     */
    @Bean
    SmartInitializingSingleton marketCaseStartupWiring(
            MarketEnvironment marketEnv,
            IdentityCases identityCases,
            EventJournal eventJournal,
            WechatShippingSyncCases wechatShippingSyncCases,
            ReliabilityJobs reliabilityJobs) {
        return () -> {
            eventJournal.attachWechatShipping(wechatShippingSyncCases);
            reliabilityJobs.attachWechatShipping(wechatShippingSyncCases);
            MarketRuntimeConfig.bootstrapIdentityAndRoles(marketEnv.env(), identityCases);
        };
    }

    /**
     * 按 PropertySources 优先级读取原始值，不对密钥或宿主无关环境变量执行 ${...} 占位符展开，
     * 防止含 ${...} 的高熵密码在解析失败时明文打印或被静默篡改。
     */
    static Map<String, String> resolveEnvironment(Environment springEnv) {
        var keys = new LinkedHashSet<String>(System.getenv().keySet());
        keys.addAll(KNOWN_ENV_KEYS);
        if (springEnv instanceof ConfigurableEnvironment ce) {
            for (PropertySource<?> ps : ce.getPropertySources()) {
                if (ps instanceof EnumerablePropertySource<?> eps) {
                    Collections.addAll(keys, eps.getPropertyNames());
                }
            }
        }
        var merged = new LinkedHashMap<String, String>();
        for (String key : keys) {
            String v = readRawProperty(springEnv, key);
            if (v == null) {
                v = System.getenv(key);
            }
            if (v != null) {
                merged.put(key, v);
            }
        }
        return merged;
    }

    private static String readRawProperty(Environment springEnv, String key) {
        if (springEnv instanceof ConfigurableEnvironment ce) {
            for (PropertySource<?> ps : ce.getPropertySources()) {
                Object raw = ps.getProperty(key);
                if (raw != null) {
                    return raw.toString();
                }
            }
            return null;
        }
        return springEnv != null ? springEnv.getProperty(key) : null;
    }

    @Bean
    JobRunner reliabilityJob(
            ReliabilityJobs jobs,
            ObjectProvider<WechatPaymentCases> wechatProvider,
            ObjectProvider<WechatShippingSyncCases> wechatShippingProvider,
            DiagnosticLogPort diagnosticLogPort,
            MarketHealthMonitor healthMonitor,
            @Value("${market.jobs.delay:30000}") long jobDelayMs) {
        var runner = new JobRunner(
                jobs,
                wechatProvider.getIfAvailable(),
                wechatShippingProvider.getIfAvailable(),
                diagnosticLogPort,
                jobDelayMs);
        healthMonitor.attachSchedulerHeartbeat(runner::healthy);
        return runner;
    }

    @Bean
    HealthIndicator marketStorage(MarketHealthMonitor healthMonitor) {
        return () -> healthMonitor.storageHealthy() ? Health.up().build() : Health.down().build();
    }

    @Bean
    HealthIndicator marketDisk(MarketHealthMonitor healthMonitor) {
        return () -> healthMonitor.diskHealthy() ? Health.up().build() : Health.down().build();
    }

    @Bean
    HealthIndicator marketScheduler(JobRunner jobRunner) {
        return () -> jobRunner.healthy() ? Health.up().build() : Health.down().build();
    }

    public static class JobRunner {
        private static final long MAX_SAFE_DELAY_MS = (Long.MAX_VALUE - 60_000L) / 3L;
        private final ReliabilityJobs jobs;
        private final WechatPaymentCases wechat;
        private final WechatShippingSyncCases wechatShipping;
        private final DiagnosticLogPort log;
        private final long maxStaleMs;
        private final AtomicLong lastHeartbeatMs = new AtomicLong(System.currentTimeMillis());

        public JobRunner(
                ReliabilityJobs jobs,
                WechatPaymentCases wechat,
                WechatShippingSyncCases wechatShipping,
                DiagnosticLogPort log,
                long jobDelayMs) {
            this.jobs = Objects.requireNonNull(jobs, "jobs");
            this.wechat = wechat;
            this.wechatShipping = wechatShipping;
            this.log = Objects.requireNonNull(log, "log");
            long clamped = Math.min(Math.max(1_000L, jobDelayMs), MAX_SAFE_DELAY_MS);
            this.maxStaleMs = Math.max(clamped * 3L + 60_000L, 120_000L);
        }

        public boolean healthy() {
            return (System.currentTimeMillis() - lastHeartbeatMs.get()) <= maxStaleMs;
        }

        void recordHeartbeatForTest(long epochMillis) {
            lastHeartbeatMs.set(epochMillis);
        }

        @Scheduled(fixedDelayString = "${market.jobs.delay:30000}")
        public void tick() {
            lastHeartbeatMs.set(System.currentTimeMillis());
            runIsolated("expire", jobs::expire);
            runIsolated("dispatch", jobs::dispatch);
            if (wechat != null && wechat.enabled()) {
                runIsolated("wechat.sweep", () -> {
                    var result = wechat.sweep();
                    if (result.get("failures") > 0 || result.getOrDefault("abnormalRefunds", 0) > 0) {
                        log.warn("job.wechat_reconcile.attention", new LinkedHashMap<>(result));
                    }
                });
            }
            if (wechatShipping != null) {
                runIsolated("wechatShipping.sweep", () -> {
                    var shipRes = wechatShipping.sweepScheduled();
                    if (shipRes.get("failed") > 0) {
                        log.warn("job.wechat_shipping.attention", new LinkedHashMap<>(shipRes));
                    }
                });
            }
        }

        private void runIsolated(String jobName, Runnable task) {
            try {
                JobProgress.run(task, () -> lastHeartbeatMs.set(System.currentTimeMillis()));
            } catch (LeaseLostException lost) {
                log.warn("job.scheduled_lease_lost", Map.of(
                        "job", jobName,
                        "lease", lost.leaseName(),
                        "holder", lost.holderToken()));
            } catch (RuntimeException error) {
                log.error("job.scheduled_failed", Map.of("job", jobName), error);
            } finally {
                lastHeartbeatMs.set(System.currentTimeMillis());
            }
        }
    }
}
