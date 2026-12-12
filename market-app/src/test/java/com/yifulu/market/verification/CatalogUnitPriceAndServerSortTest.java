package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * P1-01 / P1-02 / P1-03 回归验证：
 * <ul>
 *   <li>P1-01：清仓商品（PIECE 自定义单位如「箱」、TAKE_ALL「整批」）在列表与详情顶层 {@code unit} 一致输出；</li>
 *   <li>P1-02：批发商品暴露实际起批命中档单价 {@code moqUnitPriceCents}、最低起批总额 {@code minPurchaseTotalCents}、
 *       最低阶梯单价 {@code lowestUnitPriceCents} 与混批豁免标志 {@code mixedMoqWaivable}，且 {@code priceCents} 与实际起批单价对齐；</li>
 *   <li>P1-03：{@code GET /api/catalog} 支持 {@code sortBy}（DEFAULT / PRICE_ASC / PRICE_DESC）与 {@code inStockOnly}，
 *       第一页高价售罄/不足起批、第二页低价现货时直接返回 ¥2 现货并跨页确定性复合游标无重无漏。</li>
 * </ul>
 */
class CatalogUnitPriceAndServerSortTest {

    @Test
    @SuppressWarnings("unchecked")
    void clearancePieceAndTakeAllExposeAuthoritativeTopLevelUnitAcrossListAndDetail() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure(
                    "NEW_OVERSTOCK",
                    "外箱轻微压痕",
                    2025,
                    "杭州萧山仓",
                    List.of(img.id()),
                    "仓交或物流",
                    "按清仓规则处理",
                    "policy-v1");

