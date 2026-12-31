package com.yifulu.market.cases;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.PortalHomeResponseDTO;
import com.yifulu.market.app.spring.MarketCacheConfig;
import com.yifulu.market.cases.catalog.CatalogQueryService;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.cases.catalog.PortalHomePublicCacheService;
import com.yifulu.market.cases.catalog.PortalHomeQueryService;
import com.yifulu.market.cases.commerce.FrequentPurchaseQueryService;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.cases.identity.IdentityQueryService;
import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.merchant.SupplierReconciliationQueryService;
import com.yifulu.market.cases.operations.CommandReceiptQueryService;
import com.yifulu.market.cases.operations.DashboardQueryService;
import com.yifulu.market.cases.operations.QueryFacade;
import com.yifulu.market.cases.operations.ResourceQueryService;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.DisclosureCondition;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.fulfillment.model.valobj.WechatShippingSyncState;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.job.SchedulerHeartbeat;
import io.netty.buffer.ByteBuf;
import java.io.IOException;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.redisson.client.codec.Codec;
import org.redisson.client.handler.State;
import org.springframework.cache.CacheManager;
import org.springframework.cache.concurrent.ConcurrentMapCacheManager;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.transaction.annotation.Transactional;

/**
 * 覆盖 Wave 1 P0 稳定性与缓存回归：
 * <ul>
 *   <li>#10 {@link PortalHomeQueryService} 去除外层 {@code @Transactional}、公开区块外部代理缓存命中/键隔离/联动驱逐与
 *       {@code loadSoldCounts} 免重复大查；</li>
 *   <li>#13 {@link SchedulerHeartbeat} 按作业独立心跳及 {@link WechatShippingSyncCases#sweep()} 游标防队头饥饿与免 PII 重查。</li>
 * </ul>
 */
class PortalHomeCacheAndRuntimeTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-07-01T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);

    static class PortalHomeSpringCacheConfig {
        @Bean
        MemoryUnitOfWork memoryUnitOfWork() {
            var uow = new MemoryUnitOfWork();
            seedPortalCatalog(uow);
            return uow;
        }

        @Bean
        ObservingUnitOfWork observingUow(MemoryUnitOfWork delegate) {
            return new ObservingUnitOfWork(delegate);
        }

        @Bean
        CaseSupport caseSupport(ObservingUnitOfWork observingUow) {
            return new CaseSupport(
                    observingUow,
                    new StrictJacksonJsonCodec(),
                    new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                    FIXED_CLOCK,
                    Settings.local());
        }

        @Bean
        CatalogQueryService catalogQueryService(CaseSupport support, ObservingUnitOfWork observingUow) {
            return new CatalogQueryService(support, observingUow);
        }

        @Bean
        QueryFacade queryFacade(CaseSupport support, CatalogQueryService catalogQueryService) {
            return new QueryFacade(
                    new IdentityQueryService(support),
                    catalogQueryService,
                    new DashboardQueryService(support),
                    new ResourceQueryService(support, new ReadAccessPolicy(support)),
                    new SupplierReconciliationQueryService(support),
                    new CommandReceiptQueryService(support));
        }

        @Bean
        FrequentPurchaseQueryService frequentPurchaseQueryService(CaseSupport support) {
            return new FrequentPurchaseQueryService(support);
        }

        @Bean
        PortalHomePublicCacheService portalHomePublicCacheService(QueryFacade queries, CaseSupport support) {
            return new PortalHomePublicCacheService(queries, support);
        }

        @Bean
        PortalHomeQueryService portalHomeQueryService(
                PortalHomePublicCacheService publicCache,
                CaseSupport support,
                FrequentPurchaseQueryService frequentPurchases) {
            return new PortalHomeQueryService(publicCache, support, frequentPurchases);
        }

        @Bean
        CacheManager cacheManager() {
            return new ConcurrentMapCacheManager(
                    MarketCacheNames.CATEGORIES,
                    MarketCacheNames.SHOP,
                    MarketCacheNames.CATALOG_DETAIL,
                    MarketCacheNames.CATALOG_LIST,
                    MarketCacheNames.PORTAL_HOME);
        }
    }

    @Test
    void portalHomeHasNoOuterTransactionCachesPublicSectionEvictsOnWritesAndSkipsRedundantOfferLotLookup()
            throws IOException {
        // #10 防双连接池死锁：PortalHomeQueryService 与 PortalHomePublicCacheService 均不得声明类级 @Transactional
        assertNull(PortalHomeQueryService.class.getAnnotation(Transactional.class));
        assertNull(PortalHomePublicCacheService.class.getAnnotation(Transactional.class));

        // 缓存键隔离：enabledScenes / allowedSellerTypes / liveMode 变更必须映射到不同键
        Settings base = Settings.local();
        Settings wholesaleOnly = new Settings(
                false, base.categories(), true, true, "REF", "REF",
                base.reservationTtl(), base.quoteTtl(), base.afterSalesReviewTtl(),
                base.bankReservationTtl(), base.bankVoucherUploadTtl(),
                Set.of(MarketScene.WHOLESALE), base.allowedSellerTypes(), true);
        Settings selfOnly = new Settings(
                false, base.categories(), true, true, "REF", "REF",
                base.reservationTtl(), base.quoteTtl(), base.afterSalesReviewTtl(),
                base.bankReservationTtl(), base.bankVoucherUploadTtl(),
                base.enabledScenes(), Set.of(SellerType.SELF_OPERATED), true);
        Settings liveSettings = new Settings(
                true, base.categories(), false, false, "REF", "REF",
                base.reservationTtl(), base.quoteTtl(), base.afterSalesReviewTtl(),
                base.bankReservationTtl(), base.bankVoucherUploadTtl(),
                base.enabledScenes(), base.allowedSellerTypes(), true);
        assertNotEquals(MarketCacheNames.portalHomeKey(base), MarketCacheNames.portalHomeKey(wholesaleOnly));
        assertNotEquals(MarketCacheNames.portalHomeKey(base), MarketCacheNames.portalHomeKey(selfOnly));
        assertNotEquals(MarketCacheNames.portalHomeKey(base), MarketCacheNames.portalHomeKey(liveSettings));

        try (var ctx = new AnnotationConfigApplicationContext(
                MarketCacheConfig.class, PortalHomeSpringCacheConfig.class)) {
            var uow = ctx.getBean(ObservingUnitOfWork.class);
            var portalHome = ctx.getBean(PortalHomeQueryService.class);
            var publicCache = ctx.getBean(PortalHomePublicCacheService.class);
            var cacheManager = ctx.getBean(CacheManager.class);

            PortalHomeResponseDTO first = portalHome.loadHome(null);
            assertEquals(1, first.dualChannels().wholesaleCount());
            assertEquals(1, first.dualChannels().clearanceCount());
            assertEquals(12, first.hotRankings().get(0).soldCount());
            assertEquals(0, uow.readOnlyOfferOrLotFindAllCalls.get(),
                    "loadSoldCounts must resolve default 1:1 InventoryItem without re-fetching WholesaleOffer/ClearanceLot");
            int readOnlyAfterFirst = uow.readOnlyCalls.get();
            int readCatalogAfterFirst = uow.readCatalogCalls.get();

            // 二次访问走外部代理命中 PORTAL_HOME 缓存，零 DB 调用
            PortalHomeResponseDTO second = portalHome.loadHome(null);
            assertEquals(first.hotRankings(), second.hotRankings());
            assertEquals(readOnlyAfterFirst, uow.readOnlyCalls.get());
            assertEquals(readCatalogAfterFirst, uow.readCatalogCalls.get());

            // CATEGORY_SAVE / MERCHANT_STOREFRONT / evictCatalogProjections 均联动驱逐 PORTAL_HOME
            for (Runnable evictor : List.<Runnable>of(
                    () -> MarketCacheNames.evictCatalogProjections(cacheManager),
                    () -> MarketCacheNames.evictAfterCommand(
                            cacheManager, CommandId.CATEGORY_SAVE.receiptAction(), null, "GENERAL", ""),
                    () -> MarketCacheNames.evictAfterCommand(
                            cacheManager, CommandId.MERCHANT_STOREFRONT.receiptAction(), null, "m_1", "m_1"))) {
                int before = uow.readOnlyCalls.get();
                evictor.run();
                portalHome.loadHome(null);
                assertTrue(uow.readOnlyCalls.get() > before, "PORTAL_HOME must reload after eviction");
            }

            // Redis JSON 编解码器往返兼容性校验
            Codec codec = MarketCacheConfig.createCacheCodec();
            PortalHomePublicCacheService.PublicPortalHomeSnapshot snap = publicCache.loadPublic(base);
            ByteBuf encoded = codec.getValueEncoder().encode(snap);
            try {
                Object decoded = codec.getValueDecoder().decode(encoded, new State());
                assertEquals(snap, decoded);
            } finally {
                encoded.release();
            }
        }
    }

    @Test
    void schedulerHeartbeatTracksPerJobStalenessIndependently() {
        var heartbeat = new SchedulerHeartbeat(DiagnosticLogPort.NOOP, 30_000L, 3_600_000L);
        heartbeat.runIsolated("expire", () -> {
        });
        heartbeat.runIsolated("wechatShipping.sweep", () -> {
        });
        assertTrue(heartbeat.healthy());
        assertTrue(heartbeat.healthy("expire"));
        assertTrue(heartbeat.healthy("wechatShipping.sweep"));

        // 仅令 wechatShipping.sweep 超时，即便 expire 持续续跳，整体探针与单作业状态均必须降级
        heartbeat.recordHeartbeatForTest("wechatShipping.sweep", System.currentTimeMillis() - 200_000L);
        heartbeat.beat("expire");
        assertFalse(heartbeat.healthy(), "Stalled single job must degrade overall scheduler health");
        assertFalse(heartbeat.healthy("wechatShipping.sweep"));
        assertTrue(heartbeat.healthy("expire"));

        // retention.cleanup 使用 1 小时独立窗口，3 分钟未跑不会误报
        heartbeat.recordHeartbeatForTest("wechatShipping.sweep", System.currentTimeMillis());
        heartbeat.recordHeartbeatForTest(SchedulerHeartbeat.JOB_RETENTION_CLEANUP,
                System.currentTimeMillis() - 180_000L);
        assertTrue(heartbeat.healthy(), "Hourly cleanup job must use cleanup-delay staleness window");
    }

    @Test
    void schedulerHeartbeatHonorsCustomSlowWechatJobDelaysWithoutFalseUnhealthy() {
        // 默认作业周期 30s（窗口 150s），但 wechat.sweep / wechatShipping.sweep 配置为 5 分钟（窗口 960s）
        var heartbeat = new SchedulerHeartbeat(
                DiagnosticLogPort.NOOP, 30_000L, 3_600_000L, 300_000L, 300_000L);
        long now = System.currentTimeMillis();
        heartbeat.beat("expire");
        heartbeat.recordHeartbeatForTest(SchedulerHeartbeat.JOB_WECHAT_RECONCILE, now - 200_000L);
        heartbeat.recordHeartbeatForTest(SchedulerHeartbeat.JOB_WECHAT_SHIPPING, now - 200_000L);

        assertTrue(heartbeat.healthy(), "Custom 5-min wechat delays must not trigger false unhealthy after 200s");
        assertTrue(heartbeat.healthy(SchedulerHeartbeat.JOB_WECHAT_RECONCILE));
        assertTrue(heartbeat.healthy(SchedulerHeartbeat.JOB_WECHAT_SHIPPING));

        // 超过自身 960s 独立窗口后仍应正确降级
        heartbeat.recordHeartbeatForTest(SchedulerHeartbeat.JOB_WECHAT_SHIPPING, now - 1_000_000L);
        assertFalse(heartbeat.healthy(), "Wechat shipping job exceeding its own 960s window must degrade health");
        assertFalse(heartbeat.healthy(SchedulerHeartbeat.JOB_WECHAT_SHIPPING));
        assertTrue(heartbeat.healthy(SchedulerHeartbeat.JOB_WECHAT_RECONCILE));
    }

    @Test
    void wechatShippingSweepCursorSkipsHeadOfLineBlockedItemsAndSkipsUserLookupWhenOpenIdPresent() {
        var uow = new MemoryUnitOfWork();
        var userLookups = new AtomicInteger();
        var countingUow = new MemoryUnitOfWork.DelegatingUnitOfWork(uow) {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                return uow.transact(tx -> work.apply(wrapCountingUserGets(tx, userLookups)));
            }
        };

        // 55 条到期记录：前 52 条缺少 payerOpenId 阻塞（> DUE_BATCH_SIZE=50），后 3 条携带 payerOpenId 可正常上报
        uow.transact(tx -> {
            tx.save(new UserAccount("u_no_open", 0, "no_open", "h", "", Set.of(), true), -1L);
            tx.save(new UserAccount("u_has_open", 0, "has_open", "h", "wx_u_open", Set.of(), true), -1L);
            for (int i = 1; i <= 55; i++) {
                boolean deliverable = i > 52;
                String orderId = String.format(Locale.ROOT, "ord_wx_%03d", i);
                String shipId = String.format(Locale.ROOT, "sh_wx_%03d", i);
                String buyerId = deliverable ? "u_has_open" : "u_no_open";
                var line = new OrderLine("ln_1", "off_1", "off_1", 0, "批发商品", 1, 1000, "TIER", "{}", "");
                var order = new TradeOrder(
                        orderId, 0, buyerId, "m_1", "WHOLESALE", List.of(line),
                        1000, 0, 1000, new Delivery(DeliveryMethod.SHIP, "张三", "13800138000", "义乌"),
                        "payee_1", "ACTIVE", "PAID", Map.of("ln_1", 1), Map.of(), RefundBudget.empty(),
                        FIXED_NOW, FIXED_NOW.plusSeconds(3600));
                tx.save(order, -1L);
                tx.save(new Shipment(
                        shipId, 0, buyerId, "m_1", orderId, DeliveryMethod.SHIP,
                        Map.of("ln_1", 1), Map.of(), "顺丰速运", "SF" + i, null, null, "", "SHIPPED",
                        FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL", "SF", "", 0, "", "", Map.of(),
                        Set.of(), FIXED_NOW, ""), -1L);
                tx.save(new WechatShippingSync(
                        WechatShippingSync.idForShipment(shipId), 0, buyerId, "m_1", orderId, shipId,
                        "pay_" + orderId, "wx_tx_" + i, 1, "SF", "SF" + i,
                        WechatShippingSyncState.PENDING.name(), 0, "", "",
                        FIXED_NOW.minusSeconds(100 - i), null, FIXED_NOW,
                        deliverable ? "openid_snap_" + i : ""), -1L);
            }
            return null;
        });

        List<String> uploadedShipments = new ArrayList<>();
        WechatShippingPort port = new WechatShippingPort() {
            @Override
            public boolean configured() {
                return true;
            }

            @Override
            public boolean simulator() {
                return false;
            }

            @Override
            public UploadResult upload(UploadCommand command) {
                uploadedShipments.add(command.shipmentId());
                return new UploadResult(true, 0, "ok", "trace_" + command.shipmentId());
            }
        };

        var support = new CaseSupport(
                countingUow,
                new StrictJacksonJsonCodec(),
                new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                FIXED_CLOCK,
                Settings.local());
        var cases = new WechatShippingSyncCases(support, port);

        Map<String, Integer> result = cases.sweep();
        assertEquals(3, result.get("synced"), "Cursor pagination must skip 52 blocked head items and deliver tail 3");
        assertEquals(52, result.get("skipped"));
        assertEquals(List.of("sh_wx_053", "sh_wx_054", "sh_wx_055"), uploadedShipments);
        // 前 52 条因无 payerOpenId 回查了 UserAccount；后 3 条自带 payerOpenId 绝不触发额外 UserAccount 查询
        assertEquals(52, userLookups.get(),
                "prepareUpload must skip UserAccount lookup (and phone_enc decryption) when payerOpenId is already set");
    }

    private static Repository wrapCountingUserGets(Repository delegate, AtomicInteger userGets) {
        return (Repository) Proxy.newProxyInstance(
                Repository.class.getClassLoader(),
                new Class<?>[]{Repository.class},
                (proxy, method, args) -> {
                    if (("get".equals(method.getName()) || "find".equals(method.getName()))
                            && args != null && args.length >= 1 && args[0] == UserAccount.class) {
                        userGets.incrementAndGet();
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (java.lang.reflect.InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }

    private static void seedPortalCatalog(MemoryUnitOfWork uow) {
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
            var tiers = List.of(new WholesaleOffer.Tier(1, 1200L), new WholesaleOffer.Tier(10, 1000L));
            tx.save(new WholesaleOffer(
                    "wh_1", 0, "m_1", "spu_1", "SKU-WH1", "批发工业品一号", "GENERAL", "件",
                    2, 1, tiers, "", Set.of(DeliveryMethod.SHIP), 300L,
                    "规格说明", List.of("ev_wh_1"), Map.of("型号", "M8"),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW, "wh_1"), -1L);
            tx.save(new InventoryItem("wh_1", 0, "m_1", 50, 5, 12, true), -1L);
            tx.save(new Listing(
                    "wh_1", 0, "m_1", MarketScene.WHOLESALE.name(), "wh_1", 1L,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW), -1L);

            var disclosure = new Disclosure(
                    DisclosureCondition.USED_EQUIPMENT.name(), "轻微划痕", 2024, "杭州仓",
                    List.of("ev_cl_1"), "当面点清", "清仓不退换", "v1");
            tx.save(new ClearanceLot(
                    "cl_1", 0, "m_1", "清仓尾货一号", "GENERAL", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-1", "主机", 1, "台")),
                    25000L, true, disclosure, Set.of(DeliveryMethod.SHIP), 500L,
                    FIXED_NOW.plus(Duration.ofDays(7)),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW, "cl_1"), -1L);
            tx.save(new InventoryItem("cl_1", 0, "m_1", 10, 0, 3, false), -1L);
            tx.save(new Listing(
                    "cl_1", 0, "m_1", MarketScene.CLEARANCE.name(), "cl_1", 1L,
                    ListingState.PUBLISHED.name(), "approved", FIXED_NOW), -1L);
            return null;
        });
    }

    static final class ObservingUnitOfWork extends MemoryUnitOfWork.DelegatingUnitOfWork {
        private final MemoryUnitOfWork delegate;
        final AtomicInteger readOnlyCalls = new AtomicInteger();
        final AtomicInteger readCatalogCalls = new AtomicInteger();
        final AtomicInteger readOnlyOfferOrLotFindAllCalls = new AtomicInteger();

        ObservingUnitOfWork(MemoryUnitOfWork delegate) {
            super(delegate);
            this.delegate = delegate;
        }

        @Override
        public <T> T readOnly(Function<ReadRepository, T> work) {
            readOnlyCalls.incrementAndGet();
            return delegate.readOnly(tx -> work.apply(wrapReadRepo(tx)));
        }

        @Override
        public <T> T readCatalog(Function<CatalogReadRepository, T> work) {
            readCatalogCalls.incrementAndGet();
            return delegate.readCatalog(work);
        }

        private ReadRepository wrapReadRepo(ReadRepository tx) {
            return (ReadRepository) Proxy.newProxyInstance(
                    ReadRepository.class.getClassLoader(),
                    new Class<?>[]{ReadRepository.class},
                    (proxy, method, args) -> {
                        if ("findAll".equals(method.getName()) && args != null && args.length >= 2) {
                            if (args[0] == WholesaleOffer.class || args[0] == ClearanceLot.class) {
                                Collection<?> ids = (Collection<?>) args[1];
                                if (!ids.isEmpty()) {
                                    readOnlyOfferOrLotFindAllCalls.incrementAndGet();
                                }
                            }
                        }
                        try {
                            return method.invoke(tx, args);
                        } catch (java.lang.reflect.InvocationTargetException ex) {
                            throw ex.getTargetException();
                        }
                    });
        }
    }
}
