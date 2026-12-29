package com.yifulu.market.cases;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.AssetLineRequestDTO;
import com.yifulu.market.api.dto.catalog.BulkListingImportRequestDTO;
import com.yifulu.market.api.dto.catalog.BulkListingImportRowResultDTO;
import com.yifulu.market.api.dto.catalog.ClearanceImportRowDTO;
import com.yifulu.market.api.dto.catalog.DisclosureRequestDTO;
import com.yifulu.market.api.dto.catalog.TierRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleImportRowDTO;
import com.yifulu.market.api.dto.common.DeliveryMethod;
import com.yifulu.market.cases.catalog.BulkCatalogImportCases.BulkListingImportResult;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.verification.MarketTestWorld;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * 批量导入 SKU / 资产编号按批次集合查重（零全店分页扫描）回归单测：
 * 验证批发与清仓的 {@code dryRun} 与正式导入均通过 {@link ReadRepository} 批量查重入口完成，
 * 严禁再触发全店 {@code query(WholesaleOffer/ClearanceLot)} 扫描，并保持存量重复、批内重复与空/空白编码边界语义一致。
 */
class BulkCatalogImportDedupTest {

    @Test
    void wholesaleDryRunAndFormalImportUseBatchLookupWithoutFullMerchantScan() {
        var tracking = new TrackingUnitOfWork(new MemoryUnitOfWork());
        try (var world = new MarketTestWorld(tracking)) {
            String imageId = world.proof(MarketTestWorld.SELLER, "PRODUCT").id();
            WholesaleOffer existing = world.offer(1, 1, 20);
            String existingNorm = existing.skuCode().strip().toUpperCase(Locale.ROOT);
            long beforeOffers = world.count(WholesaleOffer.class);

            // 1) dryRun=true：混合新 SKU、存量 SKU（小写+前后空白）、批内重复（小写+前后空白）、空白 SKU
            tracking.reset();
            var dryReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "WHOLESALE",
                    true,
                    List.of(
                            wholesaleRow("NEW-SKU-01", "新品1", imageId),
                            wholesaleRow("  " + existing.skuCode().toLowerCase(Locale.ROOT) + "  ", "存量重复", imageId),
                            wholesaleRow("  new-sku-01  ", "批内重复", imageId),
                            wholesaleRow("   ", "空白SKU", imageId)),
                    List.of());

            BulkListingImportResult dryResult = world.bulkImport.batchImport(
                    MarketTestWorld.SELLER, world.key(), dryReq);

            assertEquals(0, tracking.queryCalls(WholesaleOffer.class),
                    "dryRunWholesale must not paginate all merchant WholesaleOffers via query()");
            assertEquals(1, tracking.wholesaleBatchLookups.size(),
                    "dryRunWholesale must perform exactly 1 batch SKU lookup");
            assertEquals(world.merchant.id(), tracking.wholesaleBatchLookups.get(0).merchantId());
            assertEquals(Set.of("NEW-SKU-01", existingNorm), tracking.wholesaleBatchLookups.get(0).codes());

            assertTrue(dryResult.dryRun());
            assertEquals(4, dryResult.totalRows());
            assertEquals(1, dryResult.validRows());
            assertEquals(0, dryResult.createdCount());
            List<BulkListingImportRowResultDTO> rows = dryResult.results();
            assertTrue(rows.get(0).valid());
            assertFalse(rows.get(1).valid());
            assertEquals(WholesaleErrorCode.DUPLICATE_SKU.code(), rows.get(1).errorCode());
            assertFalse(rows.get(2).valid());
            assertEquals(WholesaleErrorCode.DUPLICATE_SKU.code(), rows.get(2).errorCode());
            assertFalse(rows.get(3).valid());
            assertEquals("INVALID_SKU", rows.get(3).errorCode());
            assertEquals(beforeOffers, world.count(WholesaleOffer.class));

            // 2) dryRun=false：含存量重复 SKU -> 原子拦截且 0 全店扫描
            tracking.reset();
            var dupCommitReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "WHOLESALE",
                    false,
                    List.of(
                            wholesaleRow("ATOMIC-SKU-01", "应被回滚", imageId),
                            wholesaleRow(" " + existing.skuCode().toLowerCase(Locale.ROOT) + " ", "存量冲突", imageId)),
                    List.of());
            BusinessException dupEx = assertThrows(
                    BusinessException.class,
                    () -> world.bulkImport.batchImport(MarketTestWorld.SELLER, world.key(), dupCommitReq));
            assertEquals(WholesaleErrorCode.DUPLICATE_SKU.code(), dupEx.code());
            assertEquals(0, tracking.queryCalls(WholesaleOffer.class),
                    "commitWholesaleBatch must not paginate all merchant WholesaleOffers via query()");
            assertEquals(1, tracking.wholesaleBatchLookups.size());
            assertEquals(Set.of("ATOMIC-SKU-01", existingNorm), tracking.wholesaleBatchLookups.get(0).codes());
            assertEquals(beforeOffers, world.count(WholesaleOffer.class));

