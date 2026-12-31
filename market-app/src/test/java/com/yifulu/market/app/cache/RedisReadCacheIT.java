package com.yifulu.market.app.cache;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.spring.MarketCacheConfig;
import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.cases.operations.ReadPage;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.DisclosureCondition;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.MixedThresholdType;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.redisson.api.RBucket;
import org.redisson.api.RedissonClient;
import org.redisson.api.redisnode.RedisNodes;
import org.springframework.cache.CacheManager;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.MapPropertySource;

/**
 * 真实 Redis + Redisson + Spring Cache 集成测试（仅当环境提供 {@code REDIS_HOST} 时运行，不阻塞无 Redis 的单测/CI）。
 */
class RedisReadCacheIT {
    private static final Instant FIXED_NOW = Instant.parse("2026-07-01T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    static class RealRedissonSpringContextConfig {
        @Bean
        MemoryUnitOfWork memoryUnitOfWork() {
            var uow = new MemoryUnitOfWork();
            seedCatalog(uow);
            return uow;
        }

        @Bean
        CountingUow countingUow(MemoryUnitOfWork uow) {
            return new CountingUow(uow);
        }

        @Bean
        CatalogQueryService catalogQueryService(CountingUow countingUow) {
            var support = new CaseSupport(
                    countingUow,
                    new StrictJacksonJsonCodec(),
                    new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                    FIXED_CLOCK,
                    Settings.local());
            return new CatalogQueryService(support, countingUow);
        }
    }

    @Test
    void redissonClientPingPrefixAndBucketTtlAgainstLiveRedis() throws InterruptedException {
        String host = requireRedisHost();
        String prefix = "yifulu:it:" + UUID.randomUUID().toString().replace("-", "").substring(0, 8) + ":";

        try (var ctx = startLiveContext(host, prefix)) {
            var client = ctx.getBean(RedissonClient.class);
            assertTrue(client.getRedisNodes(RedisNodes.SINGLE).pingAll(), "Live Redis must respond to PING");

            RBucket<String> bucket = client.getBucket("smoke:key");
            bucket.set("hello-redisson", Duration.ofMillis(150));
            assertEquals("hello-redisson", bucket.get());
            Thread.sleep(240L);
            assertFalse(bucket.isExists(), "Redisson bucket TTL must expire cleanly");
        }
    }

    @Test
    void springCacheBackedByRedissonEndToEndHitAndEvictionAgainstLiveRedis() {
        String host = requireRedisHost();
        String prefix = "yifulu:it:" + UUID.randomUUID().toString().replace("-", "").substring(0, 8) + ":";

        try (var ctx = startLiveContext(host, prefix)) {
            var uow = ctx.getBean(MemoryUnitOfWork.class);
            var countingUow = ctx.getBean(CountingUow.class);
            var service = ctx.getBean(CatalogQueryService.class);
            var cacheManager = ctx.getBean(CacheManager.class);

            try {
                // 1. categories & shop hit live Redis on second read
                assertEquals(service.categories(null), service.categories(null));
                assertEquals(1, countingUow.readOnlyCalls());
                assertEquals(service.shop("m_it"), service.shop("m_it"));
                assertEquals(2, countingUow.readOnlyCalls());

                // 2. catalog list (both WholesaleMixed & Clearance summaries) hits live Redis
                ReadPage page1 = service.catalog(null, "GENERAL", null, null, null, null, null);
                ReadPage page2 = service.catalog(null, "GENERAL", null, null, null, null, null);
                assertEquals(2, page1.items().size());
                assertEquals(page1, page2);
                assertEquals(1, countingUow.readCatalogCalls());

                // Free-text search bypasses Redisson cache
                service.catalog(null, null, null, null, "实测", null, null);
                assertEquals(2, countingUow.readCatalogCalls());

                // 3. detail (WholesaleMixedDetailView & ClearanceDetailView) round-trips via whitelisted JSON codec on live Redis
                CatalogItemView wh1 = service.detail("wh_it");
                CatalogItemView cl1 = service.detail("cl_it");
                assertInstanceOf(CatalogItemView.WholesaleMixedDetailView.class, wh1);
                assertInstanceOf(CatalogItemView.ClearanceDetailView.class, cl1);
                assertEquals(4, countingUow.readCatalogCalls());

                assertEquals(wh1, service.detail("wh_it"));
                assertEquals(cl1, service.detail("cl_it"));
                assertEquals(4, countingUow.readCatalogCalls(), "Detail second reads must hit live Redis");

                // 4. Inventory adjust clears catalogDetail & catalogList (keeping sibling SKUs consistent)
                uow.transact(tx -> {
                    InventoryItem inv = tx.get(InventoryItem.class, "wh_it");
                    tx.save(inv.adjust(-4), inv.version());
                    return null;
                });
                MarketCacheNames.evictAfterCommand(
                        cacheManager, CommandId.INVENTORY_ADJUST.receiptAction(), null, "wh_it", "m_it");

                assertEquals(16, service.detail("wh_it").available());
                assertEquals(5, countingUow.readCatalogCalls());
            } finally {
                MarketCacheNames.evictAfterCommand(
                        cacheManager, CommandId.CATEGORY_SAVE.receiptAction(), null, "GENERAL", "");
            }
        }
    }

