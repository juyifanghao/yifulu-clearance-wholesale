package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.mybatis.catalog.CatalogInventoryMysqlFixture;
import com.yifulu.market.app.mybatis.catalog.CatalogInventoryMysqlFixture.SeedAnchor;
import com.yifulu.market.domain.catalog.adapter.repository.ListingCatalogEntry;
import com.yifulu.market.domain.catalog.adapter.repository.ListingCatalogIndex;
import com.yifulu.market.domain.catalog.adapter.repository.PublishedCatalogFilter;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.inventory.model.valobj.StockReservationState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.catalog.CatalogInventoryMappers;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisCatalogRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisInventoryRelationalRepository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.Test;

/**
 * 业务域 #3（类目、挂牌、清仓、批发、混批、库存与预占）真实 MySQL 8.0 关系型仓储与并发防超卖集成测试。
 *
 * <p>验证清单：
 * <ol>
 *   <li>Flyway V1–V4 建表迁移与 {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)} 零插件守卫；</li>
 *   <li>全量 7 个聚合（含子表、跨商家隔离、公开目录过滤、低库存检索、历史字段禁入与 DB CHECK 约束）真实读写；</li>
 *   <li>真实 MySQL 8 线程 {@code CyclicBarrier} 并发 {@code TAKE_ALL} 抢占 100% 防超卖防一物二卖；</li>
 *   <li>交叉顺序多商品 {@code batch FOR UPDATE} 并发压测 100% 零死锁；</li>
 *   <li>超时活动预占扫描、{@code RESERVED -> RELEASED/CONFIRMED} 单向状态机、并发确认/释放互斥与库存三量守恒；</li>
 *   <li>全量 44 条 {@code catalog/} 语句真实 MySQL {@link MyBatisExplainGate} 零 {@code ALL} / 零 {@code index} 门禁。</li>
 * </ol>
 */
class CatalogInventoryRelationalMySqlIT {
    private static final int EXPECTED_EXPLAINABLE_STATEMENTS = 44;

    @Test
    void fullCatalogInventoryRelationalLifecycleConcurrencyAndExplainGateOnRealMysql() throws Exception {
        try (CatalogInventoryMysqlFixture fixture = CatalogInventoryMysqlFixture.openAndMigrate()) {
            SeedAnchor anchor = fixture.seedRealisticDataset();
            SqlSessionFactory sessionFactory = MyBatisConfigurationGuard.buildGuardedSessionFactory(
                    fixture.dataSource(), CatalogInventoryMappers.all());
            MyBatisConfigurationGuard.verify(sessionFactory);

            // 1) 全量 7 个聚合读写往返、跨商家防混淆代理人隔离、乐观锁冲突与历史字段禁用
            verifyCategoryRoundTrip(sessionFactory);
            verifyClearanceLotRoundTripAndTenantIsolation(sessionFactory, anchor);
            verifyMixedPolicyAndWholesaleOfferRoundTrip(sessionFactory, anchor);
            verifyListingRoundTripAndQueries(sessionFactory, anchor);
            verifyInventoryLowStockLegacyBanAndDbCheckConstraints(sessionFactory, fixture, anchor);

            // 2) 场景 A：TAKE_ALL 整批清仓 8 线程 CyclicBarrier 并发抢占防超卖与防一物二卖
            verifyTakeAllEightThreadConcurrentReservation(sessionFactory, anchor);

            // 3) 场景 B：多商品 batch FOR UPDATE 交叉顺序并发压测 100% 零死锁
            verifyCrossOrderBatchForUpdateZeroDeadlock(sessionFactory, anchor);

            // 4) 场景 C：超时活动预占扫描 + RESERVED -> RELEASED/CONFIRMED 单向不可逆 + 并发确认/释放互斥
            verifyReservationExpiryAndUnidirectionalStateMachine(sessionFactory, anchor);

            // 5) 回归测试：InnoDB REPEATABLE READ 主子表当前读一致性、大小写不匹配与重复键防 NPE 守卫
            verifyRepeatableReadCurrentReadAndCaseMismatchGuards(sessionFactory, anchor);

            // 6) 回归测试：confirm/release 与同商品 reserveStock 并发防间隙锁死锁（表尾 supremum + 表中间相邻间隙）
            verifyConcurrentConfirmReleaseVsReserveStockZeroDeadlock(sessionFactory, anchor);

            // 7) 全量 MyBatisExplainGate 零全表扫描(ALL) / 零全索引扫描(index) 门禁
            verifyAllCatalogInventoryStatementsPassExplainGate(sessionFactory, fixture, anchor);
        }
    }