            var pieceBoxLot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(),
                    "304不锈钢保温餐盒清仓",
                    "EQUIPMENT",
                    "PIECE",
                    List.of(new ClearanceLot.AssetLine(f.key(), "保温餐盒整箱", 10, "箱")),
                    12_000L,
                    false,
                    disclosure,
                    Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP),
                    500L,
                    f.time.instant().plusSeconds(86_400)));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(pieceBoxLot.id(), pieceBoxLot.version(), true, "通过"));

            var takeAllLot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(),
                    "门店撤场冷柜配件整批",
                    "EQUIPMENT",
                    "TAKE_ALL",
                    List.of(
                            new ClearanceLot.AssetLine(f.key(), "商用冷柜", 2, "台"),
                            new ClearanceLot.AssetLine(f.key(), "密封胶条", 5, "箱")),
                    68_000L,
                    true,
                    disclosure,
                    Set.of(DeliveryMethod.PICKUP),
                    0L,
                    f.time.instant().plusSeconds(86_400)));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(takeAllLot.id(), takeAllLot.version(), true, "通过"));

            var listHttp = getData(f, router, "/api/catalog",
                    Map.of("scene", "CLEARANCE", "merchantId", f.merchant.id()));
            var items = (List<Map<String, Object>>) listHttp.get("items");
            assertEquals(2, items.size());

            var pieceListRow = findById(items, pieceBoxLot.id());
            assertEquals("箱", pieceListRow.get("unit"));
            assertEquals(12_000, ((Number) pieceListRow.get("priceCents")).intValue());
            assertEquals(12_000, ((Number) pieceListRow.get("minPurchaseTotalCents")).intValue());
            assertEquals(10, ((Number) pieceListRow.get("available")).intValue());
            assertFalse(pieceListRow.containsKey("moqUnitPriceCents"));
            assertFalse(pieceListRow.containsKey("lowestUnitPriceCents"));
            assertFalse(pieceListRow.containsKey("mixedMoqWaivable"));

            var takeAllListRow = findById(items, takeAllLot.id());
            assertEquals("整批", takeAllListRow.get("unit"));
            assertEquals(68_000, ((Number) takeAllListRow.get("minPurchaseTotalCents")).intValue());

            var pieceDetailHttp = getData(f, router, "/api/catalog/" + pieceBoxLot.id(), Map.of());
            assertEquals("箱", pieceDetailHttp.get("unit"));
            assertEquals(12_000, ((Number) pieceDetailHttp.get("minPurchaseTotalCents")).intValue());

            var takeAllDetailHttp = getData(f, router, "/api/catalog/" + takeAllLot.id(), Map.of());
            assertEquals("整批", takeAllDetailHttp.get("unit"));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void wholesaleExposesMoqUnitPriceAndMinPurchaseTotalWithoutMisleadingSinglePiecePrice() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            var img = f.proof(SELLER, "PRODUCT");

            // 1) 无混批豁免：tiers=[1~9: ¥10, 10~99: ¥8, 100+: ¥6.50], minOrderQty=10 -> 实际起批单价 ¥8.00，最低总额 ¥80.00
            var strictMoqOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(),
                    "spu-strict-moq",
                    "SKU-MOQ-10-A",
                    "加厚封箱胶带整箱批",
                    "GENERAL",
                    "件",
                    10,
                    5,
                    List.of(
                            new WholesaleOffer.Tier(1, 1_000L),
                            new WholesaleOffer.Tier(10, 800L),
                            new WholesaleOffer.Tier(100, 650L)),
                    "",
                    Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP),
                    300L,
                    "高粘封箱胶带",
                    List.of(img.id()),
                    200,
                    Map.of("宽度", "4.5cm")));
            var siblingMoqOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(),
                    "spu-strict-moq",
                    "SKU-MOQ-10-B",
                    "加厚封箱胶带宽版",
                    "GENERAL",
                    "件",
                    20,
                    10,
                    List.of(
                            new WholesaleOffer.Tier(1, 1_200L),
                            new WholesaleOffer.Tier(20, 900L)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    300L,
                    "宽版封箱胶带",
                    List.of(img.id()),
                    200,
                    Map.of("宽度", "6.0cm")));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(strictMoqOffer.id(), strictMoqOffer.version(), true, "通过"));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(siblingMoqOffer.id(), siblingMoqOffer.version(), true, "通过"));

            // 2) 支持混批豁免单款起批：waiveSkuMinimum=true，单位一致
            var waivePolicy = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(f.merchant.id(), "QUANTITY", 10, true, "件"));
            var waivedOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(),
                    "spu-waived-moq",
                    "SKU-WAIVED-10",
                    "混批豁免劳保手套",
                    "GENERAL",
                    "件",
                    10,
                    1,
                    List.of(
                            new WholesaleOffer.Tier(1, 1_000L),
                            new WholesaleOffer.Tier(10, 800L)),
                    waivePolicy.id(),
                    Set.of(DeliveryMethod.SHIP),
                    200L,
                    "支持同店混批豁免单款起批",
                    List.of(img.id()),
                    50));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(waivedOffer.id(), waivedOffer.version(), true, "通过"));

            var listHttp = getData(f, router, "/api/catalog",
                    Map.of("scene", "WHOLESALE", "merchantId", f.merchant.id()));
            var rows = (List<Map<String, Object>>) listHttp.get("items");

            var strictRow = findById(rows, strictMoqOffer.id());
            assertEquals(800L, ((Number) strictRow.get("priceCents")).longValue());
            assertEquals(800L, ((Number) strictRow.get("moqUnitPriceCents")).longValue());
            assertEquals(8_000L, ((Number) strictRow.get("minPurchaseTotalCents")).longValue());
            assertEquals(650L, ((Number) strictRow.get("lowestUnitPriceCents")).longValue());
            assertEquals(Boolean.FALSE, strictRow.get("mixedMoqWaivable"));

            var waivedRow = findById(rows, waivedOffer.id());
            assertEquals(800L, ((Number) waivedRow.get("priceCents")).longValue());
            assertEquals(800L, ((Number) waivedRow.get("moqUnitPriceCents")).longValue());
            assertEquals(8_000L, ((Number) waivedRow.get("minPurchaseTotalCents")).longValue());
            assertEquals(800L, ((Number) waivedRow.get("lowestUnitPriceCents")).longValue());
            assertEquals(Boolean.TRUE, waivedRow.get("mixedMoqWaivable"));

            var detailHttp = getData(f, router, "/api/catalog/" + strictMoqOffer.id(), Map.of());
            assertEquals(800L, ((Number) detailHttp.get("priceCents")).longValue());
            assertEquals(800L, ((Number) detailHttp.get("moqUnitPriceCents")).longValue());
            assertEquals(8_000L, ((Number) detailHttp.get("minPurchaseTotalCents")).longValue());
            assertEquals(650L, ((Number) detailHttp.get("lowestUnitPriceCents")).longValue());
            assertEquals(Boolean.FALSE, detailHttp.get("mixedMoqWaivable"));

            var siblings = (List<Map<String, Object>>) detailHttp.get("siblingSkus");
            assertEquals(2, siblings.size());
            var siblingB = siblings.stream()
                    .filter(s -> "SKU-MOQ-10-B".equals(s.get("skuCode")))
                    .findFirst()
                    .orElseThrow();
            assertEquals(900L, ((Number) siblingB.get("priceCents")).longValue());
            assertEquals(900L, ((Number) siblingB.get("moqUnitPriceCents")).longValue());
            assertEquals(18_000L, ((Number) siblingB.get("minPurchaseTotalCents")).longValue());
            assertEquals(900L, ((Number) siblingB.get("lowestUnitPriceCents")).longValue());
            assertEquals(Boolean.FALSE, siblingB.get("mixedMoqWaivable"));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void serverInStockFilterAndGlobalPriceSortReturnSecondPageTwoYuanItemFirstAndPaginateDeterministically() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure(
                    "NEW_OVERSTOCK",
                    "全新尾货",
                    2025,
                    "杭州总仓",
                    List.of(img.id()),
                    "快递或自提",
                    "标准质保",
                    "policy-v1");

            // 1) 先构造超过 1 页（105 条）高价或低价但不可购买的商品（清仓售罄 + 批发库存不足起批量且无混批豁免）
            for (int i = 0; i < 105; i++) {
                if (i % 2 == 0) {
                    // 高价（或极低价 ¥1）但已售罄的批发品 / 不足起批的批发品
                    long unitPrice = (i == 0) ? 100L : (20_000L + i * 10L);
                    int initialStock = (i % 4 == 0) ? 4 : 5;
                    var offer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                            f.merchant.id(),
                            "spu-soldout-" + i,
                            String.format("SKU-OUT-%03d", i),
                            "售罄或不足起批品-" + i,
                            "GENERAL",
                            "件",
                            10,
                            5,
                            List.of(new WholesaleOffer.Tier(1, unitPrice)),
                            "",
                            Set.of(DeliveryMethod.SHIP),
                            0L,
                            "不可购样本",
                            List.of(img.id()),
                            initialStock));
                    f.listings.reviewListing(REVIEWER, f.key(),
                            new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));
                    if (i % 4 != 0) {
                        var stk = f.get(InventoryItem.class, offer.id());
                        f.inventory.stock(SELLER, f.key(),
                                new StockAdjustRequestDTO(offer.id(), stk.version(), -initialStock, "盘点清零"));
                    }
                } else {
                    var lot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                            f.merchant.id(),
                            "售罄清仓品-" + i,
                            "EQUIPMENT",
                            "PIECE",
                            List.of(new ClearanceLot.AssetLine(f.key(), "售罄箱货-" + i, 1, "箱")),
                            30_000L + i * 10L,
                            false,
                            disclosure,
                            Set.of(DeliveryMethod.SHIP),
                            0L,
                            f.time.instant().plusSeconds(86_400)));
                    f.listings.reviewListing(REVIEWER, f.key(),
                            new ListingReviewRequestDTO(lot.id(), lot.version(), true, "通过"));
                    var stk = f.get(InventoryItem.class, lot.id());
                    f.inventory.stock(SELLER, f.key(),
                            new StockAdjustRequestDTO(lot.id(), stk.version(), -1, "清仓售出"));
                }
            }

            // 2) 在自然 ID 顺序第 2 页之后灌入 106 条可购买现货（跨批发与清仓，含 ¥2.00 最低价现货、同价并列及 MOQ 阶梯价 ¥8.00）
            var expectedInStockIds = new HashSet<String>();

            var twoYuanOffer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(),
                    "spu-instock-2yuan",
                    "SKU-2YUAN",
                    "二元现货爆款胶带",
                    "GENERAL",
                    "卷",
                    5,
                    5,
                    List.of(new WholesaleOffer.Tier(1, 500L), new WholesaleOffer.Tier(5, 200L)),
                    "",
                    Set.of(DeliveryMethod.SHIP),
                    0L,
                    "5卷起批单价2元",
                    List.of(img.id()),
                    100));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(twoYuanOffer.id(), twoYuanOffer.version(), true, "通过"));
            expectedInStockIds.add(twoYuanOffer.id());

            var fiveYuanClearance = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    f.merchant.id(),
                    "五元现货清仓收纳箱",
                    "EQUIPMENT",
                    "PIECE",
                    List.of(new ClearanceLot.AssetLine(f.key(), "收纳箱", 20, "箱")),
                    500L,
                    false,
                    disclosure,
                    Set.of(DeliveryMethod.SHIP),
                    0L,
                    f.time.instant().plusSeconds(86_400)));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(fiveYuanClearance.id(), fiveYuanClearance.version(), true, "通过"));
            expectedInStockIds.add(fiveYuanClearance.id());

            for (int k = 0; k < 104; k++) {
                // 包含大量并列价格（如 800, 800, 900, 900...）检验 (price, id) 复合游标翻页不漏项不重项
                long tierMoqPrice = 800L + (k / 3) * 100L;
                if (k % 5 == 0) {
                    var lot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                            f.merchant.id(),
                            "现货清仓批次-" + k,
                            "EQUIPMENT",
                            "PIECE",
                            List.of(new ClearanceLot.AssetLine(f.key(), "清仓资产-" + k, 8, "箱")),
                            tierMoqPrice,
                            false,
                            disclosure,
                            Set.of(DeliveryMethod.SHIP),
                            0L,
                            f.time.instant().plusSeconds(86_400)));
                    f.listings.reviewListing(REVIEWER, f.key(),
                            new ListingReviewRequestDTO(lot.id(), lot.version(), true, "通过"));
                    expectedInStockIds.add(lot.id());
                } else {
                    var offer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                            f.merchant.id(),
                            "spu-instock-" + k,
                            String.format("SKU-IN-%03d", k),
                            "现货批发商品-" + k,
                            "GENERAL",
                            "件",
                            10,
                            5,
                            List.of(
                                    new WholesaleOffer.Tier(1, tierMoqPrice + 300L),
                                    new WholesaleOffer.Tier(10, tierMoqPrice)),
                            "",
                            Set.of(DeliveryMethod.SHIP),
                            0L,
                            "现货批发",
                            List.of(img.id()),
                            50));
                    f.listings.reviewListing(REVIEWER, f.key(),
                            new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));
                    expectedInStockIds.add(offer.id());
                }
            }
            assertEquals(106, expectedInStockIds.size());

            // 3) 验证 PRICE_ASC + inStockOnly=true：第 1 页第 1 条必须是 ¥2.00（200分）现货，且满页 100 条全部可购买
            var ascPage1 = getData(f, router, "/api/catalog",
                    Map.of("inStockOnly", "true", "sortBy", "PRICE_ASC"));
            var ascItems1 = (List<Map<String, Object>>) ascPage1.get("items");
            assertEquals(100, ascItems1.size());
            assertEquals(twoYuanOffer.id(), ascItems1.get(0).get("id"));
            assertEquals(200L, ((Number) ascItems1.get(0).get("priceCents")).longValue());
            assertEquals(fiveYuanClearance.id(), ascItems1.get(1).get("id"));
            assertEquals(500L, ((Number) ascItems1.get(1).get("priceCents")).longValue());
            String ascCursor1 = (String) ascPage1.get("nextCursor");
            assertNotNull(ascCursor1);
            assertTrue(ascCursor1.startsWith("p:"), "Price sort cursor must encode composite p:<price>:<id>");

            var ascPage2 = getData(f, router, "/api/catalog",
                    Map.of("inStockOnly", "true", "sortBy", "PRICE_ASC", "cursor", ascCursor1));
            var ascItems2 = (List<Map<String, Object>>) ascPage2.get("items");
            assertEquals(6, ascItems2.size());
            assertNull(ascPage2.get("nextCursor"));

            var allAsc = new ArrayList<Map<String, Object>>(106);
            allAsc.addAll(ascItems1);
            allAsc.addAll(ascItems2);
            var seenAscIds = new HashSet<String>();
            for (int idx = 0; idx < allAsc.size(); idx++) {
                var row = allAsc.get(idx);
                String id = (String) row.get("id");
                assertTrue(seenAscIds.add(id), "Duplicate item across PRICE_ASC cursor pages: " + id);
                assertEquals("AVAILABLE", row.get("availability"));
                assertTrue(((Number) row.get("available")).intValue() > 0);
                if (idx > 0) {
                    var prev = allAsc.get(idx - 1);
                    long prevPrice = ((Number) prev.get("priceCents")).longValue();
                    long currPrice = ((Number) row.get("priceCents")).longValue();
                    assertTrue(
                            prevPrice < currPrice
                                    || (prevPrice == currPrice && ((String) prev.get("id")).compareTo(id) < 0),
                            "Global PRICE_ASC total order violated at index " + idx);
                }
            }
            assertEquals(expectedInStockIds, seenAscIds, "PRICE_ASC + inStockOnly must visit all 106 in-stock items");

            // 4) 验证 PRICE_DESC + inStockOnly=true 全量游标翻页无重无漏、全局单调递减
            var descPage1 = getData(f, router, "/api/catalog",
                    Map.of("inStockOnly", "true", "sortBy", "PRICE_DESC"));
            var descItems1 = (List<Map<String, Object>>) descPage1.get("items");
            assertEquals(100, descItems1.size());
            String descCursor1 = (String) descPage1.get("nextCursor");
            assertNotNull(descCursor1);

            var descPage2 = getData(f, router, "/api/catalog",
                    Map.of("inStockOnly", "true", "sortBy", "PRICE_DESC", "cursor", descCursor1));
            var descItems2 = (List<Map<String, Object>>) descPage2.get("items");
            assertEquals(6, descItems2.size());
            assertNull(descPage2.get("nextCursor"));
            assertEquals(twoYuanOffer.id(), descItems2.get(descItems2.size() - 1).get("id"));

            var allDesc = new ArrayList<Map<String, Object>>(106);
            allDesc.addAll(descItems1);
            allDesc.addAll(descItems2);
            var seenDescIds = new HashSet<String>();
            for (int idx = 0; idx < allDesc.size(); idx++) {
                var row = allDesc.get(idx);
                String id = (String) row.get("id");
                assertTrue(seenDescIds.add(id), "Duplicate item across PRICE_DESC cursor pages: " + id);
                if (idx > 0) {
                    var prev = allDesc.get(idx - 1);
                    long prevPrice = ((Number) prev.get("priceCents")).longValue();
                    long currPrice = ((Number) row.get("priceCents")).longValue();
                    assertTrue(
                            prevPrice > currPrice
                                    || (prevPrice == currPrice && ((String) prev.get("id")).compareTo(id) < 0),
                            "Global PRICE_DESC total order violated at index " + idx);
                }
            }
            assertEquals(expectedInStockIds, seenDescIds);

            // 5) 非法 sortBy 与非法价格游标返回 HTTP 400 INVALID_ARGUMENT
            var badSortResp = router.get("/api/catalog", Map.of("sortBy", "RANDOM_ORDER"));
            assertEquals(400, badSortResp.status());
            var badSortBody = (Map<String, Object>) f.json.parse(badSortResp.bodyText());
            assertEquals("INVALID_ARGUMENT", badSortBody.get("code"));

            var badCursorResp = router.get("/api/catalog",
                    Map.of("sortBy", "PRICE_ASC", "cursor", "not_a_price_cursor"));
            assertEquals(400, badCursorResp.status());
            var badCursorBody = (Map<String, Object>) f.json.parse(badCursorResp.bodyText());
            assertEquals("INVALID_ARGUMENT", badCursorBody.get("code"));

            // 6) QueryFacade / CatalogQueryService Java 视图层一致性校验
            var serviceAscPage = f.query.catalog(null, null, null, null, null, null, null, "PRICE_ASC", true);
            assertEquals(100, serviceAscPage.items().size());
            var firstView = assertInstanceOf(CatalogItemView.class, serviceAscPage.items().get(0));
            assertEquals(twoYuanOffer.id(), firstView.id());
            assertEquals(200L, firstView.priceCents());
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> getData(
            MarketTestWorld f, MockMvcApiDriver api, String path, Map<String, String> query) {
        var response = api.get(path, query);
        assertEquals(200, response.status(), () -> path + " -> " + response.bodyText());
        var envelope = (Map<String, Object>) f.json.parse(response.bodyText());
        return (Map<String, Object>) assertInstanceOf(Map.class, envelope.get("data"));
    }

    private static Map<String, Object> findById(List<Map<String, Object>> rows, String id) {
        return rows.stream().filter(row -> id.equals(row.get("id"))).findFirst().orElseThrow();
    }
}
