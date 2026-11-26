package com.yifulu.market.app.spring;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.domain.fulfillment.WechatShippingPort;
import com.zaxxer.hikari.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.EnumerablePropertySource;
import org.springframework.core.env.Environment;
import org.springframework.core.env.PropertySource;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import javax.sql.DataSource;
import java.util.*;
@Configuration
@EnableScheduling
public class MarketConfiguration {
    private static final List<String> KNOWN_ENV_KEYS = List.of(
            "LIVE_MODE", "STORE_BACKEND", "PICKUP_SECRET", "DATA_DIR",
            "JDBC_URL", "DB_USER", "DB_PASSWORD", "DB_POOL_MAX", "DB_POOL_MIN_IDLE", "DB_CONN_TIMEOUT_MS",
            "ALLOWED_CATEGORIES", "BANK_TRANSFER_ENABLED", "TEST_PAYMENTS_ENABLED",
            "FUNDS_APPROVAL_REF", "CATEGORY_APPROVAL_REF", "RESERVATION_MINUTES", "BANK_RESERVATION_TTL_MINUTES",
            "BOOTSTRAP_ADMIN_LOGIN", "BOOTSTRAP_ADMIN_PASSWORD",
            "WECHAT_APP_ID", "WECHAT_APP_SECRET", "WECHAT_PAY_ENABLED", "WECHAT_PAY_SIMULATOR_ENABLED",
            "WECHAT_PAY_ACCOUNTS_FILE", "WECHAT_MCH_ID", "WECHAT_MERCHANT_SERIAL", "WECHAT_PRIVATE_KEY_FILE",
            "WECHAT_API_V3_KEY", "WX_MERCHANT_API_V3_KEY", "WECHAT_SHIPPING_UPLOAD_ENABLED",
            "WECHAT_SHIPPING_SIMULATOR_ENABLED",
            "LOGISTICS_TRACKING_PROVIDER", "LOGISTICS_TRACKING_ENDPOINT", "LOGISTICS_TRACKING_API_KEY",
            "WAYBILL_PROVIDER", "WAYBILL_ENDPOINT", "WAYBILL_API_KEY");
    @Bean(destroyMethod = "close")
    RuntimeWiring runtime(Environment springEnv, ObjectProvider<WechatShippingPort> shippingPortOverride) {
        Map<String, String> env = resolveEnvironment(springEnv);
        DataSource pool = null;
        if ("mysql".equals(env.getOrDefault("STORE_BACKEND", "file"))) {
            var cfg = new HikariConfig();
            cfg.setJdbcUrl(required(env, "JDBC_URL"));
            cfg.setUsername(required(env, "DB_USER"));
            cfg.setPassword(required(env, "DB_PASSWORD"));
            cfg.setPoolName("yifulu-clearance-wholesale-hikari");
            cfg.setMaximumPoolSize(Integer.parseInt(env.getOrDefault("DB_POOL_MAX", "20")));
            cfg.setMinimumIdle(Integer.parseInt(env.getOrDefault("DB_POOL_MIN_IDLE", "4")));
            cfg.setConnectionTimeout(Long.parseLong(env.getOrDefault("DB_CONN_TIMEOUT_MS", "5000")));
            pool = new HikariDataSource(cfg);
        }
        return new RuntimeWiring(env, pool, shippingPortOverride.getIfAvailable());
    }
    private static Map<String, String> resolveEnvironment(Environment springEnv) {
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
            String v = springEnv != null ? springEnv.getProperty(key) : null;
            if (v == null)
                v = System.getenv(key);
            if (v != null)
                merged.put(key, v);
        }
        return merged;
    }
    private static String required(Map<String, String> env, String key) {
        String v = env.get(key);
        if (v == null || v.isBlank())
            throw new IllegalArgumentException("Missing " + key);
        return v;
    }
    @Bean
    JobRunner reliabilityJob(RuntimeWiring runtime) {
        return new JobRunner(runtime);
    }
    public static class JobRunner {
        private final RuntimeWiring runtime;
        JobRunner(RuntimeWiring runtime) {
            this.runtime = runtime;
        }
        @Scheduled(fixedDelayString = "${market.jobs.delay:30000}")
        public void tick() {
            runIsolated("expire", runtime.jobs::expire);
            runIsolated("dispatch", runtime.jobs::dispatch);
            if (runtime.wechat != null) {
                runIsolated("wechat.sweep", () -> {
                    var result = runtime.wechat.sweep();
                    if (result.get("failures") > 0)
                        System.err.println("WeChat reconciliation requires attention: " + result);
                });
            }
            if (runtime.wechatShipping != null) {
                runIsolated("wechatShipping.sweep", () -> {
                    var shipRes = runtime.wechatShipping.sweep();
                    if (shipRes.get("failed") > 0)
                        System.err.println("WeChat shipping sync requires attention: " + shipRes);
                });
            }
        }
        private static void runIsolated(String jobName, Runnable task) {
            try {
                task.run();
            } catch (RuntimeException error) {
                System.err.println(
                        "Scheduled job failed job=" + jobName + " error=" + error.getClass().getSimpleName());
            }
        }
    }
}
