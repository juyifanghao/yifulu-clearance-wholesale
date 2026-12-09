package com.yifulu.market.cases;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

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
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.merchant.model.valobj.SupplierState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.MixedThresholdType;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiFunction;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * 回归锁定 Issue #303（T24-PERF-01）：公开商品目录 {@code GET /api/catalog} 单页百品必须通过集合批量预取完成组装，
 * 消除逐行 {@code find/get} 的 N+1 查询爆炸，并严格保持过滤、游标翻页与孤儿投影报错语义一致。
 */
class CatalogQueryBatchHydrationTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-07-01T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
    private static final List<String> PAGE_CATEGORIES = List.of("GENERAL", "CAT_PARENT", "CAT_CHILD");

    @Test
    void hundredItemMixedPageHydratesInConstantBatchQueriesWithZeroPointFinds() {
        try (var uow = new MemoryUnitOfWork()) {
            seedHundredItemMixedCatalog(uow);
            var countingReads = new CountingCatalogReads(uow, null);
            var service = new CatalogQueryService(newSupport(uow), countingReads);

            ReadPage page = service.catalog(null, null, null, null);

            assertEquals(100, page.items().size());
            assertEquals("lst_099", page.nextCursor());
            assertEquals(0, countingReads.findCalls(), "100-item catalog page must execute 0 single-row find() calls");
            assertEquals(0, countingReads.queryCalls(), "Non-legacy catalog page must execute 0 scan query() calls");
            assertEquals(1, countingReads.searchCatalogIdsCalls());
            assertTrue(
                    countingReads.totalBatchAndSearchCalls() <= 10,
                    "Expected O(1) <= 10 batch+search repository calls for 100 items, got "
                            + countingReads.totalBatchAndSearchCalls());

            for (int i = 0; i < 100; i++) {
                String expectedId = listingId(i);
                var view = assertInstanceOf(CatalogItemView.class, page.items().get(i));
                assertEquals(expectedId, view.id());
                String expectedMerchantId = "m_" + ((i % 4) + 1);
                assertEquals(expectedMerchantId, view.merchantId());
                String expectedShopName = (i % 4) == 3 ? "无店招实力厂-4" : "源头旗舰店-" + ((i % 4) + 1);
                assertEquals(expectedShopName, view.merchantName());

                if (i < 75) {
                    var wholesale = assertInstanceOf(CatalogItemView.WholesaleView.class, view);
                    assertEquals(MarketScene.WHOLESALE.name(), wholesale.scene());
                    assertEquals(1200L + i * 10L, wholesale.priceCents());
                    assertEquals(3, wholesale.tiers().size());
                    assertEquals(PAGE_CATEGORIES.get(i % 3), wholesale.category());
                    boolean expectsMix = ((i % 4) == 0 || (i % 4) == 1) && (i % 2 == 0);
                    if (expectsMix) {
                        assertNotNull(wholesale.mixedPolicy(),
                                "Mixed-group wholesale item must attach MixedBatchPolicy");
                        assertEquals("mix_" + ((i % 4) + 1), wholesale.mixedGroupId());
                    } else {
                        assertNull(wholesale.mixedPolicy(), "Plain wholesale item must omit MixedBatchPolicy");
                        assertEquals("", wholesale.mixedGroupId());
                    }
                    if (i == 73) {
                        assertEquals(0, wholesale.available());
                        assertEquals("RESERVED", wholesale.availability());
                    } else if (i == 74) {
                        assertEquals(0, wholesale.available());
                        assertEquals("SOLD_OUT", wholesale.availability());
                    } else {
                        assertEquals(18 + i, wholesale.available());
                        assertEquals("AVAILABLE", wholesale.availability());
                    }
                } else {
                    var clearance = assertInstanceOf(CatalogItemView.ClearanceView.class, view);
                    assertEquals(MarketScene.CLEARANCE.name(), clearance.scene());
                    assertEquals(5000L + i * 20L, clearance.priceCents());
                    assertEquals(PAGE_CATEGORIES.get(i % 3), clearance.category());
                    assertEquals(10 + (i - 75), clearance.available());
                    assertEquals("AVAILABLE", clearance.availability());
                }
            }
        }
    }

    @Test
    void filteredItemsAcrossTwoScanBatchesTopUpToHundredWithExactCursorAndZeroPointFinds() {
        try (var uow = new MemoryUnitOfWork()) {
            seedFilteredMultiBatchCatalog(uow);
            // Simulate catalog_projection returning all PUBLISHED listing IDs in ID order (including a newly expired lot)
            var countingReads = new CountingCatalogReads(uow,
                    CatalogQueryBatchHydrationTest::publishedListingIdsByOrder);
            var service = new CatalogQueryService(newSupport(uow), countingReads);

            ReadPage page1 = service.catalog(null, null, null, null);

            assertEquals(100, page1.items().size());
            // Batch 1 (lst_000..lst_099) filters out 5 invalid items -> 95 valid; Batch 2 (lst_100..lst_109) tops up 5 items ending at lst_104
            assertEquals("lst_104", page1.nextCursor());
            assertEquals(2, countingReads.searchCatalogIdsCalls(),
                    "Must advance cursor to second batch to top up 100 items");
            assertEquals(0, countingReads.findCalls(),
                    "Multi-batch filtered scan must execute 0 single-row find() calls");

            List<String> returnedIds = page1.items().stream()
                    .map(row -> ((CatalogItemView) row).id())
                    .toList();
            assertTrue(!returnedIds.contains("lst_010"), "Expired clearance lot must be filtered out");
            assertTrue(!returnedIds.contains("lst_025"), "Content-version-drifted listing must be filtered out");
            assertTrue(!returnedIds.contains("lst_040"), "Disabled dropship supplier listing must be filtered out");
            assertTrue(!returnedIds.contains("lst_055"), "Missing dropship supplier listing must be filtered out");
            assertTrue(!returnedIds.contains("lst_070"), "Disabled parent category listing must be filtered out");
            assertEquals("lst_000", returnedIds.get(0));
            assertEquals("lst_104", returnedIds.get(99));

            countingReads.resetCounters();
            ReadPage page2 = service.catalog(null, null, null, page1.nextCursor());
            assertEquals(5, page2.items().size());
            assertNull(page2.nextCursor());
            assertEquals("lst_105", ((CatalogItemView) page2.items().get(0)).id());
            assertEquals("lst_109", ((CatalogItemView) page2.items().get(4)).id());
            assertEquals(0, countingReads.findCalls());
        }
    }

    @Test
    void orphanListingIdFromCatalogProjectionThrowsNotFoundWithoutFallbackPointFind() {
        try (var uow = new MemoryUnitOfWork()) {
            seedHundredItemMixedCatalog(uow);
            var countingReads = new CountingCatalogReads(
                    uow,
                    (tx, query) -> List.of("lst_000", "lst_orphan_missing", "lst_001"));
            var service = new CatalogQueryService(newSupport(uow), countingReads);

            var ex = assertThrows(BusinessException.class, () -> service.catalog(null, null, null, null));

            assertEquals(Optional.of(CommonErrorCode.NOT_FOUND), ex.errorCode());
            assertEquals(0, countingReads.findCalls(),
                    "Missing Listing snapshot must be negatively cached in PageFacts");
        }
    }

    @Test
    void multiLevelUnreferencedParentCategoryHierarchyWalksFromBatchCacheWithZeroPointFinds() {
        try (var uow = new MemoryUnitOfWork()) {
            uow.transact(tx -> {
                insert(tx, new Category(
                        "CAT_L1", 0, "CAT_L1", "一级类目", "GENERAL", Set.of(MarketScene.WHOLESALE), 10, true));
                insert(tx, new Category(
                        "CAT_L2", 0, "CAT_L2", "二级类目", "CAT_L1", Set.of(MarketScene.WHOLESALE), 20, true));
                insert(tx, new Category(
                        "CAT_L3", 0, "CAT_L3", "三级叶子类目", "CAT_L2", Set.of(MarketScene.WHOLESALE), 30, true));
                insert(tx, new Merchant(
                        "m_deep",
                        0,
                        "owner_deep",
                        "深层类目商家",
                        "LIC-DEEP",
                        Set.of("CAT_L3"),
                        Map.of("owner_deep", Set.of("OWNER")),
                        MerchantState.ACTIVE.name(),
                        "",
                        "payee_deep",
                        false,
                        SellerType.MERCHANT));
                saveWholesaleItem(tx, "lst_deep_1", "m_deep", "CAT_L3", "", FulfillmentMode.COMPANY_WAREHOUSE, "", 15,
                        0, 0L, 1900L);
                saveWholesaleItem(tx, "lst_deep_2", "m_deep", "CAT_L3", "", FulfillmentMode.COMPANY_WAREHOUSE, "", 20,
                        0, 0L, 2100L);
                return null;
            });

            var countingReads = new CountingCatalogReads(uow, null);
            var service = new CatalogQueryService(newSupport(uow), countingReads);

            ReadPage page = service.catalog(MarketScene.WHOLESALE.name(), null, null, null);

            assertEquals(2, page.items().size());
            assertEquals(0, countingReads.findCalls(),
                    "3-level category walk + builtin root must execute 0 point finds");
        }
    }

    @Test
    void multiBatchScanEvictsRejectedItemSnapshotsBetweenBatchesWhileReusingSharedFacts() {
        try (var uow = new MemoryUnitOfWork()) {
            seedFilteredMultiBatchCatalog(uow);
            uow.transact(tx -> {
                var hydrator = new CatalogDetailHydrator(newSupport(uow));
                CatalogDetailHydrator.PageFacts facts = hydrator.newPageFacts(tx);
                hydrator.prefetchCatalogPage(facts, List.of("lst_000", "lst_010", "lst_040", "lst_070"));
                assertTrue(facts.cachedCount(Listing.class) > 0, "Batch prefetch should populate item snapshots");
                assertTrue(facts.cachedCount(InventoryItem.class) > 0);
                assertTrue(facts.cachedCount(Merchant.class) > 0, "Batch prefetch should populate shared facts");
                assertTrue(facts.cachedCount(Category.class) > 0);

                facts.clearBatchSnapshots();

                assertEquals(0, facts.cachedCount(Listing.class), "Item-local Listing cache must be evicted per batch");
                assertEquals(0, facts.cachedCount(InventoryItem.class),
                        "Item-local InventoryItem cache must be evicted per batch");
                assertEquals(0, facts.cachedCount(WholesaleOffer.class),
                        "Item-local WholesaleOffer cache must be evicted per batch");
                assertEquals(0, facts.cachedCount(ClearanceLot.class),
                        "Item-local ClearanceLot cache must be evicted per batch");
                assertTrue(facts.cachedCount(Merchant.class) > 0,
                        "Shared Merchant facts must remain cached across batches");
                assertTrue(facts.cachedCount(Category.class) > 0,
                        "Shared Category facts must remain cached across batches");
                assertTrue(facts.cachedCount(Supplier.class) > 0,
                        "Shared Supplier facts must remain cached across batches");
                return null;
            });
        }
    }

    private static void seedHundredItemMixedCatalog(MemoryUnitOfWork uow) {
        uow.transact(tx -> {
            seedSharedCategoriesMerchantsPoliciesAndSuppliers(tx);
            for (int i = 0; i < 75; i++) {
                String id = listingId(i);
                String merchantId = "m_" + ((i % 4) + 1);
                String category = PAGE_CATEGORIES.get(i % 3);
                boolean useMix = ((i % 4) == 0 || (i % 4) == 1) && (i % 2 == 0);
                String mixedGroupId = useMix ? "mix_" + ((i % 4) + 1) : "";
                boolean useDropship = ((i % 4) == 0 || (i % 4) == 1) && (i % 3 == 0);
                FulfillmentMode mode = useDropship
                        ? FulfillmentMode.SUPPLIER_DROPSHIP
                        : FulfillmentMode.COMPANY_WAREHOUSE;
                String supplierId = useDropship ? "sup_" + ((i % 4) + 1) : "";
                int onHand = i == 73 ? 5 : (i == 74 ? 0 : 20 + i);
                int reserved = i == 73 ? 5 : (i == 74 ? 0 : 2);
                saveWholesaleItem(tx, id, merchantId, category, mixedGroupId, mode, supplierId, onHand, reserved, 0L,
                        1200L + i * 10L);
            }
            for (int i = 75; i < 100; i++) {
                String id = listingId(i);
                String merchantId = "m_" + ((i % 4) + 1);
                String category = PAGE_CATEGORIES.get(i % 3);
                boolean useDropship = ((i % 4) == 0 || (i % 4) == 1) && (i % 2 == 1);
                FulfillmentMode mode = useDropship
                        ? FulfillmentMode.SUPPLIER_DROPSHIP
                        : FulfillmentMode.COMPANY_WAREHOUSE;
                String supplierId = useDropship ? "sup_" + ((i % 4) + 1) : "";
                saveClearanceItem(
                        tx,
                        id,
                        merchantId,
                        category,
                        mode,
                        supplierId,
                        10 + (i - 75),
                        5000L + i * 20L,
                        FIXED_NOW.plusSeconds(86_400));
            }
            return null;
        });
    }

    private static void seedFilteredMultiBatchCatalog(MemoryUnitOfWork uow) {
        uow.transact(tx -> {
            seedSharedCategoriesMerchantsPoliciesAndSuppliers(tx);
            insert(tx, new Category(
                    "CAT_PARENT_OFF",
                    0,
                    "CAT_PARENT_OFF",
                    "已停用父类目",
                    "",
                    Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE),
                    50,
                    false));
            insert(tx, new Category(
                    "CAT_LEAF_OFF",
                    0,
                    "CAT_LEAF_OFF",
                    "受父类目停用影响子类目",
                    "CAT_PARENT_OFF",
                    Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE),
                    60,
                    true));
            insert(tx, new Supplier(
                    "sup_disabled",
                    0,
                    "m_1",
                    "停用代发商",
                    "李四",
                    "13800009999",
                    SupplierState.DISABLED.name(),
                    Set.of(),
                    "",
                    "",
                    ""));

            for (int i = 0; i < 110; i++) {
                String id = listingId(i);
                if (i == 10) {
                    saveClearanceItem(
                            tx,
                            id,
                            "m_1",
                            "GENERAL",
                            FulfillmentMode.COMPANY_WAREHOUSE,
                            "",
                            5,
                            3000L,
                            FIXED_NOW.minusSeconds(1));
                } else if (i == 25) {
                    // Offer at version 1 while Listing still points to contentVersion 0
                    var offerV0 = buildWholesaleOffer(
                            id, "m_1", "GENERAL", "", FulfillmentMode.COMPANY_WAREHOUSE, "", 2000L);
                    var offerV1 = new WholesaleOffer(
                            offerV0.id(),
                            1L,
                            offerV0.merchantId(),
                            offerV0.spuId(),
                            offerV0.skuCode(),
                            offerV0.title(),
                            offerV0.category(),
                            offerV0.unit(),
                            offerV0.minOrderQty(),
                            offerV0.purchaseStep(),
                            offerV0.tiers(),
                            offerV0.mixedGroupId(),
                            offerV0.deliveryMethods(),
                            offerV0.deliveryFeeCents(),
                            offerV0.description(),
                            offerV0.images(),
                            offerV0.specs(),
                            offerV0.fulfillmentMode(),
                            offerV0.supplierId(),
                            offerV0.supplierSkuCode(),
                            offerV0.supplierCostCents());
                    insert(tx, offerV0);
                    tx.save(offerV1, 0L);
                    insert(tx, new InventoryItem(id, 0, "m_1", 10, 0, 0, true));
                    insert(tx, new Listing(
                            id, 0, "m_1", MarketScene.WHOLESALE.name(), id, 0L, ListingState.PUBLISHED.name(), "ok",
                            FIXED_NOW));
                } else if (i == 40) {
                    saveWholesaleItem(
                            tx, id, "m_1", "GENERAL", "", FulfillmentMode.SUPPLIER_DROPSHIP, "sup_disabled", 10, 0, 0L,
                            2000L);
                } else if (i == 55) {
                    saveWholesaleItem(
                            tx, id, "m_1", "GENERAL", "", FulfillmentMode.SUPPLIER_DROPSHIP, "sup_missing", 10, 0, 0L,
                            2000L);
                } else if (i == 70) {
                    saveWholesaleItem(
                            tx, id, "m_1", "CAT_LEAF_OFF", "", FulfillmentMode.COMPANY_WAREHOUSE, "", 10, 0, 0L, 2000L);
                } else {
                    String merchantId = "m_" + ((i % 4) + 1);
                    String category = PAGE_CATEGORIES.get(i % 3);
                    saveWholesaleItem(
                            tx, id, merchantId, category, "", FulfillmentMode.COMPANY_WAREHOUSE, "", 12, 0, 0L,
                            1500L + i);
                }
            }
            return null;
        });
    }

    private static void seedSharedCategoriesMerchantsPoliciesAndSuppliers(Repository tx) {
        insert(tx, new Category(
                "CAT_PARENT",
                0,
                "CAT_PARENT",
                "五金机电大类",
                "",
                Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE),
                10,
                true));
        insert(tx, new Category(
                "CAT_CHILD",
                0,
                "CAT_CHILD",
                "紧固件子类",
                "CAT_PARENT",
                Set.of(MarketScene.WHOLESALE, MarketScene.CLEARANCE),
                20,
                true));

        Set<String> allowedCategories = Set.of("GENERAL", "CAT_PARENT", "CAT_CHILD", "CAT_LEAF_OFF");
        for (int m = 1; m <= 4; m++) {
            String merchantId = "m_" + m;
            String ownerId = "owner_" + m;
            String legalName = m == 4 ? "无店招实力厂-4" : "工商主体-" + m;
            SellerType sellerType = m % 2 == 0 ? SellerType.FACTORY : SellerType.MERCHANT;
            insert(tx, new Merchant(
                    merchantId,
                    0,
                    ownerId,
                    legalName,
                    "LIC-" + m,
                    allowedCategories,
                    Map.of(ownerId, Set.of("OWNER")),
                    MerchantState.ACTIVE.name(),
                    "",
                    "payee_" + m,
                    false,
                    sellerType));
            if (m <= 3) {
                insert(tx, new Storefront(
                        merchantId,
                        0,
                        ownerId,
                        merchantId,
                        "源头旗舰店-" + m,
                        "logo_" + m,
                        "主营工业标准件",
                        "400-000-000" + m,
                        "杭州市萧山区" + m + "号仓",
                        FIXED_NOW));
            }
        }

        insert(tx, new MixedBatchPolicy(
                "mix_1", 0, "m_1", MixedThresholdType.QUANTITY.name(), 10, true, "件", true));
        insert(tx, new MixedBatchPolicy(
                "mix_2", 0, "m_2", MixedThresholdType.AMOUNT.name(), 50_000, false, "", true));

        insert(tx, new Supplier(
                "sup_1", 0, "m_1", "一号云仓代发商", "张三", "13800000001", SupplierState.ACTIVE.name(), Set.of(), "", "", ""));
        insert(tx, new Supplier(
                "sup_2", 0, "m_2", "二号云仓代发商", "王五", "13800000002", SupplierState.ACTIVE.name(), Set.of(), "", "", ""));
    }

    private static void saveWholesaleItem(
            Repository tx,
            String id,
            String merchantId,
            String category,
            String mixedGroupId,
            FulfillmentMode fulfillmentMode,
            String supplierId,
            int onHand,
            int reserved,
            long contentVersion,
            long basePriceCents) {
        insert(tx, buildWholesaleOffer(id, merchantId, category, mixedGroupId, fulfillmentMode, supplierId,
                basePriceCents));
        int sold = Math.max(reserved, 2);
        insert(tx, new InventoryItem(id, 0, merchantId, onHand, reserved, sold, true));
        insert(tx, new Listing(
                id,
                0,
                merchantId,
                MarketScene.WHOLESALE.name(),
                id,
                contentVersion,
                ListingState.PUBLISHED.name(),
                "approved",
                FIXED_NOW));
    }

    private static WholesaleOffer buildWholesaleOffer(
            String id,
            String merchantId,
            String category,
            String mixedGroupId,
            FulfillmentMode fulfillmentMode,
            String supplierId,
            long basePriceCents) {
        Set<DeliveryMethod> delivery = fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP
                ? Set.of(DeliveryMethod.SHIP)
                : Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP);
        List<WholesaleOffer.Tier> tiers = List.of(
                new WholesaleOffer.Tier(1, basePriceCents),
                new WholesaleOffer.Tier(10, basePriceCents - 100L),
                new WholesaleOffer.Tier(50, basePriceCents - 250L));
        return new WholesaleOffer(
                id,
                0,
                merchantId,
                "spu_" + merchantId,
                "SKU-" + id,
                "批发工业品-" + id,
                category,
                "件",
                2,
                1,
                tiers,
                mixedGroupId,
                delivery,
                300L,
                "高强度工业品规格说明",
                List.of("ev_img_" + id),
                Map.of("规格", "M8"),
                fulfillmentMode,
                supplierId,
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? "SUP-SKU-" + id : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? 500L : null);
    }

    private static void saveClearanceItem(
            Repository tx,
            String id,
            String merchantId,
            String category,
            FulfillmentMode fulfillmentMode,
            String supplierId,
            int onHand,
            long priceCents,
            Instant expiresAt) {
        Set<DeliveryMethod> delivery = fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP
                ? Set.of(DeliveryMethod.SHIP)
                : Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP);
        var disclosure = new Disclosure(
                DisclosureCondition.USED_EQUIPMENT.name(),
                "轻微仓储划痕",
                2024,
                "杭州萧山仓",
                List.of("ev_lot_" + id),
                "当面点清",
                "清仓不支持无理由退换",
                "v1");
        var lot = new ClearanceLot(
                id,
                0,
                merchantId,
                "清仓尾货-" + id,
                category,
                "PIECE",
                List.of(new ClearanceLot.AssetLine("AST-" + id, "尾货主机", 1, "台")),
                priceCents,
                true,
                disclosure,
                delivery,
                500L,
                expiresAt,
                fulfillmentMode,
                supplierId,
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? "SUP-LOT-" + id : "",
                fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP ? 2000L : null);
        insert(tx, lot);
        insert(tx, new InventoryItem(id, 0, merchantId, onHand, 0, 1, false));
        insert(tx, new Listing(
                id,
                0,
                merchantId,
                MarketScene.CLEARANCE.name(),
                id,
                0L,
                ListingState.PUBLISHED.name(),
                "approved",
                FIXED_NOW));
    }

    private static List<String> publishedListingIdsByOrder(
            CatalogReadRepository tx, CatalogReadRepository.CatalogQuery query) {
        var allPublished = new ArrayList<Listing>();
        String cursor = null;
        do {
            var page = tx.query(Listing.class,
                    new Repository.Query(null, query.merchantId(), ListingState.PUBLISHED.name(), cursor, 200));
            allPublished.addAll(page);
            cursor = page.size() == 200 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return allPublished.stream()
                .filter(listing -> query.afterId() == null || listing.id().compareTo(query.afterId()) > 0)
                .filter(listing -> query.scene() == null || listing.scene().equals(query.scene()))
                .sorted(Comparator.comparing(Listing::id))
                .limit(query.limit())
                .map(Listing::id)
                .toList();
    }

    private static String listingId(int index) {
        return String.format("lst_%03d", index);
    }

    private static void insert(Repository tx, Aggregate aggregate) {
        tx.save(aggregate, -1L);
    }

    private static CaseSupport newSupport(MemoryUnitOfWork uow) {
        return new CaseSupport(
                uow,
                new RecordJsonCodec(),
                new SecurityAdapter("test-secret-only-not-a-production-credential-123456"),
                FIXED_CLOCK,
                Settings.local());
    }

    private static final class CountingCatalogReads extends MemoryUnitOfWork.DelegatingUnitOfWork {
        private final CatalogUnitOfWork delegate;
        private final BiFunction<CatalogReadRepository, CatalogReadRepository.CatalogQuery, List<String>> customSearch;
        private final AtomicInteger findCalls = new AtomicInteger();
        private final AtomicInteger findAllCalls = new AtomicInteger();
        private final AtomicInteger queryCalls = new AtomicInteger();
        private final AtomicInteger searchCatalogIdsCalls = new AtomicInteger();

        private CountingCatalogReads(
                CatalogUnitOfWork delegate,
                BiFunction<CatalogReadRepository, CatalogReadRepository.CatalogQuery, List<String>> customSearch) {
            super(delegate);
            this.delegate = delegate;
            this.customSearch = customSearch;
        }

        void resetCounters() {
            findCalls.set(0);
            findAllCalls.set(0);
            queryCalls.set(0);
            searchCatalogIdsCalls.set(0);
        }

        int findCalls() {
            return findCalls.get();
        }

        int findAllCalls() {
            return findAllCalls.get();
        }

        int queryCalls() {
            return queryCalls.get();
        }

        int searchCatalogIdsCalls() {
            return searchCatalogIdsCalls.get();
        }

        int totalBatchAndSearchCalls() {
            return findAllCalls.get() + searchCatalogIdsCalls.get();
        }

        @Override
        public <T> T transact(Function<Repository, T> work) {
            throw new AssertionError("Public catalog query must never open a write transaction");
        }

        @Override
        public <T> T readCatalog(Function<CatalogReadRepository, T> work) {
            return delegate.readCatalog(tx -> work.apply(new CatalogReadRepository() {
                @Override
                public List<String> searchCatalogIds(CatalogQuery query) {
                    searchCatalogIdsCalls.incrementAndGet();
                    if (customSearch != null) {
                        return customSearch.apply(tx, query);
                    }
                    return tx.searchCatalogIds(query);
                }

                @Override
                public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                    findCalls.incrementAndGet();
                    return tx.find(type, id);
                }

                @Override
                public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                    findAllCalls.incrementAndGet();
                    return tx.findAll(type, ids);
                }

                @Override
                public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query query) {
                    queryCalls.incrementAndGet();
                    return tx.query(type, query);
                }
            }));
        }
    }
}
