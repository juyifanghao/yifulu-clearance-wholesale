package com.yifulu.market.app.spring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.cart.CartCases;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.catalog.InventoryCases;
import com.yifulu.market.cases.catalog.ListingLifecycleCases;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.cases.catalog.PortalHomePublicCacheService;
import com.yifulu.market.cases.catalog.PortalHomeQueryService;
import com.yifulu.market.cases.commerce.AppointmentCases;
import com.yifulu.market.cases.commerce.CheckoutCases;
import com.yifulu.market.cases.commerce.QuotationCases;
import com.yifulu.market.cases.fulfillment.FulfillmentCases;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.identity.DefaultActorAuthorization;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.identity.IdentityQueryService;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.invoice.InvoiceCases;
import com.yifulu.market.cases.merchant.MerchantOnboardingCases;
import com.yifulu.market.cases.merchant.SupplierCases;
import com.yifulu.market.cases.merchant.SupplierReconciliationQueryService;
import com.yifulu.market.cases.operations.CommandReceiptQueryService;
import com.yifulu.market.cases.operations.DashboardQueryService;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.operations.PlatformMaintenanceCases;
import com.yifulu.market.cases.operations.QueryFacade;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.operations.ResourceQueryService;
import com.yifulu.market.cases.operations.RetentionCleanupCases;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.ReconciliationCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.DefaultCaseRuntime;
import com.yifulu.market.cases.shared.DefaultCommandKernel;
import com.yifulu.market.cases.shared.DefaultEventJournal;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisRelationalUnitOfWork;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserSessionStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisAuditLogStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisEvidenceStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisInboxStore;
import com.yifulu.market.infrastructure.mybatis.operations.ReviewRecordDao;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.HealthProbe;
import com.yifulu.market.trigger.job.OrderExpirationJob;
import com.yifulu.market.trigger.job.RetentionCleanupJob;
import com.yifulu.market.trigger.job.SchedulerHeartbeat;
import com.yifulu.market.trigger.job.WechatReconcileJob;
import com.yifulu.market.trigger.job.WechatShippingSyncJob;
import com.yifulu.market.types.Codec;
import com.zaxxer.hikari.HikariConfig;
import java.lang.reflect.Proxy;
import java.nio.file.Path;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.apache.ibatis.session.LocalCacheScope;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.beans.factory.BeanCreationException;
import org.springframework.cache.CacheManager;
import org.springframework.cache.caffeine.CaffeineCache;
import org.springframework.cache.support.SimpleCacheManager;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.PlatformTransactionManager;

/** 验证 Phase D1 原生 Spring DI Bean 装配图、四个独立协作者实例及安全红线守卫。 */
class SpringDiAssemblyTest {

    @Configuration
    static class MemoryUowOverrideConfig {
        @Bean
        CatalogUnitOfWork testCatalogUnitOfWork() {
            return new MemoryUnitOfWork();
        }
    }

    @Configuration
    @Import(MarketDefaultPortsSelector.class)
    static class StubDataSourcePersistenceConfig {
        @Bean
        DataSource testDataSource() {
            return (DataSource) Proxy.newProxyInstance(
                    DataSource.class.getClassLoader(),
                    new Class<?>[]{DataSource.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "equals" -> proxy == args[0];
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "toString" -> "SpringDiAssemblyStubDataSource";
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        throw new UnsupportedOperationException("Unexpected DataSource call: " + method.getName());
                    });
        }
    }

