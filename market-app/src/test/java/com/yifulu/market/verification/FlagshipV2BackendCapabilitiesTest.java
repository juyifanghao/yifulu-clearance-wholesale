package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.trade.BuyerApprovalSheetRequestDTO;
import com.yifulu.market.api.dto.trade.SelectionRequestDTO;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.FlawHotspot;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

/**
 * 聚方好货旗舰 v2 后端增量能力验证：
 * <ol>
 *   <li>清仓瑕疵坐标点位校验（0..100 / 最多 12 个）与整批子资产分摊净值守恒；</li>
 *   <li>常购清单记忆上次实购量 {@code lastPurchasedQty} 与规格摘要 {@code specSummary}；</li>
 *   <li>首屏聚合只读投影 {@code GET /api/portal/home}（游客免登录与登录买家快捷复购）；</li>
 *   <li>未锁库《采购预算报批单》试算导出 {@code POST /api/buyer/approval-sheet}（严格金额与价税守恒、零预占库存）。</li>
 * </ol>
 */
class FlagshipV2BackendCapabilitiesTest {

    @Test
    void clearanceFlawHotspotsAndTakeAllAssetAllocationInvariants() {
        var validHotspots = List.of(
                new FlawHotspot("hs_1", 0, 100, "MINOR", "右侧面板", "轻微划痕不影响使用", "ev_1"),
                new FlawHotspot("hs_2", 42, 68, "MAJOR", "边角", "轻度凹陷", null));
        assertEquals("", validHotspots.get(1).evidenceId());

        // 坐标越界 [0, 100] 拒绝
        BusinessException badX = assertThrows(BusinessException.class,
                () -> new FlawHotspot("hs_bad_x", 101, 50, "MINOR", "面板", "越界", ""));
        assertEquals(CommonErrorCode.INVALID_ARGUMENT.code(), badX.code());
        BusinessException badY = assertThrows(BusinessException.class,
                () -> new FlawHotspot("hs_bad_y", 50, -1, "MINOR", "面板", "越界", ""));
        assertEquals(CommonErrorCode.INVALID_ARGUMENT.code(), badY.code());

        // 超过 12 个点位拒绝
        List<FlawHotspot> tooMany = IntStream.range(0, 13)
                .mapToObj(i -> new FlawHotspot("hs_" + i, i, i, "MINOR", "部位", "说明", ""))
                .toList();
        BusinessException tooManyEx = assertThrows(BusinessException.class, () -> new Disclosure(
                "USED_EQUIPMENT", "有瑕疵", 2024, "杭州", List.of("ev_img_1"),
                "现场自提", "按披露交割", "v1", "自有合法资产", tooMany));
        assertEquals(CommonErrorCode.INVALID_ARGUMENT.code(), tooManyEx.code());

        Disclosure validDisclosure = new Disclosure(
                "USED_EQUIPMENT", "两处划痕", 2024, "杭州", List.of("ev_img_1"),
                "现场自提", "按披露交割", "v1", "自有合法资产", validHotspots);
        assertEquals(2, validDisclosure.flawHotspots().size());

        Instant expiresAt = Instant.parse("2027-01-01T00:00:00Z");

        // TAKE_ALL 整批分摊：求和等于整批售价 -> 放行
        ClearanceLot balancedLot = new ClearanceLot(
                "lot_bal", 0L, "m_1", "整批注塑机与辅机", "EQUIPMENT", "TAKE_ALL",
                List.of(
                        new ClearanceLot.AssetLine("REF-1", "主机", 1, "台", 70_000L),
                        new ClearanceLot.AssetLine("REF-2", "干燥机", 2, "台", 30_000L)),
                100_000L, true, validDisclosure, Set.of(DeliveryMethod.SHIP), 500L, expiresAt);
        assertEquals(70_000L, balancedLot.assets().get(0).allocatedPriceCents());
        assertEquals(30_000L, balancedLot.assets().get(1).allocatedPriceCents());

        // TAKE_ALL 整批分摊：错和 -> 拦截
        BusinessException mismatch = assertThrows(BusinessException.class, () -> new ClearanceLot(
                "lot_bad_sum", 0L, "m_1", "整批注塑机与辅机", "EQUIPMENT", "TAKE_ALL",
                List.of(
                        new ClearanceLot.AssetLine("REF-1", "主机", 1, "台", 60_000L),
                        new ClearanceLot.AssetLine("REF-2", "干燥机", 2, "台", 30_000L)),
                100_000L, true, validDisclosure, Set.of(DeliveryMethod.SHIP), 500L, expiresAt));
        assertEquals(CommonErrorCode.INVALID_ARGUMENT.code(), mismatch.code());

        // TAKE_ALL 整批分摊：部分为空 -> 拦截
        BusinessException partial = assertThrows(BusinessException.class, () -> new ClearanceLot(
                "lot_partial", 0L, "m_1", "整批注塑机与辅机", "EQUIPMENT", "TAKE_ALL",
                List.of(
                        new ClearanceLot.AssetLine("REF-1", "主机", 1, "台", 100_000L),
                        new ClearanceLot.AssetLine("REF-2", "干燥机", 2, "台", null)),
                100_000L, true, validDisclosure, Set.of(DeliveryMethod.SHIP), 500L, expiresAt));
        assertEquals(CommonErrorCode.INVALID_ARGUMENT.code(), partial.code());

        // TAKE_ALL 整批分摊：溢出 -> 拦截
        BusinessException overflow = assertThrows(BusinessException.class, () -> new ClearanceLot(
                "lot_overflow", 0L, "m_1", "整批注塑机与辅机", "EQUIPMENT", "TAKE_ALL",
                List.of(
                        new ClearanceLot.AssetLine("REF-1", "主机", 1, "台", Long.MAX_VALUE),
                        new ClearanceLot.AssetLine("REF-2", "干燥机", 2, "台", 1L)),
                100_000L, true, validDisclosure, Set.of(DeliveryMethod.SHIP), 500L, expiresAt));
        assertEquals(CommonErrorCode.INVALID_ARGUMENT.code(), overflow.code());
    }

