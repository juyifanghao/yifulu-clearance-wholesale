package com.yifulu.market.cases;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.spring.MarketCacheConfig;
import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.cases.operations.ReadPage;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.DefaultCommandKernel;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.DisclosureCondition;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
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
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import java.io.IOException;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.redisson.client.codec.Codec;
import org.redisson.client.handler.State;
import org.springframework.boot.autoconfigure.data.redis.RedisProperties;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.cache.concurrent.ConcurrentMapCacheManager;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.MapPropertySource;

class CatalogReadCacheTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-07-01T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    static class SpringCacheProxyTestConfig {
        @Bean
        MemoryUnitOfWork memoryUnitOfWork() {
            var uow = new MemoryUnitOfWork();
            seedCatalog(uow);
            return uow;
        }

        @Bean
        CountingCatalogUnitOfWork countingUow(MemoryUnitOfWork uow) {
            return new CountingCatalogUnitOfWork(uow);
        }

        @Bean
        CaseSupport caseSupport(CountingCatalogUnitOfWork countingUow) {
            return new CaseSupport(
                    countingUow,
                    new StrictJacksonJsonCodec(),
                    new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                    FIXED_CLOCK,
                    Settings.local());
        }

        @Bean
        CatalogQueryService catalogQueryService(CaseSupport support, CountingCatalogUnitOfWork countingUow) {
            return new CatalogQueryService(support, countingUow);
        }

        @Bean
        DefaultCommandKernel defaultCommandKernel(CaseSupport support) {
            return new DefaultCommandKernel(support, support);
        }