    @Test
    void springContextWiresFocusedCollaboratorsPortsAndIndividualCaseBeans(@TempDir Path tempDir) {
        var env = baseEnv(tempDir, false);
        try (var ctx = bootContext(env)) {
            CaseRuntime caseRuntime = ctx.getBean(CaseRuntime.class);
            ActorAuthorization actorAuth = ctx.getBean(ActorAuthorization.class);
            EventJournal eventJournal = ctx.getBean(EventJournal.class);
            CommandKernel commandKernel = ctx.getBean(CommandKernel.class);

            assertInstanceOf(DefaultCaseRuntime.class, caseRuntime);
            assertInstanceOf(DefaultActorAuthorization.class, actorAuth);
            assertInstanceOf(DefaultEventJournal.class, eventJournal);
            assertInstanceOf(DefaultCommandKernel.class, commandKernel);

            // 四个窄接口均为独立职责对象，不再共享同一个 CaseSupport 上帝对象
            assertNotSame(caseRuntime, actorAuth);
            assertNotSame(caseRuntime, eventJournal);
            assertNotSame(caseRuntime, commandKernel);
            assertNotSame(actorAuth, commandKernel);

            // 基础端口与全部业务用例 Bean 均由 Spring 容器一等装配
            for (Class<?> beanType : List.of(
                    Clock.class,
                    Codec.class,
                    SecurityPort.class,
                    CatalogUnitOfWork.class,
                    AuditLogStore.class,
                    InboxStore.class,
                    EvidenceStore.class,
                    ReviewRecordStore.class,
                    UserSessionStore.class,
                    ObjectStorageAccessPort.class,
                    WechatPayPort.class,
                    WechatShippingPort.class,
                    LogisticsTrackingPort.class,
                    WaybillPort.class,
                    IdentityCases.class,
                    AuthorizationCases.class,
                    MerchantOnboardingCases.class,
                    ListingLifecycleCases.class,
                    InventoryCases.class,
                    CartCases.class,
                    QuotationCases.class,
                    AppointmentCases.class,
                    CheckoutCases.class,
                    PaymentCases.class,
                    FulfillmentCases.class,
                    AfterSalesCases.class,
                    EvidenceCases.class,
                    ReconciliationCases.class,
                    SupplierCases.class,
                    InvoiceCases.class,
                    WechatShippingSyncCases.class,
                    LogisticsQueryCases.class,
                    PlatformMaintenanceCases.class,
                    AccessPolicy.class,
                    ReadAccessPolicy.class,
                    IdentityQueryService.class,
                    CatalogQueryService.class,
                    PortalHomePublicCacheService.class,
                    PortalHomeQueryService.class,
                    DashboardQueryService.class,
                    ResourceQueryService.class,
                    SupplierReconciliationQueryService.class,
                    CommandReceiptQueryService.class,
                    WechatPaymentCases.class,
                    QueryFacade.class,
                    ReliabilityJobs.class,
                    RetentionCleanupCases.class,
                    RetryOnDeadlockAdvisor.class,
                    IdempotentCommandAdvisor.class,
                    ApiRateLimiters.class,
                    MarketHealthMonitor.class,
                    HealthProbe.class,
                    SchedulerHeartbeat.class,
                    OrderExpirationJob.class,
                    WechatReconcileJob.class,
                    WechatShippingSyncJob.class,
                    RetentionCleanupJob.class)) {
                assertNotNull(ctx.getBean(beanType), "Missing Spring bean: " + beanType.getSimpleName());
            }

            assertFalse(ctx.getBean(WechatPaymentCases.class).enabled(),
                    "WechatPaymentCases must report disabled when WECHAT_PAY_ENABLED=false and simulator=false");
            assertFalse(ctx.containsBean("marketUseCaseConfig"), "Retired MarketUseCaseConfig bean must not exist");

            MarketHealthMonitor healthMonitor = ctx.getBean(MarketHealthMonitor.class);
            assertSame(healthMonitor, ctx.getBean(HealthProbe.class));
            assertTrue(healthMonitor.storageHealthy());
            assertTrue(healthMonitor.diskHealthy());
            assertTrue(healthMonitor.schedulerHealthy());
            assertFalse(ctx.containsBean("apiRouter"), "Legacy ApiRouter bean must not exist");
            assertFalse(ctx.containsBean("commandCatalog"), "Legacy CommandCatalog bean must not exist");
            assertFalse(ctx.containsBean("runtime"), "Legacy RuntimeWiring bean must not exist");

            // 纯内存测试模式下不触发 JDBC / Spring MyBatis Bean 创建，保持零阻断启动
            assertTrue(ctx.getBeansOfType(DataSource.class).isEmpty());
            assertTrue(ctx.getBeansOfType(PlatformTransactionManager.class).isEmpty());
            assertTrue(ctx.getBeansOfType(SqlSessionFactory.class).isEmpty());
            assertTrue(ctx.getBeansOfType(SqlSessionTemplate.class).isEmpty());

            // REDIS_ENABLED=false 默认装配官方 CaffeineCache + SimpleCacheManager 5 区有界缓存
            SimpleCacheManager cacheManager = assertInstanceOf(
                    SimpleCacheManager.class, ctx.getBean(CacheManager.class));
            Set<String> expectedRegions = Set.of(
                    MarketCacheNames.CATEGORIES,
                    MarketCacheNames.SHOP,
                    MarketCacheNames.CATALOG_DETAIL,
                    MarketCacheNames.CATALOG_LIST,
                    MarketCacheNames.PORTAL_HOME);
            assertEquals(expectedRegions, Set.copyOf(cacheManager.getCacheNames()));
            for (String region : expectedRegions) {
                CaffeineCache cache = assertInstanceOf(CaffeineCache.class, cacheManager.getCache(region));
                assertFalse(cache.isAllowNullValues(), region + " must disallow null values");
            }
        }
    }

