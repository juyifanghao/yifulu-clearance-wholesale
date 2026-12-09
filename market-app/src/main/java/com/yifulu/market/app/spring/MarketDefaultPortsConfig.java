package com.yifulu.market.app.spring;

import com.yifulu.market.app.MarketRuntimeConfig;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.mybatis.engine.RelationalEngineMappers;
import com.yifulu.market.types.Codec;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.time.Clock;
import java.util.Map;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.PlatformTransactionManager;

/** 仅通过 {@link MarketDefaultPortsSelector} 延迟加载的默认基础设施端口 Bean（不加 {@code @Configuration} 以避免早于测试配置被扫描）。 */
class MarketDefaultPortsConfig {
    static final String DEFAULT_UOW_BEAN = "defaultCatalogUnitOfWork";

    @Bean
    @ConditionalOnMissingBean(DiagnosticLogPort.class)
    DiagnosticLogPort defaultDiagnosticLogPort() {
        return new Slf4jDiagnosticLogAdapter();
    }

    @Bean(destroyMethod = "close")
    @Conditional(JdbcUrlConfiguredCondition.class)
    @ConditionalOnMissingBean({CatalogUnitOfWork.class, DataSource.class})
    HikariDataSource marketDataSource(MarketEnvironment marketEnv, DiagnosticLogPort diagnosticLogPort) {
        Map<String, String> env = marketEnv.env();
        HikariDataSource pool = buildHikariPool(env);
        try {
            MarketFlywayMigrator.migrateIfEnabled(pool, env, diagnosticLogPort);
            return pool;
        } catch (RuntimeException | Error ex) {
            pool.close();
            throw ex;
        }
    }

    @Bean
    @ConditionalOnBean(DataSource.class)
    @ConditionalOnMissingBean(PlatformTransactionManager.class)
    DataSourceTransactionManager dataSourceTransactionManager(DataSource dataSource) {
        return new DataSourceTransactionManager(dataSource);
    }

    @Bean
    @ConditionalOnBean(DataSource.class)
    @ConditionalOnMissingBean(SqlSessionFactory.class)
    SqlSessionFactory sqlSessionFactory(DataSource dataSource) {
        return RelationalEngineMappers.buildSpringSessionFactory(dataSource);
    }

    @Bean
    @ConditionalOnBean(SqlSessionFactory.class)
    @ConditionalOnMissingBean(SqlSessionTemplate.class)
    SqlSessionTemplate sqlSessionTemplate(SqlSessionFactory sqlSessionFactory) {
        return new SqlSessionTemplate(sqlSessionFactory);
    }

    @Bean(name = DEFAULT_UOW_BEAN, destroyMethod = "close")
    @ConditionalOnMissingBean(CatalogUnitOfWork.class)
    CatalogUnitOfWork defaultCatalogUnitOfWork(
            MarketEnvironment marketEnv,
            DiagnosticLogPort diagnosticLogPort,
            ObjectProvider<DataSource> dataSourceProvider,
            ObjectProvider<PlatformTransactionManager> transactionManagerProvider,
            ObjectProvider<SqlSessionFactory> sessionFactoryProvider,
            ObjectProvider<SqlSessionTemplate> sessionTemplateProvider) {
        Map<String, String> env = marketEnv.env();
        DataSource managedDataSource = dataSourceProvider.getIfAvailable();
        if (managedDataSource != null) {
            PlatformTransactionManager txManager = transactionManagerProvider.getIfAvailable(
                    () -> new DataSourceTransactionManager(managedDataSource));
            SqlSessionFactory sessionFactory = sessionFactoryProvider.getIfAvailable(
                    () -> RelationalEngineMappers.buildSpringSessionFactory(managedDataSource));
            SqlSessionTemplate sessionTemplate = sessionTemplateProvider.getIfAvailable(
                    () -> new SqlSessionTemplate(sessionFactory));
            return RelationalEngineFactory.createUnitOfWork(
                    managedDataSource, txManager, sessionFactory, sessionTemplate, env);
        }
        HikariDataSource pool = buildHikariPool(env);
        try {
            MarketFlywayMigrator.migrateIfEnabled(pool, env, diagnosticLogPort);
            return RelationalEngineFactory.createUnitOfWork(pool, env);
        } catch (RuntimeException | Error ex) {
            pool.close();
            throw ex;
        }
    }

    @Bean
    @ConditionalOnMissingBean(BlobPort.class)
    BlobPort defaultBlobPort(MarketEnvironment marketEnv) {
        BlobPort s3Port = RelationalEngineFactory.resolveBlobPort(marketEnv.env(), marketEnv.live());
        return MarketRuntimeConfig.resolveBlobStore(marketEnv.env(), marketEnv.dataDir(), s3Port);
    }

    @Bean
    @ConditionalOnMissingBean(WechatShippingPort.class)
    WechatShippingPort defaultWechatShippingPort(MarketEnvironment marketEnv, Codec codec, Clock clock) {
        return WechatShippingAdapter.fromEnvironment(marketEnv.env(), marketEnv.live(), codec, clock);
    }

    private static HikariDataSource buildHikariPool(Map<String, String> env) {
        var cfg = new HikariConfig();
        cfg.setJdbcUrl(RelationalEngineFactory.ensureUtcJdbcUrl(MarketRuntimeConfig.required(env, "JDBC_URL")));
        cfg.setUsername(MarketRuntimeConfig.required(env, "DB_USER"));
        cfg.setPassword(MarketRuntimeConfig.required(env, "DB_PASSWORD"));
        cfg.setPoolName("yifulu-relational-v2-hikari");
        cfg.setMaximumPoolSize(Integer.parseInt(env.getOrDefault("DB_POOL_MAX", "20")));
        cfg.setMinimumIdle(Integer.parseInt(env.getOrDefault("DB_POOL_MIN_IDLE", "4")));
        cfg.setConnectionTimeout(Long.parseLong(env.getOrDefault("DB_CONN_TIMEOUT_MS", "5000")));
        return new HikariDataSource(cfg);
    }

    /** 仅当显式配置了非空 {@code JDBC_URL} 时才创建默认 HikariCP 数据源，避免纯内存测试模式受阻。 */
    static final class JdbcUrlConfiguredCondition implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            String jdbcUrl = MarketConfiguration.resolveEnvironment(context.getEnvironment()).get("JDBC_URL");
            return jdbcUrl != null && !jdbcUrl.isBlank();
        }
    }
}
