package com.yifulu.market.app.spring;

import com.github.benmanes.caffeine.cache.Caffeine;
import com.yifulu.market.app.MarketRuntimeConfig;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.trade.adapter.repository.BuyerAddressStore;
import com.yifulu.market.domain.trade.adapter.repository.BuyerFavoriteStore;
import com.yifulu.market.infrastructure.adapter.port.wechat.ConfigurableWechatSubscriptionNotifier;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatShippingAdapter;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisMapperRegistry;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserRoleStore;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserSessionStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisAuditLogStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisEvidenceStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisInboxStore;
import com.yifulu.market.infrastructure.mybatis.operations.ReviewRecordDao;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisBuyerAddressStore;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisBuyerFavoriteStore;
import com.yifulu.market.types.Codec;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.cache.CacheManager;
import org.springframework.cache.caffeine.CaffeineCache;
import org.springframework.cache.support.SimpleCacheManager;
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
        return MyBatisMapperRegistry.buildSpringSessionFactory(dataSource);
    }

    @Bean
    @ConditionalOnBean(SqlSessionFactory.class)
    @ConditionalOnMissingBean(SqlSessionTemplate.class)
    SqlSessionTemplate sqlSessionTemplate(SqlSessionFactory sqlSessionFactory) {
        return new SqlSessionTemplate(sqlSessionFactory);
    }

    @Bean
    @ConditionalOnBean(DataSource.class)
    @ConditionalOnMissingBean(RelationalEngineFactory.CryptoComponents.class)
    RelationalEngineFactory.CryptoComponents relationalCryptoComponents(MarketEnvironment marketEnv) {
        return RelationalEngineFactory.createCryptoComponents(marketEnv.env());
    }

    @Bean(name = DEFAULT_UOW_BEAN, destroyMethod = "close")
    @ConditionalOnMissingBean(CatalogUnitOfWork.class)
    CatalogUnitOfWork defaultCatalogUnitOfWork(
            MarketEnvironment marketEnv,
            DiagnosticLogPort diagnosticLogPort,
            ObjectProvider<DataSource> dataSourceProvider,
            ObjectProvider<PlatformTransactionManager> transactionManagerProvider,
            ObjectProvider<SqlSessionFactory> sessionFactoryProvider,
            ObjectProvider<SqlSessionTemplate> sessionTemplateProvider,
            ObjectProvider<RelationalEngineFactory.CryptoComponents> cryptoProvider) {
        Map<String, String> env = marketEnv.env();
        DataSource managedDataSource = dataSourceProvider.getIfAvailable();
        if (managedDataSource != null) {
            PlatformTransactionManager txManager = transactionManagerProvider.getIfAvailable(
                    () -> new DataSourceTransactionManager(managedDataSource));
            SqlSessionFactory sessionFactory = sessionFactoryProvider.getIfAvailable(
                    () -> MyBatisMapperRegistry.buildSpringSessionFactory(managedDataSource));
            SqlSessionTemplate sessionTemplate = sessionTemplateProvider.getIfAvailable(
                    () -> new SqlSessionTemplate(sessionFactory));
            RelationalEngineFactory.CryptoComponents crypto = cryptoProvider.getIfAvailable(
                    () -> RelationalEngineFactory.createCryptoComponents(env));
            return RelationalEngineFactory.createUnitOfWork(
                    managedDataSource, txManager, sessionFactory, sessionTemplate, crypto, env);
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
    @ConditionalOnMissingBean(AuditLogStore.class)
    AuditLogStore auditLogStore(
            ObjectProvider<SqlSessionTemplate> sqlSessionTemplateProvider,
            ObjectProvider<CatalogUnitOfWork> uowProvider) {
        SqlSessionTemplate template = sqlSessionTemplateProvider.getIfAvailable();
        if (template != null) {
            return new MyBatisAuditLogStore(template);
        }
        return requireInfraStoreProvider(uowProvider).auditLogStore();
    }

    @Bean
    @ConditionalOnMissingBean(InboxStore.class)
    InboxStore inboxStore(
            ObjectProvider<SqlSessionTemplate> sqlSessionTemplateProvider,
            ObjectProvider<CatalogUnitOfWork> uowProvider) {
        SqlSessionTemplate template = sqlSessionTemplateProvider.getIfAvailable();
        if (template != null) {
            return new MyBatisInboxStore(template);
        }
        return requireInfraStoreProvider(uowProvider).inboxStore();
    }

    @Bean
    @ConditionalOnMissingBean(EvidenceStore.class)
    EvidenceStore evidenceStore(
            ObjectProvider<SqlSessionTemplate> sqlSessionTemplateProvider,
            ObjectProvider<CatalogUnitOfWork> uowProvider) {
        SqlSessionTemplate template = sqlSessionTemplateProvider.getIfAvailable();
        if (template != null) {
            return new MyBatisEvidenceStore(template);
        }
        return requireInfraStoreProvider(uowProvider).evidenceStore();
    }

    @Bean
    @ConditionalOnMissingBean(ReviewRecordStore.class)
    ReviewRecordStore reviewRecordStore(
            ObjectProvider<SqlSessionTemplate> sqlSessionTemplateProvider,
            ObjectProvider<RelationalEngineFactory.CryptoComponents> cryptoProvider,
            ObjectProvider<CatalogUnitOfWork> uowProvider,
            MarketEnvironment marketEnv) {
        SqlSessionTemplate template = sqlSessionTemplateProvider.getIfAvailable();
        if (template != null) {
            RelationalEngineFactory.CryptoComponents crypto = cryptoProvider.getIfAvailable(
                    () -> RelationalEngineFactory.createCryptoComponents(marketEnv.env()));
            return new ReviewRecordDao(template, crypto.cryptoSupport());
        }
        return requireInfraStoreProvider(uowProvider).reviewRecordStore();
    }

    @Bean
    @ConditionalOnMissingBean(UserSessionStore.class)
    UserSessionStore userSessionStore(
            ObjectProvider<SqlSessionTemplate> sqlSessionTemplateProvider,
            ObjectProvider<CatalogUnitOfWork> uowProvider,
            Clock clock) {
        SqlSessionTemplate template = sqlSessionTemplateProvider.getIfAvailable();
        if (template != null) {
            return new MyBatisUserSessionStore(template, clock);
        }
        return requireInfraStoreProvider(uowProvider).userSessionStore();
    }

    @Bean
    @ConditionalOnMissingBean(UserRoleStore.class)
    UserRoleStore userRoleStore(
            ObjectProvider<SqlSessionTemplate> sqlSessionTemplateProvider,
            ObjectProvider<RelationalEngineFactory.CryptoComponents> cryptoProvider,
            ObjectProvider<CatalogUnitOfWork> uowProvider,
            MarketEnvironment marketEnv,
            Clock clock) {
        SqlSessionTemplate template = sqlSessionTemplateProvider.getIfAvailable();
        if (template != null) {
            RelationalEngineFactory.CryptoComponents crypto = cryptoProvider.getIfAvailable(
                    () -> RelationalEngineFactory.createCryptoComponents(marketEnv.env()));
            return new MyBatisUserRoleStore(template, clock, crypto.cryptoSupport());
        }
        return requireInfraStoreProvider(uowProvider).userRoleStore();
    }

    @Bean
    @ConditionalOnMissingBean(BuyerAddressStore.class)
    BuyerAddressStore buyerAddressStore(
            ObjectProvider<SqlSessionTemplate> sqlSessionTemplateProvider,
            ObjectProvider<RelationalEngineFactory.CryptoComponents> cryptoProvider,
            ObjectProvider<CatalogUnitOfWork> uowProvider,
            MarketEnvironment marketEnv) {
        SqlSessionTemplate template = sqlSessionTemplateProvider.getIfAvailable();
        if (template != null) {
            RelationalEngineFactory.CryptoComponents crypto = cryptoProvider.getIfAvailable(
                    () -> RelationalEngineFactory.createCryptoComponents(marketEnv.env()));
            return new MyBatisBuyerAddressStore(template, crypto.cryptoSupport());
        }
        return requireInfraStoreProvider(uowProvider).buyerAddressStore();
    }

    @Bean
    @ConditionalOnMissingBean(BuyerFavoriteStore.class)
    BuyerFavoriteStore buyerFavoriteStore(
            ObjectProvider<SqlSessionTemplate> sqlSessionTemplateProvider,
            ObjectProvider<CatalogUnitOfWork> uowProvider) {
        SqlSessionTemplate template = sqlSessionTemplateProvider.getIfAvailable();
        if (template != null) {
            return new MyBatisBuyerFavoriteStore(template);
        }
        return requireInfraStoreProvider(uowProvider).buyerFavoriteStore();
    }

    private static InfraStoreProvider requireInfraStoreProvider(ObjectProvider<CatalogUnitOfWork> uowProvider) {
        CatalogUnitOfWork uow = uowProvider.getObject();
        if (uow instanceof InfraStoreProvider provider) {
            return provider;
        }
        throw new IllegalStateException(
                "CatalogUnitOfWork 未实现 InfraStoreProvider，无法解析 A1 基础设施 Store Bean");
    }

    @Bean
    @ConditionalOnMissingBean(ObjectStorageAccessPort.class)
    ObjectStorageAccessPort defaultObjectStorageAccessPort(
            MarketEnvironment marketEnv, ObjectProvider<DiagnosticLogPort> logProvider) {
        ObjectStorageAccessPort s3Port = RelationalEngineFactory.resolveObjectStorage(
                marketEnv.env(), marketEnv.live());
        return MarketRuntimeConfig.resolveObjectStorage(
                marketEnv.env(),
                marketEnv.dataDir(),
                s3Port,
                logProvider.getIfAvailable(() -> DiagnosticLogPort.NOOP));
    }

    @Bean
    @ConditionalOnMissingBean(WechatAccessTokenManager.class)
    WechatAccessTokenManager defaultWechatAccessTokenManager(
            Clock clock, ObjectProvider<WechatAccessTokenManager.TokenStore> tokenStoreProvider) {
        WechatAccessTokenManager.TokenStore store = tokenStoreProvider.getIfAvailable();
        return store != null ? new WechatAccessTokenManager(clock, store) : new WechatAccessTokenManager(clock);
    }

    @Bean
    @ConditionalOnMissingBean(WechatShippingPort.class)
    WechatShippingPort defaultWechatShippingPort(
            MarketEnvironment marketEnv,
            Codec codec,
            Clock clock,
            WechatAccessTokenManager tokenManager) {
        return WechatShippingAdapter.fromEnvironment(marketEnv.env(), marketEnv.live(), codec, clock, tokenManager);
    }

    @Bean
    @ConditionalOnMissingBean(WechatSubscriptionNotifyPort.class)
    WechatSubscriptionNotifyPort defaultWechatSubscriptionNotifyPort(
            MarketEnvironment marketEnv,
            Codec codec,
            Clock clock,
            WechatAccessTokenManager tokenManager,
            ObjectProvider<DiagnosticLogPort> logProvider) {
        return ConfigurableWechatSubscriptionNotifier.fromEnvironment(
                marketEnv.env(),
                marketEnv.live(),
                codec,
                clock,
                logProvider.getIfAvailable(() -> DiagnosticLogPort.NOOP),
                tokenManager,
                null);
    }

    @Bean
    @ConditionalOnMissingBean(CacheManager.class)
    CacheManager defaultCaffeineCacheManager() {
        var manager = new SimpleCacheManager();
        manager.setCaches(List.of(
                buildCaffeineCache(MarketCacheNames.CATEGORIES, Duration.ofMinutes(10),
                        MarketCacheConfig.CATEGORIES_MAX_SIZE),
                buildCaffeineCache(MarketCacheNames.SHOP, Duration.ofMinutes(3),
                        MarketCacheConfig.SHOP_MAX_SIZE),
                buildCaffeineCache(MarketCacheNames.CATALOG_DETAIL, Duration.ofSeconds(30),
                        MarketCacheConfig.CATALOG_DETAIL_MAX_SIZE),
                buildCaffeineCache(MarketCacheNames.CATALOG_LIST, Duration.ofSeconds(30),
                        MarketCacheConfig.CATALOG_LIST_MAX_SIZE),
                buildCaffeineCache(MarketCacheNames.PORTAL_HOME, Duration.ofSeconds(30),
                        MarketCacheConfig.PORTAL_HOME_MAX_SIZE)));
        manager.afterPropertiesSet();
        return manager;
    }

    private static CaffeineCache buildCaffeineCache(String name, Duration ttl, long maxSize) {
        return new CaffeineCache(
                name,
                Caffeine.newBuilder()
                        .maximumSize(maxSize)
                        .expireAfterWrite(ttl)
                        .build(),
                false);
    }

    static HikariConfig buildHikariConfig(Map<String, String> env) {
        var cfg = new HikariConfig();
        cfg.setJdbcUrl(RelationalEngineFactory.ensureUtcJdbcUrl(MarketRuntimeConfig.required(env, "JDBC_URL")));
        cfg.setUsername(MarketRuntimeConfig.required(env, "DB_USER"));
        cfg.setPassword(MarketRuntimeConfig.required(env, "DB_PASSWORD"));
        cfg.setPoolName("yifulu-relational-v2-hikari");
        cfg.setMaximumPoolSize(Integer.parseInt(env.getOrDefault("DB_POOL_MAX", "12")));
        cfg.setMinimumIdle(Integer.parseInt(env.getOrDefault("DB_POOL_MIN_IDLE", "4")));
        cfg.setConnectionTimeout(Long.parseLong(env.getOrDefault("DB_CONN_TIMEOUT_MS", "5000")));
        cfg.setKeepaliveTime(300_000L);
        cfg.setIdleTimeout(300_000L);
        cfg.setMaxLifetime(1_500_000L);
        cfg.addDataSourceProperty("cachePrepStmts", "true");
        cfg.addDataSourceProperty("prepStmtCacheSize", "250");
        cfg.addDataSourceProperty("prepStmtCacheSqlLimit", "2048");
        cfg.addDataSourceProperty("useServerPrepStmts", "true");
        cfg.addDataSourceProperty("rewriteBatchedStatements", "true");
        cfg.addDataSourceProperty("maintainTimeStats", "false");
        cfg.addDataSourceProperty("cacheResultSetMetadata", "true");
        cfg.addDataSourceProperty("cacheServerConfiguration", "true");
        cfg.addDataSourceProperty("useLocalSessionState", "true");
        cfg.addDataSourceProperty("elideSetAutoCommits", "true");
        cfg.addDataSourceProperty("connectTimeout", "3000");
        cfg.addDataSourceProperty("socketTimeout", "15000");
        return cfg;
    }

    private static HikariDataSource buildHikariPool(Map<String, String> env) {
        return new HikariDataSource(buildHikariConfig(env));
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