    @Test
    void hikariConfigAppliesConnectorJPerformanceAndKeepaliveDefaults() {
        HikariConfig defaults = MarketDefaultPortsConfig.buildHikariConfig(Map.of(
                "JDBC_URL", "jdbc:mysql://127.0.0.1:3306/yifulu",
                "DB_USER", "root",
                "DB_PASSWORD", "secret"));
        assertEquals(12, defaults.getMaximumPoolSize());
        assertEquals(4, defaults.getMinimumIdle());
        assertEquals(5_000L, defaults.getConnectionTimeout());
        assertEquals(300_000L, defaults.getKeepaliveTime());
        assertEquals(300_000L, defaults.getIdleTimeout());
        assertEquals(1_500_000L, defaults.getMaxLifetime());
        var props = defaults.getDataSourceProperties();
        assertEquals("true", props.getProperty("cachePrepStmts"));
        assertEquals("250", props.getProperty("prepStmtCacheSize"));
        assertEquals("2048", props.getProperty("prepStmtCacheSqlLimit"));
        assertEquals("true", props.getProperty("useServerPrepStmts"));
        assertEquals("true", props.getProperty("rewriteBatchedStatements"));
        assertEquals("false", props.getProperty("maintainTimeStats"));
        assertEquals("true", props.getProperty("cacheResultSetMetadata"));
        assertEquals("true", props.getProperty("cacheServerConfiguration"));
        assertEquals("true", props.getProperty("useLocalSessionState"));
        assertEquals("true", props.getProperty("elideSetAutoCommits"));
        assertEquals("3000", props.getProperty("connectTimeout"));
        assertEquals("15000", props.getProperty("socketTimeout"));

        HikariConfig overridden = MarketDefaultPortsConfig.buildHikariConfig(Map.of(
                "JDBC_URL", "jdbc:mysql://127.0.0.1:3306/yifulu",
                "DB_USER", "root",
                "DB_PASSWORD", "secret",
                "DB_POOL_MAX", "20"));
        assertEquals(20, overridden.getMaximumPoolSize());
    }

    @Test
    void springPersistenceContextWiresManagedJdbcAndMyBatisBeansSharedByUnitOfWork(@TempDir Path tempDir) {
        var env = baseEnv(tempDir, false);
        try (var ctx = new AnnotationConfigApplicationContext()) {
            ctx.setEnvironment(env);
            ctx.register(MarketPersistenceConfig.class, StubDataSourcePersistenceConfig.class);
            ctx.refresh();

            DataSource dataSource = ctx.getBean(DataSource.class);
            DataSourceTransactionManager txManager = ctx.getBean(DataSourceTransactionManager.class);
            SqlSessionFactory sessionFactory = ctx.getBean(SqlSessionFactory.class);
            SqlSessionTemplate sessionTemplate = ctx.getBean(SqlSessionTemplate.class);
            MyBatisRelationalUnitOfWork uow = assertInstanceOf(
                    MyBatisRelationalUnitOfWork.class, ctx.getBean(CatalogUnitOfWork.class));

            assertSame(dataSource, txManager.getDataSource());
            MyBatisConfigurationGuard.verify(sessionFactory);
            assertFalse(sessionFactory.getConfiguration().isCacheEnabled());
            assertEquals(LocalCacheScope.STATEMENT, sessionFactory.getConfiguration().getLocalCacheScope());
            assertInstanceOf(
                    SpringManagedTransactionFactory.class,
                    sessionFactory.getConfiguration().getEnvironment().getTransactionFactory());
            assertSame(sessionFactory, sessionTemplate.getSqlSessionFactory());
            assertSame(sessionFactory, uow.sessionFactory());
            assertSame(sessionTemplate, uow.sqlSessionTemplate());
            assertSame(txManager, uow.transactionManager());

            // 5 张 A1 纯基础设施表直连 Spring SqlSessionTemplate 端口 Bean 一等装配
            assertInstanceOf(MyBatisAuditLogStore.class, ctx.getBean(AuditLogStore.class));
            assertInstanceOf(MyBatisInboxStore.class, ctx.getBean(InboxStore.class));
            assertInstanceOf(MyBatisEvidenceStore.class, ctx.getBean(EvidenceStore.class));
            assertInstanceOf(ReviewRecordDao.class, ctx.getBean(ReviewRecordStore.class));
            assertInstanceOf(MyBatisUserSessionStore.class, ctx.getBean(UserSessionStore.class));
        }
    }

