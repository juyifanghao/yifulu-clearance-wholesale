package com.yifulu.market.app.spring;

import com.yifulu.market.cases.JobProgress;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.TrustedProxyResolver;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.EnumerablePropertySource;
import org.springframework.core.env.Environment;
import org.springframework.core.env.PropertySource;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

@Configuration
@EnableScheduling
public class MarketConfiguration {
    private static final List<String> KNOWN_ENV_KEYS = List.of(
            "LIVE_MODE", "STORE_BACKEND", "STORAGE_BACKEND", "PICKUP_SECRET",
            "PII_KEYS", "PII_ACTIVE_KEY_ID", "PII_BLIND_INDEX_KEY",
            "PII_ALLOW_PLAINTEXT_READ", "BACKUP_ENCRYPTION_KEY", "DATA_DIR", "DISK_MIN_FREE_BYTES",
            "JDBC_URL", "DB_USER", "DB_PASSWORD", "DB_POOL_MAX", "DB_POOL_MIN_IDLE", "DB_CONN_TIMEOUT_MS",
            "FLYWAY_ENABLED", "FLYWAY_LOCATIONS",
            "S3_ENDPOINT", "S3_REGION", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY",
            "S3_PUBLIC_BUCKET", "S3_PRIVATE_BUCKET", "S3_PUBLIC_CDN_BASE_URL",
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

    @Bean
    DiagnosticLogPort diagnosticLogPort() {
        return new Slf4jDiagnosticLogAdapter();
    }

    @Bean(destroyMethod = "close")
    RuntimeWiring runtime(Environment springEnv, ObjectProvider<WechatShippingPort> shippingPortOverride,
            ObjectProvider<CatalogUnitOfWork> uowOverrideProvider,
            DiagnosticLogPort diagnosticLogPort) {
        Map<String, String> env = resolveEnvironment(springEnv);
        String backend = env.getOrDefault("STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2);
        boolean live = Boolean.parseBoolean(env.getOrDefault("LIVE_MODE", "false"));
        if (!RelationalEngineFactory.STORE_BACKEND_MYSQL_V2.equals(backend)) {
            throw new IllegalArgumentException(
                    "Unsupported STORE_BACKEND: " + backend + " (only mysql-v2 is supported)");
        }
        HikariDataSource pool = null;
        CatalogUnitOfWork uowOverride = uowOverrideProvider.getIfAvailable();
        boolean ownsUow = (uowOverride == null);
        if (!ownsUow && live) {
            throw new IllegalStateException("Custom CatalogUnitOfWork override is forbidden when LIVE_MODE=true");
        }
        try {
            if (ownsUow) {
                pool = buildHikariPool(env);
                MarketFlywayMigrator.migrateIfEnabled(pool, env, diagnosticLogPort);
                uowOverride = RelationalEngineFactory.createUnitOfWork(pool, env);
            }
            BlobPort blobStoreOverride = RelationalEngineFactory.resolveBlobPort(env, live);
            return new RuntimeWiring(
                    env, pool, shippingPortOverride.getIfAvailable(), diagnosticLogPort, uowOverride,
                    blobStoreOverride);
        } catch (RuntimeException | Error ex) {
            if (ownsUow && uowOverride != null) {
                try {
                    uowOverride.close();
                } catch (RuntimeException closeEx) {
                    ex.addSuppressed(closeEx);
                }
            } else if (pool != null) {
                pool.close();
            }
            throw ex;
        }
    }

    private static HikariDataSource buildHikariPool(Map<String, String> env) {
        var cfg = new HikariConfig();
        cfg.setJdbcUrl(RelationalEngineFactory.ensureUtcJdbcUrl(required(env, "JDBC_URL")));
        cfg.setUsername(required(env, "DB_USER"));
        cfg.setPassword(required(env, "DB_PASSWORD"));
        cfg.setPoolName("yifulu-relational-v2-hikari");
        cfg.setMaximumPoolSize(Integer.parseInt(env.getOrDefault("DB_POOL_MAX", "20")));
        cfg.setMinimumIdle(Integer.parseInt(env.getOrDefault("DB_POOL_MIN_IDLE", "4")));
        cfg.setConnectionTimeout(Long.parseLong(env.getOrDefault("DB_CONN_TIMEOUT_MS", "5000")));
        return new HikariDataSource(cfg);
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
            if (v == null)
                v = System.getenv(key);
            if (v != null)
                merged.put(key, v);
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

    private static String required(Map<String, String> env, String key) {
        String v = env.get(key);
        if (v == null || v.isBlank())
            throw new IllegalArgumentException("Missing " + key);
        return v;
    }

    @Bean
    ApiRouter apiRouter(RuntimeWiring runtime) {
        return runtime.router;
    }

    @Bean
    TrustedProxyResolver trustedProxyResolver(RuntimeWiring runtime) {
        return runtime.proxyResolver;
    }

    @Bean
    JobRunner reliabilityJob(RuntimeWiring runtime, @Value("${market.jobs.delay:30000}") long jobDelayMs) {
        var runner = new JobRunner(runtime, jobDelayMs);
        runtime.attachSchedulerHeartbeat(runner::healthy);
        return runner;
    }

    @Bean
    HealthIndicator marketStorage(RuntimeWiring runtime) {
        return () -> runtime.storageHealthy() ? Health.up().build() : Health.down().build();
    }

    @Bean
    HealthIndicator marketDisk(RuntimeWiring runtime) {
        return () -> runtime.diskHealthy() ? Health.up().build() : Health.down().build();
    }

    @Bean
    HealthIndicator marketScheduler(JobRunner jobRunner) {
        return () -> jobRunner.healthy() ? Health.up().build() : Health.down().build();
    }

    public static class JobRunner {
        private static final long MAX_SAFE_DELAY_MS = (Long.MAX_VALUE - 60_000L) / 3L;
        private final RuntimeWiring runtime;
        private final long maxStaleMs;
        private final AtomicLong lastHeartbeatMs = new AtomicLong(System.currentTimeMillis());

        JobRunner(RuntimeWiring runtime, long jobDelayMs) {
            this.runtime = runtime;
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
            runIsolated("expire", runtime.jobs::expire);
            runIsolated("dispatch", runtime.jobs::dispatch);
            if (runtime.wechat != null) {
                runIsolated("wechat.sweep", () -> {
                    var result = runtime.wechat.sweep();
                    if (result.get("failures") > 0 || result.getOrDefault("abnormalRefunds", 0) > 0)
                        runtime.log.warn("job.wechat_reconcile.attention", new LinkedHashMap<>(result));
                });
            }
            if (runtime.wechatShipping != null) {
                runIsolated("wechatShipping.sweep", () -> {
                    var shipRes = runtime.wechatShipping.sweepScheduled();
                    if (shipRes.get("failed") > 0)
                        runtime.log.warn("job.wechat_shipping.attention", new LinkedHashMap<>(shipRes));
                });
            }
        }

        private void runIsolated(String jobName, Runnable task) {
            try {
                JobProgress.run(task, () -> lastHeartbeatMs.set(System.currentTimeMillis()));
            } catch (RuntimeException error) {
                runtime.log.error("job.scheduled_failed", Map.of("job", jobName), error);
            } finally {
                lastHeartbeatMs.set(System.currentTimeMillis());
            }
        }
    }
}