        @Bean
        CacheManager cacheManager() {
            return new ConcurrentMapCacheManager(
                    MarketCacheNames.CATEGORIES,
                    MarketCacheNames.SHOP,
                    MarketCacheNames.CATALOG_DETAIL,
                    MarketCacheNames.CATALOG_LIST);
        }
    }

    static class FailingCacheProxyTestConfig {
        @Bean
        MemoryUnitOfWork memoryUnitOfWork() {
            var uow = new MemoryUnitOfWork();
            seedCatalog(uow);
            return uow;
        }

        @Bean
        CountingCatalogUnitOfWork countingUow(MemoryUnitOfWork uow) {
            return new CountingCatalogUnitOfWork(uow);
        }

        @Bean
        CatalogQueryService catalogQueryService(CountingCatalogUnitOfWork countingUow) {
            var support = new CaseSupport(
                    countingUow,
                    new StrictJacksonJsonCodec(),
                    new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                    FIXED_CLOCK,
                    Settings.local());
            return new CatalogQueryService(support, countingUow);
        }

        @Bean
        MeterRegistry meterRegistry() {
            return new SimpleMeterRegistry();
        }

        @Bean
        List<String> warningEvents() {
            return new ArrayList<>();
        }

        @Bean
        DiagnosticLogPort diagnosticLogPort(List<String> warningEvents) {
            return new DiagnosticLogPort() {
                @Override
                public void info(String event, Map<String, Object> fields) {
                }

                @Override
                public void warn(String event, Map<String, Object> fields, Throwable error) {
                    warningEvents.add(event + ":" + fields.get("operation"));
                }

                @Override
                public void error(String event, Map<String, Object> fields, Throwable error) {
                }
            };
        }

        @Bean
        CacheManager cacheManager() {
            return new FailingCacheManager();
        }
    }

    static class LazyUnreachableRedisTestConfig {
        @Bean
        MemoryUnitOfWork memoryUnitOfWork() {
            var uow = new MemoryUnitOfWork();
            seedCatalog(uow);
            return uow;
        }

        @Bean
        CountingCatalogUnitOfWork countingUow(MemoryUnitOfWork uow) {
            return new CountingCatalogUnitOfWork(uow);
        }

        @Bean
        CatalogQueryService catalogQueryService(CountingCatalogUnitOfWork countingUow) {
            var support = new CaseSupport(
                    countingUow,
                    new StrictJacksonJsonCodec(),
                    new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                    FIXED_CLOCK,
                    Settings.local());
            return new CatalogQueryService(support, countingUow);
        }

        @Bean
        MeterRegistry meterRegistry() {
            return new SimpleMeterRegistry();
        }
    }

    @Test
    void springCacheHitsGuardsEmptyAndCursorNormalizesKeysAndEvictsSiblingSkusAndAllWritePaths() {
        try (var ctx = new AnnotationConfigApplicationContext(
                MarketCacheConfig.class, SpringCacheProxyTestConfig.class)) {
            var uow = ctx.getBean(MemoryUnitOfWork.class);
            var countingUow = ctx.getBean(CountingCatalogUnitOfWork.class);
            var service = ctx.getBean(CatalogQueryService.class);
            var cacheManager = ctx.getBean(CacheManager.class);

            // 1. categories: miss -> hit -> whitespace normalization -> CATEGORY_SAVE clears
            List<Category> cats1 = service.categories("WHOLESALE");
            assertEquals(1, countingUow.readOnlyCalls());
            assertEquals(cats1, service.categories(" WHOLESALE "));
            assertEquals(1, countingUow.readOnlyCalls(), "Normalized scene must share cache entry");

            MarketCacheNames.evictAfterCommand(cacheManager, CommandId.CATEGORY_SAVE.receiptAction(), null, "GENERAL",
                    "");
            service.categories("WHOLESALE");
            assertEquals(2, countingUow.readOnlyCalls());

            // 2. shop: cold and warm whitespace-trimmed key parity + MERCHANT_STOREFRONT eviction
            countingUow.reset();
            CatalogQueryService.ShopView shop1 = service.shop(" m_1 ");
            assertEquals(1, countingUow.readOnlyCalls());
            assertEquals(shop1, service.shop("m_1"));
            assertEquals(1, countingUow.readOnlyCalls(),
                    "Trimmed merchantId must hit same cache key on cold/warm reads");

            MarketCacheNames.evictAfterCommand(
                    cacheManager, CommandId.MERCHANT_STOREFRONT.receiptAction(), null, "m_1", " m_1 ");
            service.shop("m_1");
            assertEquals(2, countingUow.readOnlyCalls());

            // 3. P0-3: Sibling SKU invalidation in same SPU (wh_1 embeds wh_2 in siblingSkus); cold whitespace parity
            countingUow.reset();
            var wh1Before = assertInstanceOf(CatalogItemView.WholesaleMixedDetailView.class, service.detail(" wh_1 "));
            assertEquals(1, countingUow.readCatalogCalls());
            assertEquals(30, wh1Before.siblingSkus().stream()
                    .filter(s -> "wh_2".equals(s.listingId()))
                    .findFirst()
                    .orElseThrow()
                    .available());

            // Second read without whitespace hits the same cache key
            assertEquals(wh1Before, service.detail("wh_1"));
            assertEquals(1, countingUow.readCatalogCalls());

            // Adjust wh_2 stock -> must invalidate wh_1 detail too so siblingSkus is never stale
            uow.transact(tx -> {
                InventoryItem inv = tx.get(InventoryItem.class, "wh_2");
                tx.save(inv.adjust(-10), inv.version());
                return null;
            });
            MarketCacheNames.evictAfterCommand(cacheManager, CommandId.INVENTORY_ADJUST.receiptAction(), null, "wh_2",
                    "m_1");
            var wh1After = assertInstanceOf(CatalogItemView.WholesaleMixedDetailView.class, service.detail("wh_1"));
            assertEquals(2, countingUow.readCatalogCalls());
            assertEquals(20, wh1After.siblingSkus().stream()
                    .filter(s -> "wh_2".equals(s.listingId()))
                    .findFirst()
                    .orElseThrow()
                    .available());

            // 4. P0-2 & P1-5: sortBy normalization, empty-list unless guard, cursor & search bypass
            countingUow.reset();
            ReadPage pageDefault1 = service.catalog(null, "GENERAL", null, null, null, null, null, null, null);
            assertEquals(1, countingUow.readCatalogCalls());
            assertEquals(pageDefault1, service.catalog(null, "GENERAL", null, null, null, null, null, "default", null));
            assertEquals(1, countingUow.readCatalogCalls(), "null and 'default' sortBy must share cache key");

            ReadPage priceAsc1 = service.catalog(null, "GENERAL", null, null, null, null, null, "price_asc", null);
            assertEquals(2, countingUow.readCatalogCalls());
            assertEquals(priceAsc1, service.catalog(null, "GENERAL", null, null, null, null, null, "PRICE_ASC", null));
            assertEquals(2, countingUow.readCatalogCalls(), "Case-insensitive sortBy must share cache key");

            // Empty page from garbage filter must NOT be cached (anti-Big-Key DoS)
            ReadPage empty1 = service.catalog(null, "NON_EXISTENT_CAT", null, null, null, null, null);
            ReadPage empty2 = service.catalog(null, "NON_EXISTENT_CAT", null, null, null, null, null);
            assertTrue(empty1.items().isEmpty());
            assertTrue(empty2.items().isEmpty());
            assertEquals(4, countingUow.readCatalogCalls(), "Empty catalog pages must never be cached");

            // Deep cursor pagination and free-text search both bypass cache
            service.catalog(null, "GENERAL", null, null, null, null, "wh_1");
            service.catalog(null, "GENERAL", null, null, null, null, "wh_1");
            assertEquals(6, countingUow.readCatalogCalls(), "Cursor pagination must bypass cache");

            service.catalog(null, null, null, null, "批发", null, null);
            service.catalog(null, null, null, null, "批发", null, null);
            assertEquals(8, countingUow.readCatalogCalls(), "Free-text search must bypass cache");

            // 5. P0-4 & P1: SUPPLIER_SET_STATE, ORDER_CONFIRM_FREIGHT, PAYMENT_*, WECHAT_REFUND_ABNORMAL_RESOLVE all evict
            for (CommandId cmd : List.of(
                    CommandId.SUPPLIER_SET_STATE,
                    CommandId.ORDER_CONFIRM_FREIGHT,
                    CommandId.PAYMENT_TEST_CONFIRM,
                    CommandId.PAYMENT_VERIFY_BANK,
                    CommandId.WECHAT_REFUND_ABNORMAL_RESOLVE)) {
                int before = countingUow.readCatalogCalls();
                service.catalog(null, "GENERAL", null, null, null, null, null);
                assertEquals(before, countingUow.readCatalogCalls(), "Pre-eviction read should hit cache for " + cmd);
                MarketCacheNames.evictAfterCommand(cacheManager, cmd.receiptAction(), null, "wh_1", "m_1");
                service.catalog(null, "GENERAL", null, null, null, null, null);
                assertEquals(before + 1, countingUow.readCatalogCalls(), cmd + " must evict catalogList");
            }
        }
    }

    @Test
    void defaultCommandKernelEvictsOnlyOnFreshCommitNotOnRollbackOrReplay() {
        try (var ctx = new AnnotationConfigApplicationContext(
                MarketCacheConfig.class, SpringCacheProxyTestConfig.class)) {
            var countingUow = ctx.getBean(CountingCatalogUnitOfWork.class);
            var service = ctx.getBean(CatalogQueryService.class);
            var kernel = ctx.getBean(DefaultCommandKernel.class);
            var actor = new Actor("u_m1");

            // Warm cache
            service.detail("wh_1");
            assertEquals(1, countingUow.readCatalogCalls());
            service.detail("wh_1");
            assertEquals(1, countingUow.readCatalogCalls());

            // 1. Rolled-back command must NOT evict cache
            assertThrows(BusinessException.class, () -> kernel.write(
                    actor,
                    CommandId.INVENTORY_ADJUST,
                    "idem-fail-1",
                    Map.of("stockId", "wh_1"),
                    InventoryItem.class,
                    tx -> {
                    },
                    tx -> {
                        throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
                    }));
            service.detail("wh_1");
            assertEquals(1, countingUow.readCatalogCalls(), "Rolled-back write must not evict cache");

            // 2. Committed command automatically evicts cache through injected CacheManager
            kernel.write(
                    actor,
                    CommandId.INVENTORY_ADJUST,
                    "idem-ok-1",
                    Map.of("stockId", "wh_1", "delta", 3),
                    InventoryItem.class,
                    tx -> {
                    },
                    tx -> {
                        InventoryItem inv = tx.get(InventoryItem.class, "wh_1");
                        InventoryItem next = inv.adjust(3);
                        tx.save(next, inv.version());
                        return next;
                    });
            CatalogItemView reloaded = service.detail("wh_1");
            assertEquals(2, countingUow.readCatalogCalls(), "Committed command must auto-evict detail cache");
            assertEquals(48, reloaded.available());

            // 3. Replaying the exact same idempotency key must NOT spuriously evict warm cache
            kernel.write(
                    actor,
                    CommandId.INVENTORY_ADJUST,
                    "idem-ok-1",
                    Map.of("stockId", "wh_1", "delta", 3),
                    InventoryItem.class,
                    tx -> {
                    },
                    tx -> {
                        throw new AssertionError("Replay must not re-execute action");
                    });
            service.detail("wh_1");
            assertEquals(2, countingUow.readCatalogCalls(), "Idempotent replay must not re-evict cache");
        }
    }

    @Test
    void officialCacheErrorHandlerFailsOpenAndRecordsMicrometerMetric() {
        try (var ctx = new AnnotationConfigApplicationContext(
                MarketCacheConfig.class, FailingCacheProxyTestConfig.class)) {
            var countingUow = ctx.getBean(CountingCatalogUnitOfWork.class);
            var service = ctx.getBean(CatalogQueryService.class);
            var meterRegistry = ctx.getBean(MeterRegistry.class);
            @SuppressWarnings("unchecked")
            List<String> warnings = ctx.getBean("warningEvents", List.class);

            List<Category> cats = service.categories(null);
            assertFalse(cats.isEmpty());
            assertEquals(1, countingUow.readOnlyCalls(), "Cache get/put error must fail open to DB");
            assertTrue(warnings.contains("cache.redisson.degraded:get"));
            assertTrue(warnings.contains("cache.redisson.degraded:put"));
            assertEquals(
                    1.0,
                    meterRegistry.get("market.cache.degraded")
                            .tag("operation", "get")
                            .tag("cache", MarketCacheNames.CATEGORIES)
                            .counter()
                            .count());
        }
    }

    @Test
    void cacheCodecRoundTripsAllCatalogViewsToleratesUnknownFieldsAndRejectsUntrustedClasses() throws IOException {
        try (var uow = new MemoryUnitOfWork()) {
            seedCatalog(uow);
            var support = new CaseSupport(
                    uow,
                    new StrictJacksonJsonCodec(),
                    new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                    FIXED_CLOCK,
                    Settings.local());
            var service = new CatalogQueryService(support, uow);

            Codec codec = MarketCacheConfig.createCacheCodec();

            // 1. Round-trip all 4 cached projection shapes (including sealed records & unmodifiable sets)
            List<Category> categories = service.categories(null);
            assertEquals(categories, roundTrip(codec, categories));

            CatalogQueryService.ShopView shop = service.shop("m_1");
            assertEquals(shop, roundTrip(codec, shop));

            ReadPage page = service.catalog(null, "GENERAL", null, null, null, null, null);
            assertEquals(page, roundTrip(codec, page));

            CatalogItemView wholesaleDetail = service.detail("wh_1");
            assertInstanceOf(CatalogItemView.WholesaleMixedDetailView.class, wholesaleDetail);
            assertEquals(wholesaleDetail, roundTrip(codec, wholesaleDetail));

            CatalogItemView clearanceDetail = service.detail("cl_1");
            assertInstanceOf(CatalogItemView.ClearanceDetailView.class, clearanceDetail);
            assertEquals(clearanceDetail, roundTrip(codec, clearanceDetail));

            // 2. Rolling-upgrade safety: forward (extra unknown field) AND backward (omitted nullable field)
            ByteBuf encodedCat = codec.getValueEncoder().encode(categories.get(0));
            try {
                String json = encodedCat.toString(StandardCharsets.UTF_8);
                String futureJson = json.substring(0, json.length() - 1) + ",\"futureRollingField\":\"v2\"}";
                ByteBuf futureBuf = Unpooled.wrappedBuffer(futureJson.getBytes(StandardCharsets.UTF_8));
                try {
                    Object decoded = codec.getValueDecoder().decode(futureBuf, new State());
                    assertEquals(categories.get(0), decoded);
                } finally {
                    futureBuf.release();
                }
            } finally {
                encodedCat.release();
            }
            ByteBuf encodedDetail = codec.getValueEncoder().encode(wholesaleDetail);
            try {
                String olderJson = encodedDetail.toString(StandardCharsets.UTF_8)
                        .replace("\"packagingSpecText\":null,", "")
                        .replace("\"freightPolicy\":null,", "");
                ByteBuf olderBuf = Unpooled.wrappedBuffer(olderJson.getBytes(StandardCharsets.UTF_8));
                try {
                    Object decoded = codec.getValueDecoder().decode(olderBuf, new State());
                    assertEquals(wholesaleDetail, decoded);
                } finally {
                    olderBuf.release();
                }
            } finally {
                encodedDetail.release();
            }

            // 3. Security: untrusted non-whitelisted class must be rejected during deserialization
            String maliciousJson = "{\"@class\":\"java.lang.ProcessBuilder\",\"command\":[\"echo\",\"pwn\"]}";
            ByteBuf maliciousBuf = Unpooled.wrappedBuffer(maliciousJson.getBytes(StandardCharsets.UTF_8));
            try {
                assertThrows(Exception.class, () -> codec.getValueDecoder().decode(maliciousBuf, new State()));
            } finally {
                maliciousBuf.release();
            }
        }
    }

    @Test
    void unreachableRedisStartsCleanlyWithLazyInitAndFailsOpenToDatabase() throws IOException {
        int closedPort;
        try (var socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }
        try (var ctx = new AnnotationConfigApplicationContext()) {
            ctx.getEnvironment().getPropertySources().addFirst(new MapPropertySource(
                    "unreachable-redis",
                    Map.of(
                            "market.redis.enabled", "true",
                            "market.redis.key-prefix", "yifulu:failopen:",
                            "market.redis.pool-max", "4",
                            "spring.data.redis.host", "127.0.0.1",
                            "spring.data.redis.port", Integer.toString(closedPort),
                            "spring.data.redis.timeout", "150ms")));
            ctx.register(MarketCacheConfig.class, LazyUnreachableRedisTestConfig.class);
            // P0-1: Context MUST start cleanly even when Redis port is unreachable
            ctx.refresh();

            var service = ctx.getBean(CatalogQueryService.class);
            var countingUow = ctx.getBean(CountingCatalogUnitOfWork.class);
            var meterRegistry = ctx.getBean(MeterRegistry.class);

            List<Category> cats = service.categories(null);
            assertNotNull(cats);
            assertFalse(cats.isEmpty());
            assertEquals(1, countingUow.readOnlyCalls(), "Unreachable Redis must fail open to DB");
            assertTrue(
                    meterRegistry.get("market.cache.degraded").counters().stream()
                            .mapToDouble(c -> c.count())
                            .sum() >= 1.0,
                    "Degraded Redis call must be observable via Micrometer counter");
        }
    }

    @Test
    void redissonConfigurationValidatesRequiredProperties() {
        var props = new RedisProperties();
        props.setHost("");
        var marketProps = new MarketCacheConfig.MarketRedisProperties();
        assertThrows(
                IllegalArgumentException.class,
                () -> MarketCacheConfig.createRedissonClient(props, marketProps, false));

        props.setHost("redis.internal");
        props.setPassword("");
        assertThrows(
                IllegalArgumentException.class,
                () -> MarketCacheConfig.createRedissonClient(props, marketProps, true));

        props.setPassword("secret");
        marketProps.setPoolMax(1);
        assertThrows(
                IllegalArgumentException.class,
                () -> MarketCacheConfig.createRedissonClient(props, marketProps, true));

        marketProps.setPoolMax(8);
        marketProps.setKeyPrefix("bad prefix!");
        assertThrows(
                IllegalArgumentException.class,
                () -> MarketCacheConfig.createRedissonClient(props, marketProps, true));
    }

    private static Object roundTrip(Codec codec, Object value) throws IOException {
        ByteBuf buf = codec.getValueEncoder().encode(value);
        try {
            return codec.getValueDecoder().decode(buf, new State());
        } finally {
            buf.release();
        }
    }

    private static void seedCatalog(MemoryUnitOfWork uow) {
        uow.transact(tx -> {
            tx.save(new UserAccount("u_m1", 0, "merchant_owner_1", "hash", "", Set.of(), true), -1L);
            tx.save(new Category(
                    "GENERAL", 0, "GENERAL", "日用百货", "",
                    Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE), 10, true), -1L);
            tx.save(new Merchant(
                    "m_1", 0, "u_m1", "易富路自营仓", "LIC-1",
                    Set.of("GENERAL"), Map.of("u_m1", Set.of("OWNER")),
                    MerchantState.ACTIVE.name(), "", "payee_m1", false, SellerType.SELF_OPERATED), -1L);
            tx.save(new Storefront(
                    "m_1", 0, "u_m1", "m_1", "易富路源头店", "ev_logo_1",
                    "厂直清仓与批发", "400-800-0001", "杭州市滨江区1号仓", FIXED_NOW), -1L);
            tx.save(new MixedBatchPolicy(
                    "mix_1", 0, "m_1", MixedThresholdType.QUANTITY.name(), 20L, true, "件", true), -1L);

            var tiers = List.of(
                    new WholesaleOffer.Tier(1, 1200L),
                    new WholesaleOffer.Tier(10, 1000L));
            tx.save(new WholesaleOffer(
                    "wh_1", 0, "m_1", "spu_1", "SKU-WH1", "批发工业品一号", "GENERAL", "件",
                    2, 1, tiers, "mix_1", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 300L,
                    "规格说明", List.of("ev_wh_1"), Map.of("型号", "M8"),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW, "wh_1"), -1L);
            tx.save(new InventoryItem("wh_1", 0, "m_1", 50, 5, 10, true), -1L);
            tx.save(new Listing(
                    "wh_1", 0, "m_1", MarketScene.WHOLESALE.name(), "wh_1", 1L,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW), -1L);

            tx.save(new WholesaleOffer(
                    "wh_2", 0, "m_1", "spu_1", "SKU-WH2", "批发工业品二号", "GENERAL", "件",
                    2, 1, tiers, "mix_1", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 300L,
                    "规格说明", List.of("ev_wh_2"), Map.of("型号", "M10"),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW, "wh_2"), -1L);
            tx.save(new InventoryItem("wh_2", 0, "m_1", 30, 0, 5, true), -1L);
            tx.save(new Listing(
                    "wh_2", 0, "m_1", MarketScene.WHOLESALE.name(), "wh_2", 1L,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW), -1L);

            var disclosure = new Disclosure(
                    DisclosureCondition.USED_EQUIPMENT.name(), "轻微划痕", 2024, "杭州仓",
                    List.of("ev_cl_1"), "当面点清", "清仓不退换", "v1");
            tx.save(new ClearanceLot(
                    "cl_1", 0, "m_1", "清仓尾货一号", "GENERAL", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-1", "主机", 1, "台")),
                    25000L, true, disclosure, Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 500L,
                    FIXED_NOW.plus(Duration.ofDays(7)),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW, "cl_1"), -1L);
            tx.save(new InventoryItem("cl_1", 0, "m_1", 10, 0, 1, false), -1L);
            tx.save(new Listing(
                    "cl_1", 0, "m_1", MarketScene.CLEARANCE.name(), "cl_1", 1L,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW), -1L);
            return null;
        });
    }

    static final class CountingCatalogUnitOfWork extends MemoryUnitOfWork.DelegatingUnitOfWork {
        private final CatalogUnitOfWork delegate;
        private final AtomicInteger readOnlyCalls = new AtomicInteger();
        private final AtomicInteger readCatalogCalls = new AtomicInteger();

        CountingCatalogUnitOfWork(CatalogUnitOfWork delegate) {
            super(delegate);
            this.delegate = delegate;
        }

        void reset() {
            readOnlyCalls.set(0);
            readCatalogCalls.set(0);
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

    private static final class FailingCacheManager implements CacheManager {
        @Override
        public Cache getCache(String name) {
            return new Cache() {
                @Override
                public String getName() {
                    return name;
                }

                @Override
                public Object getNativeCache() {
                    return this;
                }

                @Override
                public ValueWrapper get(Object key) {
                    throw new IllegalStateException("simulated redis outage on get");
                }

                @Override
                public <T> T get(Object key, Class<T> type) {
                    throw new IllegalStateException("simulated redis outage on get");
                }

                @Override
                public <T> T get(Object key, Callable<T> valueLoader) {
                    throw new IllegalStateException("simulated redis outage on get");
                }

                @Override
                public void put(Object key, Object value) {
                    throw new IllegalStateException("simulated redis outage on put");
                }

                @Override
                public void evict(Object key) {
                    throw new IllegalStateException("simulated redis outage on evict");
                }

                @Override
                public void clear() {
                    throw new IllegalStateException("simulated redis outage on clear");
                }
            };
        }

        @Override
        public Collection<String> getCacheNames() {
            return List.of(
                    MarketCacheNames.CATEGORIES,
                    MarketCacheNames.SHOP,
                    MarketCacheNames.CATALOG_DETAIL,
                    MarketCacheNames.CATALOG_LIST);
        }
    }
}