            // 3) dryRun=false：含批内重复 SKU -> 原子拦截且 0 全店扫描
            tracking.reset();
            var intraBatchDupReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "WHOLESALE",
                    false,
                    List.of(
                            wholesaleRow("BATCH-DUP-01", "首个SKU", imageId),
                            wholesaleRow("  batch-dup-01  ", "批内重复SKU", imageId)),
                    List.of());
            BusinessException intraEx = assertThrows(
                    BusinessException.class,
                    () -> world.bulkImport.batchImport(MarketTestWorld.SELLER, world.key(), intraBatchDupReq));
            assertEquals(WholesaleErrorCode.DUPLICATE_SKU.code(), intraEx.code());
            assertEquals(0, tracking.queryCalls(WholesaleOffer.class));
            assertEquals(1, tracking.wholesaleBatchLookups.size());
            assertEquals(Set.of("BATCH-DUP-01"), tracking.wholesaleBatchLookups.get(0).codes());
            assertEquals(beforeOffers, world.count(WholesaleOffer.class));

            // 4) dryRun=false：合法多行正式导入成功且 0 全店扫描
            tracking.reset();
            var validCommitReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "WHOLESALE",
                    false,
                    List.of(
                            wholesaleRow("COMMIT-SKU-01", "正式导入1", imageId),
                            wholesaleRow("COMMIT-SKU-02", "正式导入2", imageId)),
                    List.of());
            BulkListingImportResult commitResult = world.bulkImport.batchImport(
                    MarketTestWorld.SELLER, world.key(), validCommitReq);
            assertEquals(0, tracking.queryCalls(WholesaleOffer.class));
            assertEquals(1, tracking.wholesaleBatchLookups.size());
            assertEquals(Set.of("COMMIT-SKU-01", "COMMIT-SKU-02"), tracking.wholesaleBatchLookups.get(0).codes());
            assertEquals(2, commitResult.createdCount());
            assertEquals(beforeOffers + 2, world.count(WholesaleOffer.class));
        }
    }

    @Test
    void clearanceDryRunAndFormalImportUseBatchLookupWithoutFullMerchantScan() {
        var tracking = new TrackingUnitOfWork(new MemoryUnitOfWork());
        try (var world = new MarketTestWorld(tracking)) {
            String imageId = world.proof(MarketTestWorld.SELLER, "PRODUCT").id();
            Instant futureExpiry = world.time.instant().plusSeconds(86400 * 10);

            // 先正式入库一个存量清仓批次（包含 1 条物理资产）
            var seedReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "CLEARANCE",
                    false,
                    List.of(),
                    List.of(clearanceRow(
                            "存量设备",
                            "PIECE",
                            List.of(new AssetLineRequestDTO("EXIST-AST-01", "存量冷柜", 2, "台")),
                            imageId,
                            futureExpiry)));
            world.bulkImport.batchImport(MarketTestWorld.SELLER, world.key(), seedReq);
            long beforeLots = world.count(ClearanceLot.class);

            // 1) dryRun=true：新资产、存量资产（小写+空白）、批内跨行重复资产、空白资产编号、null 资产列表
            tracking.reset();
            var dryReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "CLEARANCE",
                    true,
                    List.of(),
                    List.of(
                            clearanceRow(
                                    "新清仓设备",
                                    "PIECE",
                                    List.of(new AssetLineRequestDTO("NEW-AST-01", "新设备", 1, "台")),
                                    imageId,
                                    futureExpiry),
                            clearanceRow(
                                    "存量重复资产",
                                    "PIECE",
                                    List.of(new AssetLineRequestDTO("  exist-ast-01  ", "旧设备", 1, "台")),
                                    imageId,
                                    futureExpiry),
                            clearanceRow(
                                    "批内跨行重复整批",
                                    "TAKE_ALL",
                                    List.of(
                                            new AssetLineRequestDTO("NEW-AST-02", "配件A", 2, "套"),
                                            new AssetLineRequestDTO("  new-ast-01 ", "与第1行冲突", 1, "台")),
                                    imageId,
                                    futureExpiry),
                            clearanceRow(
                                    "空白资产编号",
                                    "PIECE",
                                    List.of(new AssetLineRequestDTO("   ", "空编号设备", 1, "台")),
                                    imageId,
                                    futureExpiry),
                            clearanceRow(
                                    "缺失资产列表",
                                    "PIECE",
                                    null,
                                    imageId,
                                    futureExpiry)));

            BulkListingImportResult dryResult = world.bulkImport.batchImport(
                    MarketTestWorld.SELLER, world.key(), dryReq);

            assertEquals(0, tracking.queryCalls(ClearanceLot.class),
                    "dryRunClearance must not paginate all merchant ClearanceLots via query()");
            assertEquals(1, tracking.clearanceBatchLookups.size(),
                    "dryRunClearance must perform exactly 1 batch asset ref lookup");
            assertEquals(world.merchant.id(), tracking.clearanceBatchLookups.get(0).merchantId());
            assertEquals(
                    Set.of("NEW-AST-01", "EXIST-AST-01", "NEW-AST-02"),
                    tracking.clearanceBatchLookups.get(0).codes());

            assertEquals(5, dryResult.totalRows());
            assertEquals(1, dryResult.validRows());
            assertEquals(0, dryResult.createdCount());
            List<BulkListingImportRowResultDTO> rows = dryResult.results();
            assertTrue(rows.get(0).valid());
            assertFalse(rows.get(1).valid());
            assertEquals(CatalogErrorCode.DUPLICATE_ASSET.code(), rows.get(1).errorCode());
            assertFalse(rows.get(2).valid());
            assertEquals(CatalogErrorCode.DUPLICATE_ASSET.code(), rows.get(2).errorCode());
            assertFalse(rows.get(3).valid());
            assertEquals("INVALID_ASSET_REF", rows.get(3).errorCode());
            assertFalse(rows.get(4).valid());
            assertEquals(CatalogErrorCode.INVALID_ASSET_LINES.code(), rows.get(4).errorCode());
            assertEquals(beforeLots, world.count(ClearanceLot.class));

            // 2) dryRun=false：含存量重复资产编号 -> 原子拦截且 0 全店扫描
            tracking.reset();
            var dupCommitReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "CLEARANCE",
                    false,
                    List.of(),
                    List.of(
                            clearanceRow(
                                    "应被回滚批次",
                                    "PIECE",
                                    List.of(new AssetLineRequestDTO("ROLLBACK-AST-01", "设备", 1, "台")),
                                    imageId,
                                    futureExpiry),
                            clearanceRow(
                                    "存量冲突批次",
                                    "PIECE",
                                    List.of(new AssetLineRequestDTO("exist-ast-01", "重复设备", 1, "台")),
                                    imageId,
                                    futureExpiry)));
            BusinessException dupEx = assertThrows(
                    BusinessException.class,
                    () -> world.bulkImport.batchImport(MarketTestWorld.SELLER, world.key(), dupCommitReq));
            assertEquals(CatalogErrorCode.DUPLICATE_ASSET.code(), dupEx.code());
            assertEquals(0, tracking.queryCalls(ClearanceLot.class),
                    "commitClearanceBatch must not paginate all merchant ClearanceLots via query()");
            assertEquals(1, tracking.clearanceBatchLookups.size());
            assertEquals(Set.of("ROLLBACK-AST-01", "EXIST-AST-01"), tracking.clearanceBatchLookups.get(0).codes());
            assertEquals(beforeLots, world.count(ClearanceLot.class));

            // 3) dryRun=false：合法多资产整批正式导入成功且 0 全店扫描
            tracking.reset();
            var validCommitReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "CLEARANCE",
                    false,
                    List.of(),
                    List.of(clearanceRow(
                            "正式整批资产",
                            "TAKE_ALL",
                            List.of(
                                    new AssetLineRequestDTO("COMMIT-AST-01", "设备A", 2, "台"),
                                    new AssetLineRequestDTO("COMMIT-AST-02", "设备B", 3, "台")),
                            imageId,
                            futureExpiry)));
            BulkListingImportResult commitResult = world.bulkImport.batchImport(
                    MarketTestWorld.SELLER, world.key(), validCommitReq);
            assertEquals(0, tracking.queryCalls(ClearanceLot.class));
            assertEquals(1, tracking.clearanceBatchLookups.size());
            assertEquals(Set.of("COMMIT-AST-01", "COMMIT-AST-02"), tracking.clearanceBatchLookups.get(0).codes());
            assertEquals(1, commitResult.createdCount());
            assertEquals(beforeLots + 1, world.count(ClearanceLot.class));
        }
    }

    @Test
    void emptyAndBlankCodesShortCircuitWithoutFullScanAndDefaultFallbackFiltersRequestedOnly() {
        var tracking = new TrackingUnitOfWork(new MemoryUnitOfWork());
        try (var world = new MarketTestWorld(tracking)) {
            String imageId = world.proof(MarketTestWorld.SELLER, "PRODUCT").id();
            Instant futureExpiry = world.time.instant().plusSeconds(86400 * 10);
            WholesaleOffer offer1 = world.offer(1, 1, 10);
            WholesaleOffer offer2 = world.offer(1, 1, 10);
            String sku1 = offer1.skuCode().strip().toUpperCase(Locale.ROOT);
            String sku2 = offer2.skuCode().strip().toUpperCase(Locale.ROOT);

            world.bulkImport.batchImport(
                    MarketTestWorld.SELLER,
                    world.key(),
                    new BulkListingImportRequestDTO(
                            world.merchant.id(),
                            "CLEARANCE",
                            false,
                            List.of(),
                            List.of(clearanceRow(
                                    "清仓基准",
                                    "TAKE_ALL",
                                    List.of(
                                            new AssetLineRequestDTO("BASE-AST-01", "A", 1, "台"),
                                            new AssetLineRequestDTO("BASE-AST-02", "B", 1, "台")),
                                    imageId,
                                    futureExpiry))));

            // 1) 批发全部空/空白 SKU 边界
            tracking.reset();
            var blankWholesaleReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "WHOLESALE",
                    true,
                    List.of(
                            wholesaleRow(null, "空SKU", imageId),
                            wholesaleRow("   ", "空白SKU", imageId)),
                    List.of());
            BulkListingImportResult blankWRes = world.bulkImport.batchImport(
                    MarketTestWorld.SELLER, world.key(), blankWholesaleReq);
            assertEquals(0, tracking.queryCalls(WholesaleOffer.class));
            assertEquals(1, tracking.wholesaleBatchLookups.size());
            assertTrue(tracking.wholesaleBatchLookups.get(0).codes().isEmpty());
            assertEquals(0, blankWRes.validRows());
            assertEquals("INVALID_SKU", blankWRes.results().get(0).errorCode());
            assertEquals("INVALID_SKU", blankWRes.results().get(1).errorCode());

            // 2) 清仓全部空/空白资产编号边界
            tracking.reset();
            var blankClearanceReq = new BulkListingImportRequestDTO(
                    world.merchant.id(),
                    "CLEARANCE",
                    true,
                    List.of(),
                    List.of(
                            clearanceRow("空资产列表", "PIECE", List.of(), imageId, futureExpiry),
                            clearanceRow(
                                    "空白资产编号",
                                    "PIECE",
                                    List.of(new AssetLineRequestDTO("   ", "空白", 1, "台")),
                                    imageId,
                                    futureExpiry)));
            BulkListingImportResult blankCRes = world.bulkImport.batchImport(
                    MarketTestWorld.SELLER, world.key(), blankClearanceReq);
            assertEquals(0, tracking.queryCalls(ClearanceLot.class));
            assertEquals(1, tracking.clearanceBatchLookups.size());
            assertTrue(tracking.clearanceBatchLookups.get(0).codes().isEmpty());
            assertEquals(0, blankCRes.validRows());
            assertEquals(CatalogErrorCode.INVALID_ASSET_LINES.code(), blankCRes.results().get(0).errorCode());
            assertEquals("INVALID_ASSET_REF", blankCRes.results().get(1).errorCode());

            // 3) ReadRepository 默认回退实现：精确过滤请求子集，空集合/跨商家返回空集
            world.db.readOnly(tx -> {
                assertEquals(Set.of(), tx.findExistingNormalizedWholesaleSkus(world.merchant.id(), null));
                assertEquals(Set.of(), tx.findExistingNormalizedWholesaleSkus(world.merchant.id(), List.of()));
                assertEquals(Set.of(), tx.findExistingNormalizedWholesaleSkus(world.merchant.id(), List.of("   ")));
                assertEquals(Set.of(), tx.findExistingNormalizedWholesaleSkus("other-merchant", List.of(sku1)));
                assertEquals(
                        Set.of(sku1),
                        tx.findExistingNormalizedWholesaleSkus(
                                world.merchant.id(), List.of(" " + sku1.toLowerCase(Locale.ROOT) + " ", "NON-EXIST")),
                        "Default fallback must return only requested existing SKUs, excluding unrelated " + sku2);

                assertEquals(Set.of(), tx.findExistingNormalizedClearanceAssetRefs(world.merchant.id(), null));
                assertEquals(Set.of(), tx.findExistingNormalizedClearanceAssetRefs(world.merchant.id(), List.of()));
                assertEquals(Set.of(),
                        tx.findExistingNormalizedClearanceAssetRefs("other-merchant", List.of("BASE-AST-01")));
                assertEquals(
                        Set.of("BASE-AST-01"),
                        tx.findExistingNormalizedClearanceAssetRefs(
                                world.merchant.id(), List.of("  base-ast-01 ", "NON-EXIST")),
                        "Default fallback must return only requested existing asset refs, excluding BASE-AST-02");
                return null;
            });
        }
    }

    private static WholesaleImportRowDTO wholesaleRow(String skuCode, String title, String imageId) {
        return new WholesaleImportRowDTO(
                skuCode == null ? "" : "SPU-" + skuCode.strip(),
                skuCode,
                title,
                "GENERAL",
                "箱",
                10,
                5,
                List.of(new TierRequestDTO(1, 1200), new TierRequestDTO(10, 1000)),
                "",
                Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP),
                0,
                "批量查重回归测试说明",
                List.of(imageId),
                50,
                Map.of("规格", "标准装"));
    }

    private static ClearanceImportRowDTO clearanceRow(
            String title,
            String saleMode,
            List<AssetLineRequestDTO> assets,
            String imageId,
            Instant expiresAt) {
        return new ClearanceImportRowDTO(
                title,
                "EQUIPMENT",
                saleMode,
                assets,
                150_000,
                true,
                new DisclosureRequestDTO(
                        "USED_EQUIPMENT",
                        "明示轻微使用痕迹",
                        2024,
                        "江苏苏州仓库",
                        List.of(imageId),
                        "支持现场验收自提",
                        "验货交接后按清仓约定执行",
                        "v1",
                        "自有闲置资产合法处置"),
                Set.of(DeliveryMethod.PICKUP, DeliveryMethod.SHIP),
                0,
                expiresAt);
    }

    private record LookupInvocation(String merchantId, Set<String> codes) {}

    private static final class TrackingUnitOfWork extends MemoryUnitOfWork.DelegatingUnitOfWork {
        private final Map<Class<?>, AtomicInteger> queryCounts = new ConcurrentHashMap<>();
        private final List<LookupInvocation> wholesaleBatchLookups = new ArrayList<>();
        private final List<LookupInvocation> clearanceBatchLookups = new ArrayList<>();

        private TrackingUnitOfWork(MemoryUnitOfWork delegate) {
            super(delegate);
        }

        private void reset() {
            queryCounts.clear();
            wholesaleBatchLookups.clear();
            clearanceBatchLookups.clear();
        }

        private int queryCalls(Class<?> aggregateType) {
            AtomicInteger counter = queryCounts.get(aggregateType);
            return counter == null ? 0 : counter.get();
        }

        @Override
        public <T> T transact(Function<Repository, T> work) {
            return super.transact(tx -> work.apply(wrap(Repository.class, tx)));
        }

        @Override
        public <T> T readOnly(Function<ReadRepository, T> work) {
            return super.readOnly(tx -> work.apply(wrap(ReadRepository.class, tx)));
        }

        @Override
        public <T> T readCatalog(Function<CatalogReadRepository, T> work) {
            return super.readCatalog(tx -> work.apply(wrap(CatalogReadRepository.class, tx)));
        }

        @SuppressWarnings("unchecked")
        private <I> I wrap(Class<I> iface, I delegate) {
            return (I) Proxy.newProxyInstance(
                    iface.getClassLoader(),
                    new Class<?>[]{iface},
                    (proxy, method, args) -> invokeTracked(delegate, method, args));
        }

        private Object invokeTracked(Object delegate, Method method, Object[] args) throws Throwable {
            String name = method.getName();
            if ("query".equals(name) && args != null && args.length == 2 && args[0] instanceof Class<?> type) {
                queryCounts.computeIfAbsent(type, k -> new AtomicInteger()).incrementAndGet();
            } else if ("findExistingNormalizedWholesaleSkus".equals(name) && args != null && args.length == 2) {
                wholesaleBatchLookups.add(recordLookup((String) args[0], (Collection<?>) args[1]));
            } else if ("findExistingNormalizedClearanceAssetRefs".equals(name) && args != null && args.length == 2) {
                clearanceBatchLookups.add(recordLookup((String) args[0], (Collection<?>) args[1]));
            }
            try {
                return method.invoke(delegate, args);
            } catch (InvocationTargetException ex) {
                throw ex.getTargetException();
            }
        }

        private static LookupInvocation recordLookup(String merchantId, Collection<?> rawCodes) {
            if (rawCodes == null || rawCodes.isEmpty()) {
                return new LookupInvocation(merchantId, Set.of());
            }
            var copied = new ArrayList<String>(rawCodes.size());
            for (Object item : rawCodes) {
                if (item != null) {
                    copied.add(item.toString());
                }
            }
            return new LookupInvocation(merchantId, Set.copyOf(copied));
        }
    }
}
