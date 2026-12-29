package com.yifulu.market.app.spring;

import com.yifulu.market.app.MarketRuntimeConfig;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.LruRateLimiter;
import com.yifulu.market.trigger.job.SchedulerHeartbeat;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Clock;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import org.redisson.api.RedissonClient;
import org.redisson.api.redisnode.RedisNodes;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.SmartInitializingSingleton;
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

@Configuration
@EnableScheduling
@ComponentScan({"com.yifulu.market.cases", "com.yifulu.market.trigger.job"})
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
            "BANK_DUAL_CHECK_THRESHOLD_CENTS", "SITE_NOTICE",
            "TEST_PAYMENTS_ENABLED",
            "FUNDS_APPROVAL_REF", "CATEGORY_APPROVAL_REF", "RESERVATION_MINUTES", "BANK_RESERVATION_TTL_MINUTES",
            "BANK_VOUCHER_UPLOAD_TTL_MINUTES",
            "BOOTSTRAP_ADMIN_LOGIN", "BOOTSTRAP_ADMIN_PASSWORD",
            "WECHAT_APP_ID", "WECHAT_APP_SECRET", "WECHAT_PAY_ENABLED", "WECHAT_PAY_SIMULATOR_ENABLED",
            "WECHAT_PAY_ACCOUNTS_FILE", "WECHAT_MCH_ID", "WECHAT_MERCHANT_SERIAL", "WECHAT_PRIVATE_KEY_FILE",
            "WECHAT_API_V3_KEY", "WX_MERCHANT_API_V3_KEY", "WECHAT_SHIPPING_UPLOAD_ENABLED",
            "WECHAT_SHIPPING_SIMULATOR_ENABLED",
            "WECHAT_SUBSCRIBE_NOTIFY_ENABLED", "WECHAT_SUBSCRIBE_NOTIFY_SIMULATOR_ENABLED",
            "WECHAT_TPL_QUOTATION_ISSUED", "WECHAT_TPL_SHIPMENT_CREATED",
            "WECHAT_TPL_PICKUP_PREPARED", "WECHAT_TPL_AFTERSALES_RESULT",
            "LOGISTICS_TRACKING_PROVIDER", "LOGISTICS_TRACKING_ENDPOINT", "LOGISTICS_TRACKING_API_KEY",
            "WAYBILL_PROVIDER", "WAYBILL_ENDPOINT", "WAYBILL_API_KEY", "TRUSTED_PROXY_CIDRS");

    @Bean(destroyMethod = "close")
    MarketHealthMonitor marketHealthMonitor(CatalogUnitOfWork uow, ObjectStorageAccessPort objectStorage) {
        return new MarketHealthMonitor(uow, objectStorage);
    }

    @Bean
    ApiRateLimiters apiRateLimiters(
            Clock clock, ObjectProvider<LruRateLimiter.RateLimitBackend> rateLimitBackendProvider) {
        return new ApiRateLimiters(clock, rateLimitBackendProvider.getIfAvailable());
    }

    /**
     * 启动期极简收口接线：完成微信发货同步事件挂载、调度器心跳接入与默认管理员引导，彻底替代已退役的 {@code MarketUseCaseConfig}。
     */
    @Bean
    SmartInitializingSingleton marketCaseStartupWiring(
            MarketEnvironment marketEnv,
            IdentityCases identityCases,
            EventJournal eventJournal,
            WechatShippingSyncCases wechatShippingSyncCases,
            WechatSubscriptionNotifyPort wechatSubscriptionNotifyPort,
            ReliabilityJobs reliabilityJobs,
            MarketHealthMonitor healthMonitor,
            SchedulerHeartbeat schedulerHeartbeat,
            ObjectProvider<RedissonClient> redissonProvider,
            ObjectProvider<MeterRegistry> meterRegistryProvider) {
        return () -> {
            eventJournal.attachWechatShipping(wechatShippingSyncCases);
            eventJournal.attachWechatSubscriptionNotifier(wechatSubscriptionNotifyPort);
            reliabilityJobs.attachWechatShipping(wechatShippingSyncCases);
            healthMonitor.attachSchedulerHeartbeat(schedulerHeartbeat::healthy);
            healthMonitor.attachWechatShippingDeadCount(wechatShippingSyncCases::deadTransitionCount);
            redissonProvider.ifAvailable(client -> healthMonitor.attachRedisHealthProbe(
                    () -> client.getRedisNodes(RedisNodes.SINGLE).pingAll()));
            meterRegistryProvider.ifAvailable(healthMonitor::bindMetrics);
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
    HealthIndicator marketStorage(MarketHealthMonitor healthMonitor) {
        return () -> healthMonitor.storageHealthy() ? Health.up().build() : Health.down().build();
    }

    @Bean
    HealthIndicator marketDisk(MarketHealthMonitor healthMonitor) {
        return () -> healthMonitor.diskHealthy() ? Health.up().build() : Health.down().build();
    }

    @Bean
    HealthIndicator marketScheduler(SchedulerHeartbeat schedulerHeartbeat) {
        return () -> schedulerHeartbeat.healthy() ? Health.up().build() : Health.down().build();
    }

    @Bean
    HealthIndicator marketCache(MarketHealthMonitor healthMonitor) {
        return () -> {
            if (!healthMonitor.redisCacheEnabled()) {
                return Health.up().withDetail("mode", "disabled").build();
            }
            return Health.up()
                    .withDetail("mode", "redisson")
                    .withDetail("cacheState", healthMonitor.redisCacheHealthy() ? "UP" : "DEGRADED")
                    .build();
        };
    }
}