    @Test
    void liveModeBlocksCustomUnitOfWorkOverrideAndSimulatorAndShortSecret(@TempDir Path tempDir) {
        // 1. LIVE_MODE=true 严禁自定义 CatalogUnitOfWork 覆盖
        var liveCustomUowEnv = baseEnv(tempDir, true)
                .withProperty("PII_KEYS", "k1:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
                .withProperty("PII_ACTIVE_KEY_ID", "k1")
                .withProperty("PII_BLIND_INDEX_KEY",
                        "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789");
        BeanCreationException customUowEx = assertThrows(
                BeanCreationException.class,
                () -> bootContext(liveCustomUowEnv).close());
        assertTrue(rootCauseMessage(customUowEx).contains("LIVE_MODE=true"));

        // 2. LIVE_MODE=true 严禁启用模拟支付
        var liveSimulatorEnv = baseEnv(tempDir, true)
                .withProperty("WECHAT_PAY_SIMULATOR_ENABLED", "true");
        BeanCreationException simEx = assertThrows(
                BeanCreationException.class,
                () -> bootContext(liveSimulatorEnv).close());
        assertTrue(rootCauseMessage(simEx).contains("WECHAT_PAY_SIMULATOR_ENABLED"));

        // 3. PICKUP_SECRET < 32 字符必须拒绝启动
        var shortSecretEnv = baseEnv(tempDir, false)
                .withProperty("PICKUP_SECRET", "too-short-secret");
        BeanCreationException secretEx = assertThrows(
                BeanCreationException.class,
                () -> bootContext(shortSecretEnv).close());
        assertTrue(rootCauseMessage(secretEx).contains("PICKUP_SECRET"));
    }

    private static MockEnvironment baseEnv(Path tempDir, boolean live) {
        return new MockEnvironment()
                .withProperty("LIVE_MODE", Boolean.toString(live))
                .withProperty("STORE_BACKEND", "mysql-v2")
                .withProperty("DATA_DIR", tempDir.toString())
                .withProperty("DISK_MIN_FREE_BYTES", "0")
                .withProperty("PICKUP_SECRET", "spring-di-assembly-test-secret-0123456789abcdef")
                .withProperty("BOOTSTRAP_ADMIN_LOGIN", "")
                .withProperty("TEST_PAYMENTS_ENABLED", live ? "false" : "true")
                .withProperty("WECHAT_PAY_ENABLED", "false")
                .withProperty("WECHAT_PAY_SIMULATOR_ENABLED", "false")
                .withProperty("market.jobs.delay", "3600000");
    }

    private static AnnotationConfigApplicationContext bootContext(MockEnvironment env) {
        var ctx = new AnnotationConfigApplicationContext();
        ctx.setEnvironment(env);
        ctx.register(
                MarketConfiguration.class,
                MarketPersistenceConfig.class,
                MarketExternalPortsConfig.class,
                MemoryUowOverrideConfig.class);
        try {
            ctx.refresh();
            return ctx;
        } catch (RuntimeException ex) {
            ctx.close();
            throw ex;
        }
    }

    private static String rootCauseMessage(Throwable ex) {
        Throwable cur = ex;
        while (cur.getCause() != null) {
            cur = cur.getCause();
        }
        return cur.getMessage() == null ? "" : cur.getMessage();
    }
}