    private void verifyCategoryRoundTrip(SqlSessionFactory sessionFactory) {
        try (SqlSession session = sessionFactory.openSession(false)) {
            var repo = new MyBatisCatalogRelationalRepository(session).categories();
            var created = new Category(
                    "COLD_CHAIN", 0L, "COLD_CHAIN", "冷链设备", "",
                    Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 5, true);
            Category saved = repo.upsertWithOptimisticLock(created, 0L);
            assertEquals(0L, saved.version());

            Category loaded = repo.findByCode("COLD_CHAIN").orElseThrow();
            assertEquals("冷链设备", loaded.name());
            assertEquals(Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), loaded.scenes());

            var duplicateCreate = new Category(
                    "COLD_CHAIN", 0L, "COLD_CHAIN", "重复覆盖类目", "",
                    Set.of(MarketScene.CLEARANCE), 9, true);
            BusinessException duplicateConflict = assertThrows(
                    BusinessException.class,
                    () -> repo.upsertWithOptimisticLock(duplicateCreate, 0L));
            assertEquals(CommonErrorCode.VERSION_CONFLICT, duplicateConflict.errorCode().orElse(null));

            Category updatedInput = loaded.update("商用冷链设备", "", Set.of(MarketScene.WHOLESALE), 3, true);
            Category updated = repo.upsertWithOptimisticLock(updatedInput, 0L);
            assertEquals(1L, updated.version());

            BusinessException conflict = assertThrows(
                    BusinessException.class,
                    () -> repo.upsertWithOptimisticLock(updatedInput, 0L));
            assertEquals(CommonErrorCode.VERSION_CONFLICT, conflict.errorCode().orElse(null));

            List<Category> enabled = repo.listEnabled();
            assertFalse(enabled.isEmpty());
            assertEquals("COLD_CHAIN", enabled.get(0).code(), "sort_order=3 的新启用类目应排在首位");
            assertTrue(enabled.stream().allMatch(Category::enabled));
            session.commit();
        }
    }

    private void verifyClearanceLotRoundTripAndTenantIsolation(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor) {
        try (SqlSession session = sessionFactory.openSession(false)) {
            var repo = new MyBatisCatalogRelationalRepository(session).clearanceLots();
            var disclosure = new Disclosure(
                    "USED_EQUIPMENT", "边角轻微磨损", 2025, "浙江慈溪保税仓",
                    List.of("oss://pub/lot/rt/1.jpg", "oss://pub/lot/rt/2.jpg"),
                    "付款后 24 小时发货", "清仓特价不支持无理由退货", "v2026.2",
                    "商家承诺具备合法处置权");
            var lot = new ClearanceLot(
                    "lot_rt_001", 0L, anchor.merchantId(), "代发清仓制冷柜整批", anchor.categoryCode(),
                    "TAKE_ALL",
                    List.of(
                            new ClearanceLot.AssetLine("sn-001", "商用双门冷柜", 2, "台"),
                            new ClearanceLot.AssetLine("sn-002", "不锈钢操作台", 1, "张")),
                    288_000L, true, disclosure, Set.of(DeliveryMethod.SHIP), 4_500L,
                    anchor.baseInstant().plusSeconds(86_400),
                    FulfillmentMode.SUPPLIER_DROPSHIP, anchor.supplierId(), "SUP-SKU-88", 190_000L);
            repo.insert(lot);

            ClearanceLot loaded = repo.findById("lot_rt_001").orElseThrow();
            assertEquals(lot, loaded);
            assertTrue(repo.findByIdAndMerchantId("lot_rt_001", anchor.merchantId()).isPresent());
            assertTrue(repo.findByIdAndMerchantId("lot_rt_001", anchor.otherMerchantId()).isEmpty(),
                    "跨商家 findByIdAndMerchantId 必须返回空以防止混淆代理人越权");

            var nextDisclosure = new Disclosure(
                    "DISPLAY_SAMPLE", "仅拆封展示", 2025, "浙江慈溪保税仓",
                    List.of("oss://pub/lot/rt/3.jpg"),
                    "付款后 24 小时发货", "清仓特价不支持无理由退货", "v2026.2",
                    "商家承诺具备合法处置权");
            var revised = new ClearanceLot(
                    lot.id(), 1L, lot.merchantId(), "代发清仓制冷柜整批（调价）", lot.category(),
                    "TAKE_ALL",
                    List.of(new ClearanceLot.AssetLine("sn-003", "商用双门冷柜Pro", 3, "台")),
                    268_000L, false, nextDisclosure, Set.of(DeliveryMethod.SHIP), 3_000L,
                    lot.expiresAt(), FulfillmentMode.SUPPLIER_DROPSHIP, anchor.supplierId(), "SUP-SKU-89", 180_000L);
            ClearanceLot afterUpdate = repo.updateWithOptimisticLock(revised, 0L);
            assertEquals(1L, afterUpdate.version());
            ClearanceLot reloaded = repo.findById("lot_rt_001").orElseThrow();
            assertEquals(1, reloaded.assets().size());
            assertEquals("sn-003", reloaded.assets().get(0).assetRef());
            assertEquals(List.of("oss://pub/lot/rt/3.jpg"), reloaded.disclosure().images());

            BusinessException conflict = assertThrows(
                    BusinessException.class,
                    () -> repo.updateWithOptimisticLock(revised, 0L));
            assertEquals(CommonErrorCode.VERSION_CONFLICT, conflict.errorCode().orElse(null));
            session.commit();
        }
    }

    private void verifyMixedPolicyAndWholesaleOfferRoundTrip(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor) {
        try (SqlSession session = sessionFactory.openSession(false)) {
            var catalog = new MyBatisCatalogRelationalRepository(session);
            var policy = new MixedBatchPolicy(
                    "mp_rt_001", 0L, anchor.merchantId(), "AMOUNT", 80_000L, true, null, true);
            MixedBatchPolicy insertedPolicy = catalog.mixedBatchPolicies().insert(policy);
            assertEquals("", insertedPolicy.quantityUnit(), "insert 返回值 quantityUnit 应与落库值一致规范化为空串");
            assertEquals(insertedPolicy, catalog.mixedBatchPolicies().findById("mp_rt_001").orElseThrow());
            assertTrue(catalog.mixedBatchPolicies()
                    .findByIdAndMerchantId("mp_rt_001", anchor.otherMerchantId()).isEmpty());

            var updatedPolicy = new MixedBatchPolicy(
                    "mp_rt_001", 1L, anchor.merchantId(), "QUANTITY", 15L, true, "箱", true);
            MixedBatchPolicy savedPolicy = catalog.mixedBatchPolicies().updateWithOptimisticLock(updatedPolicy, 0L);
            assertEquals(1L, savedPolicy.version());
            assertEquals(CommonErrorCode.VERSION_CONFLICT,
                    assertThrows(BusinessException.class,
                            () -> catalog.mixedBatchPolicies().updateWithOptimisticLock(updatedPolicy, 0L))
                            .errorCode().orElse(null));

            var offer = new WholesaleOffer(
                    "offer_rt_001", 0L, anchor.merchantId(), "SPU_RT_001", "SKU-RT-01",
                    "加厚商用打包盒", anchor.categoryCode(), "箱", 5, 5,
                    List.of(new WholesaleOffer.Tier(1, 5200L), new WholesaleOffer.Tier(20, 4600L)),
                    "mp_rt_001", Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 1200L,
                    "食品级耐高温材质", List.of("oss://pub/ws/1.jpg", "oss://pub/ws/2.jpg"),
                    Map.of("容量", "1000ml", "材质", "PP5"));
            catalog.wholesaleOffers().insert(offer);
            assertEquals(offer, catalog.wholesaleOffers().findById("offer_rt_001").orElseThrow());
            assertTrue(catalog.wholesaleOffers()
                    .findByIdAndMerchantId("offer_rt_001", anchor.otherMerchantId()).isEmpty());

            WholesaleOffer repriced = offer.reprice(10, 5, List.of(
                    new WholesaleOffer.Tier(1, 5000L),
                    new WholesaleOffer.Tier(30, 4200L)));
            WholesaleOffer updatedOffer = catalog.wholesaleOffers().updateWithOptimisticLock(repriced, 0L);
            assertEquals(1L, updatedOffer.version());
            WholesaleOffer reloadedOffer = catalog.wholesaleOffers().findById("offer_rt_001").orElseThrow();
            assertEquals(2, reloadedOffer.tiers().size());
            assertEquals(4200L, reloadedOffer.tiers().get(1).unitPriceCents());
            assertEquals("1000ml", reloadedOffer.specs().get("容量"));
            assertEquals(CommonErrorCode.VERSION_CONFLICT,
                    assertThrows(BusinessException.class,
                            () -> catalog.wholesaleOffers().updateWithOptimisticLock(repriced, 0L))
                            .errorCode().orElse(null));
            session.commit();
        }
    }

    private void verifyListingRoundTripAndQueries(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor) {
        try (SqlSession session = sessionFactory.openSession(false)) {
            var invRepo = new MyBatisInventoryRelationalRepository(session).items();
            var listingRepo = new MyBatisCatalogRelationalRepository(session).listings();

            // 为正常活跃商家与已暂停商家分别写入已发布挂牌，验证公开目录隔离。
            invRepo.insert(new InventoryItem("inv_pub_active", 0L, anchor.merchantId(), 50, 0, 0, true));
            invRepo.insert(new InventoryItem("inv_pub_susp", 0L, anchor.suspendedMerchantId(), 50, 0, 0, true));

            var activePending = new Listing(
                    "lst_rt_active", 0L, anchor.merchantId(), "WHOLESALE", "offer_rt_active",
                    1L, "PENDING_REVIEW", "", null, "inv_pub_active");
            listingRepo.insert(activePending, new ListingCatalogIndex("SPU_UNIQUE_99", anchor.categoryCode(),
                    "活跃商家在售批发", 4200L));

            Listing activePublished = activePending.review(true, "审核通过", 1L, anchor.baseInstant().plusSeconds(60));
            Listing persistedPublished = listingRepo.updateWithOptimisticLock(activePublished, 0L);
            assertEquals(1L, persistedPublished.version());
            assertEquals("PUBLISHED", listingRepo.findById("lst_rt_active").orElseThrow().state());

            var suspendedPublished = new Listing(
                    "lst_rt_susp", 0L, anchor.suspendedMerchantId(), "WHOLESALE", "offer_rt_susp",
                    1L, "PUBLISHED", "历史通过", anchor.baseInstant().plusSeconds(120), "inv_pub_susp");
            listingRepo.insert(suspendedPublished, new ListingCatalogIndex("SPU_UNIQUE_99", anchor.categoryCode(),
                    "暂停商家不可见商品", 3800L));

            // 公开目录检索：仅返回 state='PUBLISHED' 且商家 ACTIVE 的商品，且支持 spu_id 过滤。
            List<ListingCatalogEntry> publicEntries = listingRepo.listPublishedCatalog(
                    new PublishedCatalogFilter(MarketScene.WHOLESALE, anchor.categoryCode(), "SPU_UNIQUE_99", 20, 0));
            assertEquals(1, publicEntries.size());
            assertEquals("lst_rt_active", publicEntries.get(0).listing().id());
            assertEquals("SPU_UNIQUE_99", publicEntries.get(0).spuId());

            // 商家维度分页与平台审核分场景/全场景过滤
            List<ListingCatalogEntry> merchantPublished = listingRepo.listByMerchantAndState(
                    anchor.merchantId(), ListingState.PUBLISHED, MarketScene.WHOLESALE, 20, 0);
            assertTrue(merchantPublished.stream().anyMatch(e -> e.listing().id().equals("lst_rt_active")));

            List<ListingCatalogEntry> clearancePending = listingRepo.listForPlatformReview(
                    ListingState.PENDING_REVIEW, MarketScene.CLEARANCE, 20, 0);
            assertFalse(clearancePending.isEmpty());
            assertTrue(clearancePending.stream().allMatch(e -> e.listing().sceneEnum() == MarketScene.CLEARANCE));

            List<ListingCatalogEntry> allScenePending = listingRepo.listForPlatformReview(
                    ListingState.PENDING_REVIEW, null, 20, 0);
            assertTrue(allScenePending.size() >= clearancePending.size());
            session.commit();
        }
    }

    private void verifyInventoryLowStockLegacyBanAndDbCheckConstraints(
            SqlSessionFactory sessionFactory,
            CatalogInventoryMysqlFixture fixture,
            SeedAnchor anchor) throws SQLException {
        try (SqlSession session = sessionFactory.openSession(false)) {
            var invRepo = new MyBatisInventoryRelationalRepository(session).items();
            var resRepo = new MyBatisInventoryRelationalRepository(session).reservations();

            // 1) 历史包袱字段（frozenLegacyRestockQuota / legacySnapshot / legacyStocktake / stocktakeCandidates）严禁入库
            var legacyItem = new InventoryItem("inv_legacy_ban", 0L, anchor.merchantId(), 10, 0, 5, false, 0, 2);
            assertEquals(InventoryErrorCode.INVENTORY_INVARIANT,
                    assertThrows(BusinessException.class, () -> invRepo.insert(legacyItem))
                            .errorCode().orElse(null));

            var legacyRes = new StockReservation(
                    "res_legacy_ban", 0L, anchor.buyerId(), anchor.merchantId(),
                    Map.of(anchor.inventoryWholesaleId(), 1),
                    anchor.baseInstant().plusSeconds(600), "RESERVED",
                    Map.of(anchor.inventoryWholesaleId(), Set.of("legacy-unit-1")));
            assertEquals(InventoryErrorCode.INVENTORY_INVARIANT,
                    assertThrows(BusinessException.class, () -> resRepo.insert(legacyRes))
                            .errorCode().orElse(null));

            // 2) 低库存列表验证（按可用量升序、主键升序）
            invRepo.insert(new InventoryItem("inv_low_0", 0L, anchor.merchantId(), 2, 2, 1, true));
            invRepo.insert(new InventoryItem("inv_low_1", 0L, anchor.merchantId(), 4, 3, 1, true));
            List<InventoryItem> lowStock = invRepo.listLowStockByMerchant(anchor.merchantId(), 1, 10);
            assertTrue(lowStock.size() >= 2);
            assertEquals("inv_low_0", lowStock.get(0).id());
            assertEquals(0, lowStock.get(0).available());
            assertTrue(lowStock.stream().allMatch(item -> item.available() <= 1));
            session.commit();
        }

        // 3) 直接校验 MySQL CHECK 约束兜底：reserved > on_hand 与 refund_restock_quota > sold 必须被数据库拒绝
        try (Connection conn = fixture.dataSource().getConnection(); Statement stmt = conn.createStatement()) {
            assertThrows(SQLException.class, () -> stmt.executeUpdate(
                    "INSERT INTO inventory_item (id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota) "
                            + "VALUES ('inv_chk_bad1', 0, '" + anchor.merchantId() + "', 1, 2, 0, 0, 0)"));
            assertThrows(SQLException.class, () -> stmt.executeUpdate(
                    "INSERT INTO inventory_item (id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota) "
                            + "VALUES ('inv_chk_bad2', 0, '" + anchor.merchantId() + "', 5, 0, 1, 0, 2)"));
        }
    }

    /**
     * 场景 A：TAKE_ALL 整批清仓（onHand=1），8 个独立 JDBC 事务线程通过 CyclicBarrier 同时抢占预占。
     * 断言精确 1 个胜出、7 个因 OUT_OF_STOCK 干净失败、reserved==1、available==0、零超卖零死锁。
     */
    private void verifyTakeAllEightThreadConcurrentReservation(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor) throws Exception {
        String takeAllStockId = "inv_take_all_race";
        try (SqlSession setup = sessionFactory.openSession(false)) {
            new MyBatisInventoryRelationalRepository(setup).items()
                    .insert(new InventoryItem(takeAllStockId, 0L, anchor.merchantId(), 1, 0, 0, false));
            setup.commit();
        }

        int threads = 8;
        var barrier = new CyclicBarrier(threads);
        var succeeded = new AtomicInteger();
        var outOfStock = new AtomicInteger();
        var unexpectedErrors = new ArrayList<Throwable>();
        ExecutorService executor = Executors.newFixedThreadPool(threads);
        try {
            List<Future<Void>> futures = new ArrayList<>(threads);
            for (int i = 0; i < threads; i++) {
                final int idx = i;
                futures.add(executor.submit(() -> runTakeAllCompetitor(
                        sessionFactory, anchor, takeAllStockId, idx, barrier, succeeded, outOfStock,
                        unexpectedErrors)));
            }
            for (Future<Void> future : futures) {
                future.get(60, TimeUnit.SECONDS);
            }
        } finally {
            executor.shutdownNow();
            executor.awaitTermination(5, TimeUnit.SECONDS);
        }

        assertTrue(unexpectedErrors.isEmpty(), "8 线程 TAKE_ALL 并发抢占不得出现死锁或未预期异常: " + unexpectedErrors);
        assertEquals(1, succeeded.get(), "TAKE_ALL 整批清仓仅允许精确 1 个线程抢占成功");
        assertEquals(threads - 1, outOfStock.get(), "其余 7 个线程必须全部因库存不足干净失败");

        try (SqlSession verify = sessionFactory.openSession(true)) {
            InventoryItem finalItem = new MyBatisInventoryRelationalRepository(verify).items()
                    .findById(takeAllStockId).orElseThrow();
            assertEquals(1, finalItem.onHand());
            assertEquals(1, finalItem.reserved(), "预占量必须精确等于 1");
            assertEquals(0, finalItem.available(), "剩余可售量必须精确归零");
            assertEquals(0, finalItem.sold());
        }
    }

    private Void runTakeAllCompetitor(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor,
            String stockId,
            int threadIdx,
            CyclicBarrier barrier,
            AtomicInteger succeeded,
            AtomicInteger outOfStock,
            List<Throwable> unexpectedErrors) {
        String buyerId = String.format("u_%03d", threadIdx + 1);
        String resId = "res_takeall_" + threadIdx;
        try (SqlSession session = sessionFactory.openSession(false)) {
            // 先拿到真实 JDBC 连接再在屏障处齐发，确保 8 事务在 InnoDB 行锁上真实碰撞。
            session.getConnection();
            barrier.await(30, TimeUnit.SECONDS);
            var repo = new MyBatisInventoryRelationalRepository(session);
            repo.reserveStock(
                    resId,
                    buyerId,
                    anchor.merchantId(),
                    Map.of(stockId, 1),
                    anchor.baseInstant().plusSeconds(900));
            session.commit();
            succeeded.incrementAndGet();
        } catch (BusinessException ex) {
            if (ex.errorCode().orElse(null) == InventoryErrorCode.OUT_OF_STOCK) {
                outOfStock.incrementAndGet();
            } else {
                synchronized (unexpectedErrors) {
                    unexpectedErrors.add(ex);
                }
            }
        } catch (Throwable ex) {
            synchronized (unexpectedErrors) {
                unexpectedErrors.add(ex);
            }
        }
        return null;
    }

    /**
     * 场景 B：多商品 batch FOR UPDATE 交叉请求顺序（线程 1 请求 [itemA, itemB]，线程 2 请求 [itemB, itemA]），
     * 连续多轮并发压测验证内部强制按主键升序加锁后 100% 零死锁且库存精确守恒。
     */
    private void verifyCrossOrderBatchForUpdateZeroDeadlock(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor) throws Exception {
        String itemA = "inv_batch_a";
        String itemB = "inv_batch_b";
        int rounds = 12;
        try (SqlSession setup = sessionFactory.openSession(false)) {
            var invRepo = new MyBatisInventoryRelationalRepository(setup).items();
            invRepo.insert(new InventoryItem(itemA, 0L, anchor.merchantId(), rounds * 2, 0, 0, true));
            invRepo.insert(new InventoryItem(itemB, 0L, anchor.merchantId(), rounds * 2, 0, 0, true));
            setup.commit();
        }

        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < rounds; round++) {
                var barrier = new CyclicBarrier(2);
                int currentRound = round;
                // 刻意构造相反迭代顺序的 LinkedHashMap，验证仓储层内部排序杜绝 InnoDB 死锁。
                Map<String, Integer> orderAB = new LinkedHashMap<>();
                orderAB.put(itemA, 1);
                orderAB.put(itemB, 1);
                Map<String, Integer> orderBA = new LinkedHashMap<>();
                orderBA.put(itemB, 1);
                orderBA.put(itemA, 1);

                Callable<Void> task1 = () -> executeBatchReserve(
                        sessionFactory, anchor, "res_cross_ab_" + currentRound, anchor.buyerId(), orderAB, barrier);
                Callable<Void> task2 = () -> executeBatchReserve(
                        sessionFactory, anchor, "res_cross_ba_" + currentRound, anchor.buyerId2(), orderBA, barrier);

                Future<Void> f1 = executor.submit(task1);
                Future<Void> f2 = executor.submit(task2);
                f1.get(20, TimeUnit.SECONDS);
                f2.get(20, TimeUnit.SECONDS);
            }
        } finally {
            executor.shutdownNow();
            executor.awaitTermination(5, TimeUnit.SECONDS);
        }

        try (SqlSession verify = sessionFactory.openSession(true)) {
            var invRepo = new MyBatisInventoryRelationalRepository(verify).items();
            InventoryItem finalA = invRepo.findById(itemA).orElseThrow();
            InventoryItem finalB = invRepo.findById(itemB).orElseThrow();
            assertEquals(rounds * 2, finalA.reserved());
            assertEquals(0, finalA.available());
            assertEquals(rounds * 2, finalB.reserved());
            assertEquals(0, finalB.available());
        }
    }

    private Void executeBatchReserve(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor,
            String resId,
            String buyerId,
            Map<String, Integer> orderedQuantities,
            CyclicBarrier barrier) throws Exception {
        try (SqlSession session = sessionFactory.openSession(false)) {
            session.getConnection();
            barrier.await(10, TimeUnit.SECONDS);
            var repo = new MyBatisInventoryRelationalRepository(session);
            // 同时显式调用反向列表的 findByIdsForUpdate 验证返回结果严格按主键升序。
            List<InventoryItem> locked = repo.items().findByIdsForUpdate(List.copyOf(orderedQuantities.keySet()));
            assertEquals(2, locked.size());
            assertTrue(locked.get(0).id().compareTo(locked.get(1).id()) < 0);
            repo.reserveStock(resId, buyerId, anchor.merchantId(), orderedQuantities,
                    anchor.baseInstant().plusSeconds(900));
            session.commit();
            return null;
        }
    }

    /**
     * 场景 C：超时活动预占扫描、RESERVED -> RELEASED 释放禁止二次释放、
     * RESERVED -> CONFIRMED 确认扣减 onHand 增加 sold 禁止二次确认，以及并发确认与释放互斥。
     */
    private void verifyReservationExpiryAndUnidirectionalStateMachine(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor) throws Exception {
        String stockId = "inv_state_machine";
        try (SqlSession session = sessionFactory.openSession(false)) {
            var repo = new MyBatisInventoryRelationalRepository(session);
            repo.items().insert(new InventoryItem(stockId, 0L, anchor.merchantId(), 10, 0, 0, true));

            // 1) 创建 4 笔预占：1 笔已严格过期、1 笔恰好等于边界 expires_at == now、1 笔未过期用于确认、1 笔用于并发互斥
            repo.reserveStock("res_sm_exp", anchor.buyerId(), anchor.merchantId(),
                    Map.of(stockId, 2), anchor.baseInstant().minusSeconds(120));
            repo.reserveStock("res_sm_boundary", anchor.buyerId(), anchor.merchantId(),
                    Map.of(stockId, 1), anchor.baseInstant());
            repo.reserveStock("res_sm_cfm", anchor.buyerId(), anchor.merchantId(),
                    Map.of(stockId, 4), anchor.baseInstant().plusSeconds(600));
            repo.reserveStock("res_sm_race", anchor.buyerId(), anchor.merchantId(),
                    Map.of(stockId, 2), anchor.baseInstant().plusSeconds(600));
            assertEquals("res_sm_exp", repo.reservations().findByOrderId("res_sm_exp").orElseThrow().id());
            session.commit();
        }

        try (SqlSession session = sessionFactory.openSession(false)) {
            var repo = new MyBatisInventoryRelationalRepository(session);
            List<StockReservation> expired = repo.reservations()
                    .listExpiredActiveReservations(anchor.baseInstant(), 200);
            assertTrue(expired.stream().anyMatch(r -> r.id().equals("res_sm_exp")));
            assertFalse(expired.stream().anyMatch(r -> r.id().equals("res_sm_boundary")),
                    "expires_at == now 仍处于可支付窗口，严格超时扫描不得将其纳入过期集合");
            assertTrue(expired.stream().allMatch(r -> r.isReserved() && r.expiresAt().isBefore(anchor.baseInstant())));

            List<StockReservation> expiredOneMillisLater = repo.reservations()
                    .listExpiredActiveReservations(anchor.baseInstant().plusMillis(1), 200);
            assertTrue(expiredOneMillisLater.stream().anyMatch(r -> r.id().equals("res_sm_boundary")),
                    "严格超过 expires_at（+1ms）后必须被超时扫描识别");

            // 2) RESERVED -> RELEASED：归还 reserved，严禁二次释放或转确认
            StockReservation released = repo.releaseReservation("res_sm_exp");
            assertEquals(StockReservationState.RELEASED.name(), released.state());
            repo.releaseReservation("res_sm_boundary");
            assertEquals(InventoryErrorCode.RESERVATION_NOT_ACTIVE,
                    assertThrows(BusinessException.class, () -> repo.releaseReservation("res_sm_exp"))
                            .errorCode().orElse(null));
            assertEquals(InventoryErrorCode.RESERVATION_NOT_ACTIVE,
                    assertThrows(BusinessException.class, () -> repo.confirmReservation("res_sm_exp"))
                            .errorCode().orElse(null));

            // 3) RESERVED -> CONFIRMED：同步减 onHand、减 reserved、加 sold，严禁二次确认或转释放
            StockReservation confirmed = repo.confirmReservation("res_sm_cfm");
            assertEquals(StockReservationState.CONFIRMED.name(), confirmed.state());
            assertEquals(InventoryErrorCode.RESERVATION_NOT_ACTIVE,
                    assertThrows(BusinessException.class, () -> repo.confirmReservation("res_sm_cfm"))
                            .errorCode().orElse(null));
            assertEquals(InventoryErrorCode.RESERVATION_NOT_ACTIVE,
                    assertThrows(BusinessException.class, () -> repo.releaseReservation("res_sm_cfm"))
                            .errorCode().orElse(null));

            InventoryItem afterSequential = repo.items().findById(stockId).orElseThrow();
            assertEquals(6, afterSequential.onHand(), "初始 10 确认售出 4 后 onHand 必须为 6");
            assertEquals(2, afterSequential.reserved(), "仅剩 res_sm_race 的 2 件处于预占");
            assertEquals(4, afterSequential.sold(), "确认售出 4 件后 sold 必须为 4");
            session.commit();
        }

        // 4) 并发 confirm vs release 竞争同一笔 res_sm_race：必须精确 1 胜 1 败且库存三量守恒
        verifyConcurrentConfirmVsReleaseExclusivity(sessionFactory, stockId, "res_sm_race");
    }

    private void verifyConcurrentConfirmVsReleaseExclusivity(
            SqlSessionFactory sessionFactory,
            String stockId,
            String reservationId) throws Exception {
        var barrier = new CyclicBarrier(2);
        var confirmWon = new AtomicInteger();
        var releaseWon = new AtomicInteger();
        var rejected = new AtomicInteger();
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<Void> fConfirm = executor.submit(() -> runTerminalTransition(
                    sessionFactory, reservationId, true, barrier, confirmWon, rejected));
            Future<Void> fRelease = executor.submit(() -> runTerminalTransition(
                    sessionFactory, reservationId, false, barrier, releaseWon, rejected));
            fConfirm.get(20, TimeUnit.SECONDS);
            fRelease.get(20, TimeUnit.SECONDS);
        } finally {
            executor.shutdownNow();
            executor.awaitTermination(5, TimeUnit.SECONDS);
        }

        assertEquals(1, confirmWon.get() + releaseWon.get(), "confirm 与 release 必须严格互斥，仅允许 1 胜");
        assertEquals(1, rejected.get(), "败者必须收到 RESERVATION_NOT_ACTIVE 明确拒绝");

        try (SqlSession verify = sessionFactory.openSession(true)) {
            InventoryItem item = new MyBatisInventoryRelationalRepository(verify).items()
                    .findById(stockId).orElseThrow();
            assertEquals(0, item.reserved());
            assertEquals(10, item.onHand() + item.sold(), "库存三量守恒：onHand + sold 恒等于初始库存 10");
        }
    }

    private Void runTerminalTransition(
            SqlSessionFactory sessionFactory,
            String reservationId,
            boolean confirm,
            CyclicBarrier barrier,
            AtomicInteger winCounter,
            AtomicInteger rejectCounter) throws Exception {
        try (SqlSession session = sessionFactory.openSession(false)) {
            session.getConnection();
            barrier.await(10, TimeUnit.SECONDS);
            var repo = new MyBatisInventoryRelationalRepository(session);
            if (confirm) {
                repo.confirmReservation(reservationId);
            } else {
                repo.releaseReservation(reservationId);
            }
            session.commit();
            winCounter.incrementAndGet();
        } catch (BusinessException ex) {
            assertEquals(InventoryErrorCode.RESERVATION_NOT_ACTIVE, ex.errorCode().orElse(null));
            rejectCounter.incrementAndGet();
        }
        return null;
    }

    private void verifyRepeatableReadCurrentReadAndCaseMismatchGuards(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor) {
        String rrStockId = "inv_rr_guard";
        try (SqlSession setup = sessionFactory.openSession(false)) {
            new MyBatisInventoryRelationalRepository(setup).items()
                    .insert(new InventoryItem(rrStockId, 0L, anchor.merchantId(), 10, 0, 0, true));
            setup.commit();
        }

        // 1) InnoDB REPEATABLE READ：事务 A 先建立旧快照 Read View，并发事务 B 提交新预占后，事务 A 当前读确认与释放必须成功
        try (SqlSession sessionA = sessionFactory.openSession(false)) {
            var repoA = new MyBatisInventoryRelationalRepository(sessionA);
            assertTrue(repoA.items().findById(rrStockId).isPresent());
            assertTrue(repoA.reservations().findById("res_rr_confirm").isEmpty());

            try (SqlSession sessionB = sessionFactory.openSession(false)) {
                var repoB = new MyBatisInventoryRelationalRepository(sessionB);
                StockReservation createdConfirm = repoB.reserveStock(
                        "res_rr_confirm",
                        anchor.buyerId(),
                        anchor.merchantId(),
                        Map.of(rrStockId, 2),
                        anchor.baseInstant().plusSeconds(300).plusNanos(123_456_789L));
                assertEquals(
                        anchor.baseInstant().plusSeconds(300).plusMillis(123),
                        createdConfirm.expiresAt(),
                        "写入返回值时间精度必须与 MySQL DATETIME(3) 毫秒截断一致");
                repoB.reserveStock(
                        "res_rr_release",
                        anchor.buyerId(),
                        anchor.merchantId(),
                        Map.of(rrStockId, 3),
                        anchor.baseInstant().plusSeconds(300));
                sessionB.commit();
            }

            // 事务 A 的普通快照读仍看不到事务 B 新建的预占单（证实处于真实 REPEATABLE READ 旧 Read View）
            assertTrue(repoA.reservations().findById("res_rr_confirm").isEmpty());

            StockReservation locked = repoA.reservations().findByIdForUpdate("res_rr_confirm").orElseThrow();
            assertEquals(Map.of(rrStockId, 2), locked.quantities());
            assertEquals(
                    StockReservationState.CONFIRMED.name(),
                    repoA.confirmReservation("res_rr_confirm").state());
            assertEquals(
                    StockReservationState.RELEASED.name(),
                    repoA.releaseReservation("res_rr_release").state());
            sessionA.commit();
        }

        // 2) utf8mb4_unicode_ci 大小写不一致 stockId 与裁剪后重复键防 NPE 守卫
        try (SqlSession guardSession = sessionFactory.openSession(false)) {
            var repo = new MyBatisInventoryRelationalRepository(guardSession);
            InventoryItem afterRr = repo.items().findById(rrStockId).orElseThrow();
            assertEquals(8, afterRr.onHand());
            assertEquals(0, afterRr.reserved());
            assertEquals(2, afterRr.sold());

            BusinessException singleCaseMismatch = assertThrows(
                    BusinessException.class,
                    () -> repo.reserveStock(
                            "res_case_single",
                            anchor.buyerId(),
                            anchor.merchantId(),
                            Map.of("INV_RR_GUARD", 1),
                            anchor.baseInstant().plusSeconds(300)));
            assertEquals(CommonErrorCode.NOT_FOUND, singleCaseMismatch.errorCode().orElse(null));

            BusinessException batchCaseMismatch = assertThrows(
                    BusinessException.class,
                    () -> repo.reserveStock(
                            "res_case_batch",
                            anchor.buyerId(),
                            anchor.merchantId(),
                            Map.of(rrStockId, 1, "INV_WS_001", 1),
                            anchor.baseInstant().plusSeconds(300)));
            assertEquals(CommonErrorCode.NOT_FOUND, batchCaseMismatch.errorCode().orElse(null));

            Map<String, Integer> duplicateAfterTrim = new LinkedHashMap<>();
            duplicateAfterTrim.put(rrStockId, 1);
            duplicateAfterTrim.put(" " + rrStockId + " ", 2);
            BusinessException duplicateKey = assertThrows(
                    BusinessException.class,
                    () -> repo.reserveStock(
                            "res_dup_trim",
                            anchor.buyerId(),
                            anchor.merchantId(),
                            duplicateAfterTrim,
                            anchor.baseInstant().plusSeconds(300)));
            assertEquals(InventoryErrorCode.RESERVATION_MISMATCH, duplicateKey.errorCode().orElse(null));
            guardSession.rollback();
        }
    }

    private void verifyConcurrentConfirmReleaseVsReserveStockZeroDeadlock(
            SqlSessionFactory sessionFactory,
            SeedAnchor anchor) throws Exception {
        String hotStockId = "inv_hot_deadlock_guard";
        int initialOnHand = 200;
        int tailConfirmRounds = 12;
        int tailReleaseRounds = 12;
        int midConfirmRounds = 6;
        int midReleaseRounds = 6;
        Instant expiresAt = anchor.baseInstant().plusSeconds(600);

        try (SqlSession setup = sessionFactory.openSession(false)) {
            var repo = new MyBatisInventoryRelationalRepository(setup);
            repo.items().insert(new InventoryItem(hotStockId, 0L, anchor.merchantId(), initialOnHand, 0, 0, true));
            for (int i = 0; i < midConfirmRounds + midReleaseRounds; i++) {
                String oldMidId = String.format(Locale.ROOT, "res_0050_dl_%02d_a", i);
                String upperMidId = String.format(Locale.ROOT, "res_0050_dl_%02d_c", i);
                repo.reserveStock(oldMidId, anchor.buyerId(), anchor.merchantId(), Map.of(hotStockId, 1), expiresAt);
                repo.reserveStock(upperMidId, anchor.buyerId(), anchor.merchantId(), Map.of(hotStockId, 1), expiresAt);
            }
            // 初始表尾种子预占单（字典序最大，位于 stock_reservation_line supremum 边界）
            repo.reserveStock(
                    "res_zzz_dl_tail_00", anchor.buyerId(), anchor.merchantId(), Map.of(hotStockId, 1), expiresAt);
            setup.commit();
        }

        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            // 1) 表尾 supremum 间隙：24 轮（12 轮 confirm + 12 轮 release）与单调递增新预占并发竞争同一 SKU
            int totalTailRounds = tailConfirmRounds + tailReleaseRounds;
            for (int round = 0; round < totalTailRounds; round++) {
                boolean confirm = round < tailConfirmRounds;
                String oldResId = String.format(Locale.ROOT, "res_zzz_dl_tail_%02d", round);
                String newResId = String.format(Locale.ROOT, "res_zzz_dl_tail_%02d", round + 1);
                runConcurrentTerminalVsReserveRound(
                        sessionFactory, executor, anchor, hotStockId, oldResId, newResId, confirm, expiresAt);
            }

            // 2) 表中间相邻间隙：12 轮（6 轮 confirm + 6 轮 release）与插入 [a, c] 中间位 b 的新预占并发竞争同一 SKU
            int totalMidRounds = midConfirmRounds + midReleaseRounds;
            for (int round = 0; round < totalMidRounds; round++) {
                boolean confirm = round < midConfirmRounds;
                String oldResId = String.format(Locale.ROOT, "res_0050_dl_%02d_a", round);
                String newResId = String.format(Locale.ROOT, "res_0050_dl_%02d_b", round);
                runConcurrentTerminalVsReserveRound(
                        sessionFactory, executor, anchor, hotStockId, oldResId, newResId, confirm, expiresAt);
            }
        } finally {
            executor.shutdownNow();
            executor.awaitTermination(5, TimeUnit.SECONDS);
        }

        int expectedSold = tailConfirmRounds + midConfirmRounds;
        // 仍在 RESERVED 状态的预占单：12 条 mid upper 占位 + 12 条新插入 mid_b + 1 条最终表尾 tail_24
        int expectedReserved = (midConfirmRounds + midReleaseRounds) * 2 + 1;
        try (SqlSession verify = sessionFactory.openSession(true)) {
            InventoryItem finalItem = new MyBatisInventoryRelationalRepository(verify).items()
                    .findById(hotStockId).orElseThrow();
            assertEquals(initialOnHand - expectedSold, finalItem.onHand(), "并发确认/释放与预占后 onHand 必须精确守恒");
            assertEquals(expectedSold, finalItem.sold(), "并发确认后 sold 必须精确等于确认总数");
            assertEquals(expectedReserved, finalItem.reserved(), "并发执行后剩余 reserved 必须精确守恒");
            assertEquals(initialOnHand, finalItem.onHand() + finalItem.sold(), "onHand + sold 恒等于初始库存");
            assertEquals(finalItem.onHand() - finalItem.reserved(), finalItem.available());
        }
    }

    private void runConcurrentTerminalVsReserveRound(
            SqlSessionFactory sessionFactory,
            ExecutorService executor,
            SeedAnchor anchor,
            String stockId,
            String oldReservationId,
            String newReservationId,
            boolean confirm,
            Instant expiresAt) throws Exception {
        var barrier = new CyclicBarrier(2);
        Future<Void> terminalFuture = executor.submit(() -> {
            try (SqlSession session = sessionFactory.openSession(false)) {
                session.getConnection();
                barrier.await(10, TimeUnit.SECONDS);
                var repo = new MyBatisInventoryRelationalRepository(session);
                if (confirm) {
                    repo.confirmReservation(oldReservationId);
                } else {
                    repo.releaseReservation(oldReservationId);
                }
                session.commit();
            }
            return null;
        });
        Future<Void> reserveFuture = executor.submit(() -> {
            try (SqlSession session = sessionFactory.openSession(false)) {
                session.getConnection();
                barrier.await(10, TimeUnit.SECONDS);
                var repo = new MyBatisInventoryRelationalRepository(session);
                repo.reserveStock(
                        newReservationId, anchor.buyerId(), anchor.merchantId(), Map.of(stockId, 1), expiresAt);
                session.commit();
            }
            return null;
        });
        terminalFuture.get(20, TimeUnit.SECONDS);
        reserveFuture.get(20, TimeUnit.SECONDS);
    }

    private void verifyAllCatalogInventoryStatementsPassExplainGate(
            SqlSessionFactory sessionFactory,
            CatalogInventoryMysqlFixture fixture,
            SeedAnchor anchor) {
        Map<String, Object> sampleParams = CatalogInventoryMysqlFixture.buildExplainSampleParameters(anchor);
        MyBatisExplainGate.ExplainReport report = MyBatisExplainGate.verifyAll(
                sessionFactory, fixture.dataSource(), sampleParams);
        assertEquals(EXPECTED_EXPLAINABLE_STATEMENTS, report.statements().size(),
                "catalog/ 下全部 44 条 SELECT/UPDATE/DELETE 语句必须逐一通过 EXPLAIN 门禁");
        for (MyBatisExplainGate.StatementExplainResult stmt : report.statements()) {
            assertFalse(stmt.tablePlans().isEmpty(), stmt.statementId() + " 未产出表访问计划");
            for (MyBatisExplainGate.TableAccessPlan plan : stmt.tablePlans()) {
                assertFalse("ALL".equalsIgnoreCase(plan.accessType()),
                        stmt.statementId() + " 禁止全表扫描: " + plan);
                assertFalse("index".equalsIgnoreCase(plan.accessType()),
                        stmt.statementId() + " 禁止全索引扫描: " + plan);
                assertTrue(plan.key() != null && !plan.key().isBlank(),
                        stmt.statementId() + " 必须命中主键或二级索引: " + plan);
            }
        }
    }
}