    @Test
    void twoInstancesShareRedisL2AndPropagateL1InvalidationViaPubSub() throws InterruptedException {
        String host = requireRedisHost();
        String prefix = "yifulu:it:" + UUID.randomUUID().toString().replace("-", "").substring(0, 8) + ":";

        try (var ctxA = startLiveContext(host, prefix);
                var ctxB = startLiveContext(host, prefix)) {
            var serviceA = ctxA.getBean(CatalogQueryService.class);
            var serviceB = ctxB.getBean(CatalogQueryService.class);
            var countingB = ctxB.getBean(CountingUow.class);
            var uowB = ctxB.getBean(MemoryUnitOfWork.class);
            var cacheA = ctxA.getBean(CacheManager.class);

            try {
                // Node A 回填 L2 Redis（经过 StrictDomainJsonJacksonCodec 序列化）
                CatalogItemView fromA = serviceA.detail("wh_it");
                // Node B 首次读直接命中共享 Redis L2（0 次 DB 读）并写入自身 L1
                CatalogItemView fromB = serviceB.detail("wh_it");
                assertEquals(fromA, fromB);
                assertEquals(0, countingB.readCatalogCalls(), "Node B 应命中 Node A 写入的 Redis L2");

                // 修改 Node B 底层库存后，由 Node A 发起失效（写 L2 失效 + 广播 RTopic）
                uowB.transact(tx -> {
                    InventoryItem inv = tx.get(InventoryItem.class, "wh_it");
                    tx.save(inv.adjust(-3), inv.version());
                    return null;
                });
                MarketCacheNames.evictAfterCommand(
                        cacheA, CommandId.INVENTORY_ADJUST.receiptAction(), null, "wh_it", "m_it");

                // 等待 RTopic 异步失效送达 Node B 本地 L1（最长 1.5s）
                int latest = fromB.available();
                long deadline = System.currentTimeMillis() + 1500L;
                while (System.currentTimeMillis() < deadline) {
                    latest = serviceB.detail("wh_it").available();
                    if (latest == 17) {
                        break;
                    }
                    Thread.sleep(30L);
                }
                assertEquals(17, latest, "Node A 的 evict 应通过 RTopic 通知 Node B 清理本地 L1");
            } finally {
                MarketCacheNames.evictAfterCommand(
                        cacheA, CommandId.CATEGORY_SAVE.receiptAction(), null, "GENERAL", "");
            }
        }
    }

    private static String requireRedisHost() {
        String host = System.getenv("REDIS_HOST");
        Assumptions.assumeTrue(host != null && !host.isBlank(), "Skipping RedisReadCacheIT: REDIS_HOST is not set");
        return host;
    }

