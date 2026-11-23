package com.yifulu.market.app.spring;
import com.yifulu.market.app.RuntimeWiring;
import com.zaxxer.hikari.*;
import org.springframework.context.annotation.*;
import org.springframework.scheduling.annotation.*;
import javax.sql.DataSource;
import java.util.Map;
@Configuration
@EnableScheduling
public class MarketConfiguration {
    @Bean(destroyMethod = "close")
    RuntimeWiring runtime() {
        Map<String, String> env = System.getenv();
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
        return new RuntimeWiring(env, pool);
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
            runtime.jobs.expire();
            runtime.jobs.dispatch();
            if (runtime.wechat != null) {
                var result = runtime.wechat.sweep();
                if (result.get("failures") > 0)
                    System.err.println("WeChat reconciliation requires attention: " + result);
            }
        }
    }
}
