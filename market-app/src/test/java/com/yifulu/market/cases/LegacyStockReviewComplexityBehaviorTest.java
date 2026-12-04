package com.yifulu.market.cases;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.model.valobj.StocktakeIdentities;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Wave 3 W3-04 行为锁定特征测试：
 * 1) LegacyStockReview.pausedStockIds / loadMerchantHistory 三阶段短路与精确仓储查询次数；
 * 2) LegacyStockReview.count 在历史无 units 盘点与现代有 units 盘点下的减记恢复与查询边界。
 */
class LegacyStockReviewComplexityBehaviorTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-10-10T08:00:00Z");

    @Test
    void loadMerchantHistoryShortCircuitsReviewAndReservationScansByEvidenceStage() {
        String buyerId = "buyer-ls-1";
        String merchantEmpty = "mch-ls-empty";
        String merchantPossiblyKept = "mch-ls-pk";
        String merchantKept = "mch-ls-kept";

        try (var memory = new MemoryUnitOfWork()) {
            // 场景 A：商户无 REFUNDED 售后 -> 仅扫 AfterSalesCase 1 次，短路跳过 ReviewRecord 与 StockReservation
            var emptyItem = new InventoryItem("stk-empty", 0, merchantEmpty, 5, 0, 1, false, 0, 1, true, null);
            var countsA = new HashMap<String, Integer>();
            Set<String> pausedA = memory.readOnly(tx -> LegacyStockReview.pausedStockIds(
                    countingReadRepository(tx, countsA), List.of(emptyItem)));
            assertTrue(pausedA.isEmpty());
            assertEquals(Map.of("query:AfterSalesCase", 1), countsA);

            // 场景 B：有 possiblyKept（legacyRestockSource=true + 已发货未全收 + paidQty>unshipped）但 kept=0
            // -> 扫 AfterSalesCase + findAll(RefundOrder/TradeOrder) + 扫 ReviewRecord，但短路跳过 StockReservation
            var pkItem = new InventoryItem("stk-pk", 0, merchantPossiblyKept, 5, 0, 2, false, 0, 0, true, null);
            OrderLine pkLine = clearanceLine("line-pk", "stk-pk", 2, 20000L);
            var pkBudget = new RefundBudget(Map.of(), Map.of("line-pk", 1), Map.of(), Map.of("line-pk", 10000L),
                    0L, 0L, Map.of(), Map.of("line-pk", 1), Map.of());
            var pkOrder = clearanceOrder("ord-pk", buyerId, merchantPossiblyKept, pkLine,
                    Map.of("line-pk", 1), Map.of(), pkBudget);
            var pkCase = new AfterSalesCase("as-pk", 0, buyerId, merchantPossiblyKept, "ord-pk",
                    AfterSalesType.REFUND_ONLY.name(),
                    new RefundBudget.Allocation(Map.of("line-pk", 1), Map.of("line-pk", 10000L), 0L),
                    "破损", List.of("ev-1"), AfterSalesState.REFUNDED.name(), "已退", "", "",
                    FIXED_NOW, FIXED_NOW.plusSeconds(3600), List.of(), null, true, null, Map.of(), Map.of());
            var pkRefund = succeededRefund("as-pk", buyerId, merchantPossiblyKept, "ord-pk");
            memory.transact(tx -> {
                tx.save(pkOrder, -1);
                tx.save(pkCase, -1);
                tx.save(pkRefund, -1);
                return null;
            });
            var countsB = new HashMap<String, Integer>();
            Set<String> pausedB = memory.readOnly(tx -> LegacyStockReview.pausedStockIds(
                    countingReadRepository(tx, countsB), List.of(pkItem)));
            assertEquals(Set.of("stk-pk"), pausedB);
            assertEquals(Map.of(
                    "query:AfterSalesCase", 1,
                    "findAll:RefundOrder", 1,
                    "findAll:TradeOrder", 1,
                    "query:ReviewRecord", 1), countsB);

            // 场景 C：有 kept > 0（整行已收货 + 仅退款）-> 必须进入第三阶段扫 StockReservation 并批量查 TradeOrder
            var keptItem = new InventoryItem("stk-kept", 0, merchantKept, 3, 0, 1, false, 0, 0, true, null);
            OrderLine keptLine = clearanceLine("line-kept", "stk-kept", 2, 20000L);
            var keptBudget = new RefundBudget(Map.of(), Map.of("line-kept", 1), Map.of(), Map.of("line-kept", 10000L),
                    0L, 0L, Map.of(), Map.of(), Map.of());
            var keptOrder = clearanceOrder("ord-kept", buyerId, merchantKept, keptLine,
                    Map.of("line-kept", 2), Map.of("line-kept", 2), keptBudget);
            var keptCase = new AfterSalesCase("as-kept", 0, buyerId, merchantKept, "ord-kept",
                    AfterSalesType.REFUND_ONLY.name(),
                    new RefundBudget.Allocation(Map.of("line-kept", 1), Map.of("line-kept", 10000L), 0L),
                    "仅退款留货", List.of("ev-1"), AfterSalesState.REFUNDED.name(), "已退", "", "",
                    FIXED_NOW, FIXED_NOW.plusSeconds(3600), List.of(), null, false, null, Map.of(), Map.of());
            var keptRefund = succeededRefund("as-kept", buyerId, merchantKept, "ord-kept");
            var confirmedHold = new StockReservation("ord-kept", 0, buyerId, merchantKept,
                    Map.of("stk-kept", 2), FIXED_NOW.plusSeconds(3600), "CONFIRMED");
            memory.transact(tx -> {
                tx.save(keptOrder, -1);
                tx.save(keptCase, -1);
                tx.save(keptRefund, -1);
                tx.save(confirmedHold, -1);
                return null;
            });
            var countsC = new HashMap<String, Integer>();
            Set<String> pausedC = memory.readOnly(tx -> LegacyStockReview.pausedStockIds(
                    countingReadRepository(tx, countsC), List.of(keptItem)));
            assertEquals(Set.of("stk-kept"), pausedC);
            assertEquals(Map.of(
                    "query:AfterSalesCase", 1,
                    "findAll:RefundOrder", 1,
                    "findAll:TradeOrder", 2,
                    "query:ReviewRecord", 1,
                    "query:StockReservation", 1), countsC);
        }
    }

    @Test
    void countRecoversTotalOnlyWriteDownsAndSkipsWriteDownScanWhenCountedUnitsExist() {
        var codec = new RecordJsonCodec();
        String merchantId = "mch-cnt-1";
        String stockId = "lot-cnt-1";

        try (var memory = new MemoryUnitOfWork()) {
            var disclosure = new Disclosure("USED_EQUIPMENT", "轻微划痕", 2024, "杭州", List.of("ev-1"),
                    "仓库交接", "不退换", "v1");
            var lot = new ClearanceLot(stockId, 0, merchantId, "清仓测试批次", "GENERAL", "PIECE",
                    List.of(new ClearanceLot.AssetLine("asset-1", "测试设备", 10, "台")), 5000L, false,
                    disclosure, Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.plusSeconds(86400));
            // 1) 历史 total-only 盘点（prior != null && prior.units() == null）：从 LEGACY_STOCKTAKE_RECORDED 恢复减记量 2
            var priorTotalOnly = new InventoryItem.LegacyStocktake(false, 0, 0, Set.of(), null);
            var legacyStock = new InventoryItem(stockId, 1, merchantId, 3, 0, 1, false, 0, 0, true, priorTotalOnly);
            var writeDownReview = new ReviewRecord("rev-wd-1", 0, "support", merchantId, "InventoryItem", stockId,
                    1, "LEGACY_STOCKTAKE_RECORDED", "旧版盘点减记",
                    codec.encode(Map.of("priorOnHand", 5, "correctedOnHand", 3)), FIXED_NOW);
            memory.transact(tx -> {
                tx.save(lot, -1);
                tx.save(writeDownReview, -1);
                return null;
            });
            var emptyManifest = new LegacyStockReview.Manifest(
                    Set.of(), Set.of(), Set.of(), Set.of(), Set.of(), Set.of(), 0, Map.of());
            var countsLegacy = new HashMap<String, Integer>();
            InventoryItem recounted = memory.readOnly(tx -> LegacyStockReview.count(
                    countingReadRepository(tx, countsLegacy), legacyStock, 3, emptyManifest, codec));
            assertEquals(0, recounted.onHand());
            assertEquals(5, recounted.legacyStocktake().units().missingBooked());
            assertFalse(recounted.legacyStocktake().shortage());
            // 1 次 LEGACY_STOCKTAKE_RECORDED 恢复减记 + 1 次 loadMerchantHistory 扫 LEGACY_RESTOCK_UNIT_VERIFIED
            assertEquals(2, countsLegacy.getOrDefault("query:ReviewRecord", 0));
            assertEquals(1, countsLegacy.getOrDefault("get:ClearanceLot", 0));

            // 2) 现代盘点（prior.units() != null 且无新 O: 原品）：跳过历史减记 ReviewRecord 与 ClearanceLot 查询
            var modernUnits = new InventoryItem.CountedUnits(2, 0, Set.of(), Set.of(), Set.of(), Set.of(),
                    StocktakeIdentities.initial(5, 0));
            var priorModern = new InventoryItem.LegacyStocktake(false, 0, 0, Set.of(), modernUnits);
            var modernStock = new InventoryItem(stockId, 2, merchantId, 3, 0, 1, false, 0, 0, true, priorModern);
            var countsModern = new HashMap<String, Integer>();
            InventoryItem recountedModern = memory.readOnly(tx -> LegacyStockReview.count(
                    countingReadRepository(tx, countsModern), modernStock, 3, emptyManifest, codec));
            assertEquals(0, recountedModern.onHand());
            assertEquals(5, recountedModern.legacyStocktake().units().missingBooked());
            assertEquals(0, countsModern.getOrDefault("query:ReviewRecord", 0));
            assertEquals(0, countsModern.getOrDefault("get:ClearanceLot", 0));
        }
    }

    private static OrderLine clearanceLine(String lineId, String stockId, int qty, long goodsCents) {
        return new OrderLine(lineId, "lst-" + stockId, stockId, 0L, "清仓测试货", qty, goodsCents,
                "PIECE", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE, "", "", 0L);
    }

    private static TradeOrder clearanceOrder(
            String id,
            String buyerId,
            String merchantId,
            OrderLine line,
            Map<String, Integer> shipped,
            Map<String, Integer> received,
            RefundBudget budget) {
        return new TradeOrder(id, 0, buyerId, merchantId, MarketScene.CLEARANCE.name(), List.of(line),
                line.goodsCents(), 0L, line.goodsCents(),
                new Delivery(DeliveryMethod.SHIP, "买家", "13800000001", "杭州市测试路1号", "", "", "", ""),
                "payee-ls", "ACTIVE", "PAID", shipped, received, budget,
                FIXED_NOW.minusSeconds(600), FIXED_NOW.plusSeconds(3600), SellerType.SELF_OPERATED.name());
    }

    private static RefundOrder succeededRefund(String caseId, String buyerId, String merchantId, String orderId) {
        return new RefundOrder("refund_" + caseId, 0, buyerId, merchantId, orderId, "pay_" + orderId, caseId,
                10000L, "SUCCEEDED", "ext-" + caseId, FIXED_NOW.plusSeconds(60), "req", "app",
                FIXED_NOW.plusSeconds(60), FIXED_NOW.plusSeconds(60), "WECHAT", "SUCCESS");
    }

    private static ReadRepository countingReadRepository(ReadRepository delegate, Map<String, Integer> counts) {
        return (ReadRepository) Proxy.newProxyInstance(
                ReadRepository.class.getClassLoader(),
                new Class<?>[]{ReadRepository.class},
                (proxy, method, args) -> {
                    String name = method.getName();
                    if (("query".equals(name) || "find".equals(name) || "get".equals(name) || "findAll".equals(name))
                            && args != null && args.length >= 1 && args[0] instanceof Class<?> type) {
                        counts.merge(name + ":" + type.getSimpleName(), 1, Integer::sum);
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }
}