    @Test
    @SuppressWarnings("unchecked")
    void frequentItemsRecordsExactLastPurchasedQtyAndPortalHomeSupportsGuestAndBuyer() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String buyerToken = issueToken(f, BUYER);

            WholesaleOffer offer = f.offer(2, 1, 100);
            ClearanceLot lot = f.lot("PIECE", 20);

            // 第一次采购 4 件，第二次采购 7 件 -> totalPurchasedQty=11, lastPurchasedQty=7
            placePaidOrder(f, offer.id(), 4);
            f.time.add(60);
            placePaidOrder(f, offer.id(), 7);
            f.time.add(60);
            placePaidOrder(f, lot.id(), 3);

            // 1. 验证 /api/frequent-items 记忆 lastPurchasedQty 与 specSummary
            var freqRes = api.get("/api/frequent-items", Map.of("limit", "10"), buyerToken);
            assertEquals(200, freqRes.status(), freqRes::bodyText);
            var freqData = (Map<String, Object>) ((Map<String, Object>) f.json.parse(freqRes.bodyText())).get("data");
            var freqItems = (List<Map<String, Object>>) freqData.get("items");
            assertEquals(2, freqItems.size());

            Map<String, Object> wholesaleItem = freqItems.get(0);
            assertEquals(offer.id(), wholesaleItem.get("listingId"));
            assertEquals(11, ((Number) wholesaleItem.get("totalPurchasedQty")).intValue());
            assertEquals(7, ((Number) wholesaleItem.get("lastPurchasedQty")).intValue());
            assertTrue(wholesaleItem.containsKey("specSummary"));

            Map<String, Object> clearanceItem = freqItems.get(1);
            assertEquals(lot.id(), clearanceItem.get("listingId"));
            assertEquals(3, ((Number) clearanceItem.get("lastPurchasedQty")).intValue());

            // 2. 验证 /api/portal/home 游客免登录正常返回 200 且 quickRebuy 为空
            var guestRes = api.get("/api/portal/home");
            assertEquals(200, guestRes.status(), guestRes::bodyText);
            var guestData = (Map<String, Object>) ((Map<String, Object>) f.json.parse(guestRes.bodyText())).get("data");
            assertEquals("聚方好货", guestData.get("brandName"));
            assertEquals("江西聚方好智能科技有限公司", guestData.get("legalEntityName"));
            long serverNow = ((Number) guestData.get("serverNowEpochMs")).longValue();
            long flashEnd = ((Number) guestData.get("flashEndsAtEpochMs")).longValue();
            assertTrue(flashEnd > serverNow, "flashEndsAtEpochMs 必须大于服务端当前时间");
            assertTrue(((List<?>) guestData.get("banners")).size() >= 1);
            assertTrue(((List<?>) guestData.get("kingkongCategories")).size() >= 1);
            assertTrue(((List<?>) guestData.get("hotRankings")).size() >= 1);
            assertEquals(0, ((List<?>) guestData.get("quickRebuy")).size());

            var dual = (Map<String, Object>) guestData.get("dualChannels");
            assertEquals(1, ((Number) dual.get("wholesaleCount")).intValue());
            assertEquals(1, ((Number) dual.get("clearanceCount")).intValue());
            assertTrue(((Number) dual.get("lowestWholesalePriceCents")).longValue() > 0L);