    private static AnnotationConfigApplicationContext startLiveContext(String host, String prefix) {
        var ctx = new AnnotationConfigApplicationContext();
        Map<String, Object> props = Map.of(
                "market.redis.enabled", "true",
                "market.redis.key-prefix", prefix,
                "market.redis.pool-max", "8",
                "spring.data.redis.host", host,
                "spring.data.redis.port", System.getenv().getOrDefault("REDIS_PORT", "6379"),
                "spring.data.redis.database", System.getenv().getOrDefault("REDIS_DATABASE", "0"),
                "spring.data.redis.password", System.getenv().getOrDefault("REDIS_PASSWORD", ""),
                "spring.data.redis.ssl.enabled", System.getenv().getOrDefault("REDIS_SSL", "false"),
                "spring.data.redis.timeout", "1000ms");
        ctx.getEnvironment().getPropertySources().addFirst(new MapPropertySource("redis-it", props));
        ctx.register(MarketCacheConfig.class, RealRedissonSpringContextConfig.class);
        ctx.refresh();
        return ctx;
    }

    private static void seedCatalog(MemoryUnitOfWork uow) {
        uow.transact(tx -> {
            tx.save(new Category(
                    "GENERAL", 0, "GENERAL", "日用百货", "",
                    Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE), 10, true), -1L);
            tx.save(new Merchant(
                    "m_it", 0, "u_it", "实测源头厂", "LIC-IT",
                    Set.of("GENERAL"), Map.of("u_it", Set.of("OWNER")),
                    MerchantState.ACTIVE.name(), "", "payee_it", false, SellerType.SELF_OPERATED), -1L);
            tx.save(new Storefront(
                    "m_it", 0, "u_it", "m_it", "实测店铺", "ev_logo_it",
                    "真实 Redis 联调店铺", "400-800-9999", "杭州市余杭区", FIXED_NOW), -1L);
            tx.save(new MixedBatchPolicy(
                    "mix_it", 0, "m_it", MixedThresholdType.QUANTITY.name(), 10L, true, "件", true), -1L);
            tx.save(new WholesaleOffer(
                    "wh_it", 0, "m_it", "spu_it", "SKU-IT", "实测工业耗材", "GENERAL", "件",
                    1, 1, List.of(new WholesaleOffer.Tier(1, 990L)), "mix_it",
                    Set.of(DeliveryMethod.SHIP), 200L, "实测描述", List.of("ev_img_it"), Map.of("型号", "A1"),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW, "wh_it"), -1L);
            tx.save(new InventoryItem("wh_it", 0, "m_it", 20, 0, 0, true), -1L);
            tx.save(new Listing(
                    "wh_it", 0, "m_it", MarketScene.WHOLESALE.name(), "wh_it", 1L,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW), -1L);

            var disclosure = new Disclosure(
                    DisclosureCondition.USED_EQUIPMENT.name(), "轻微划痕", 2024, "杭州仓",
                    List.of("ev_cl_it"), "当面点清", "清仓不退换", "v1");
            tx.save(new ClearanceLot(
                    "cl_it", 0, "m_it", "实测清仓尾货", "GENERAL", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-IT", "主机", 1, "台")),
                    18000L, true, disclosure, Set.of(DeliveryMethod.SHIP), 300L,
                    FIXED_NOW.plus(Duration.ofDays(7)),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW, "cl_it"), -1L);
            tx.save(new InventoryItem("cl_it", 0, "m_it", 5, 0, 0, false), -1L);
            tx.save(new Listing(
                    "cl_it", 0, "m_it", MarketScene.CLEARANCE.name(), "cl_it", 1L,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW), -1L);
            return null;
        });
    }

    static final class CountingUow extends MemoryUnitOfWork.DelegatingUnitOfWork {
        private final CatalogUnitOfWork delegate;
        private final AtomicInteger readOnlyCalls = new AtomicInteger();
        private final AtomicInteger readCatalogCalls = new AtomicInteger();

        CountingUow(CatalogUnitOfWork delegate) {
            super(delegate);
            this.delegate = delegate;
        }

        int readOnlyCalls() {
            return readOnlyCalls.get();
        }

        int readCatalogCalls() {
            return readCatalogCalls.get();
        }

        @Override
        public <T> T readOnly(Function<ReadRepository, T> work) {
            readOnlyCalls.incrementAndGet();
            return delegate.readOnly(work);
        }

        @Override
        public <T> T readCatalog(Function<CatalogReadRepository, T> work) {
            readCatalogCalls.incrementAndGet();
            return delegate.readCatalog(work);
        }

        @Override
        public <T> T transact(Function<Repository, T> work) {
            return delegate.transact(work);
        }
    }
}