            // 3. 验证 /api/portal/home 登录买家返回最多 4 条 quickRebuy
            var buyerRes = api.get("/api/portal/home", Map.of(), buyerToken);
            assertEquals(200, buyerRes.status(), buyerRes::bodyText);
            var buyerData = (Map<String, Object>) ((Map<String, Object>) f.json.parse(buyerRes.bodyText())).get("data");
            var quickRebuy = (List<Map<String, Object>>) buyerData.get("quickRebuy");
            assertEquals(2, quickRebuy.size());
            assertEquals(7, ((Number) quickRebuy.get(0).get("lastPurchasedQty")).intValue());

            // 4. 验证过期/伪造 token 不破坏公开首屏（优雅降级为游客态）
            var staleRes = api.get("/api/portal/home", Map.of(), "invalid-token-value");
            assertEquals(200, staleRes.status(), staleRes::bodyText);
            var staleData = (Map<String, Object>) ((Map<String, Object>) f.json.parse(staleRes.bodyText())).get("data");
            assertEquals(0, ((List<?>) staleData.get("quickRebuy")).size());
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void approvalSheetIsReadOnlyDoesNotReserveStockAndConservesTaxAndMoney() {
        try (var f = new MarketTestWorld()) {
            var api = MockMvcApiDriver.of(f);
            String buyerToken = issueToken(f, BUYER);

            WholesaleOffer offer = f.offer(2, 1, 100);
            InventoryItem beforeStock = f.get(InventoryItem.class, offer.stockId());

            String bodyJson = f.json.encode(new BuyerApprovalSheetRequestDTO(
                    List.of(new SelectionRequestDTO(offer.id(), 5, null)),
                    "SHIP", null, "华东制造采购部"));

            // 未登录访问必须 401
            var unauth = api.post("/api/buyer/approval-sheet", bodyJson);
            assertEquals(401, unauth.status());

            // 登录买家请求未锁库《采购预算报批单》
            var res = api.post("/api/buyer/approval-sheet", buyerToken, bodyJson);
            assertEquals(200, res.status(), res::bodyText);

            var data = (Map<String, Object>) ((Map<String, Object>) f.json.parse(res.bodyText())).get("data");
            long goodsCents = ((Number) data.get("goodsCents")).longValue();
            long discountCents = ((Number) data.get("discountCents")).longValue();
            long freightCents = ((Number) data.get("freightCents")).longValue();
            long payableCents = ((Number) data.get("payableCents")).longValue();
            int taxRate = ((Number) data.get("taxRatePercent")).intValue();
            long exTaxCents = ((Number) data.get("exTaxCents")).longValue();
            long taxCents = ((Number) data.get("taxCents")).longValue();

            assertEquals(goodsCents - discountCents + freightCents, payableCents,
                    "严格守恒: goodsCents - discountCents + freightCents == payableCents");
            assertEquals(13, taxRate);
            assertEquals(payableCents, exTaxCents + taxCents,
                    "严格守恒: exTaxCents + taxCents == payableCents");
            assertEquals((payableCents * 100L + 56L) / 113L, exTaxCents);
            assertEquals("华东制造采购部", data.get("buyerOrgName"));
            assertTrue(String.valueOf(data.get("sheetNo")).startsWith("BAP-"));
            String summary = String.valueOf(data.get("copySummaryText"));
            assertFalse(summary.isBlank());
            assertTrue(summary.contains("华东制造采购部"));
            assertTrue(summary.contains("未锁库"));

            // 断言库存完全未预占、未扣减
            InventoryItem afterStock = f.get(InventoryItem.class, offer.stockId());
            assertEquals(beforeStock.reserved(), afterStock.reserved(), "报批单不得预占库存");
            assertEquals(beforeStock.sold(), afterStock.sold(), "报批单不得增加已售");
            assertEquals(beforeStock.available(), afterStock.available(), "报批单不得扣减可售库存");
        }
    }

    private static TradeOrder placePaidOrder(MarketTestWorld f, String listingId, int qty) {
        TradeOrder order = f.order(listingId, qty);
        f.paid(order);
        return f.get(TradeOrder.class, order.id());
    }

    private static String issueToken(MarketTestWorld f, Actor actor) {
        String token = "tok-" + actor.userId() + "-" + UUID.randomUUID();
        f.s.userSessionStore().insert(new Session(
                f.s.security.hash(token),
                0,
                actor.userId(),
                f.time.instant().plusSeconds(3600),
                false));
        return token;
    }
}
