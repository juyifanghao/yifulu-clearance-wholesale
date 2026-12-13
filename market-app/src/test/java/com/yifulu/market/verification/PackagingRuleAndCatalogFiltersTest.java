package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.PackagingRule;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.SamplePolicy;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.types.BusinessException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * Slice-2D 回归验证：双层包装计量换算（{@link PackagingRule}）、拿样策略（{@link SamplePolicy}）与
 * {@code GET /api/catalog} 的 {@code singleUnitOnly / sampleOnly / mixedBatchOnly / inspectionOnly} 服务端筛选及游标翻页。
 */
class PackagingRuleAndCatalogFiltersTest {

    @Test
    void packagingRuleFormatsExactAndRoundedReferenceUnitPriceAndValidatesBounds() {
        var box24 = new PackagingRule("瓶", "箱", 24);
        assertTrue(box24.hasMultiUnitConversion());
        assertEquals("1箱 = 24瓶", box24.packagingSpecText());
        assertEquals(500L, box24.referenceBaseUnitPriceCents(12_000L));
        assertEquals("折合 ¥5.00/瓶", box24.referenceBaseUnitPriceText(12_000L));

        // 10000 分 / 24 瓶 = 4.1666... 元 -> 四舍五入两位小数 ¥4.17/瓶
        assertEquals(416L, box24.referenceBaseUnitPriceCents(10_000L));
        assertEquals("折合 ¥4.17/瓶", box24.referenceBaseUnitPriceText(10_000L));

        var single = PackagingRule.single("件");
        assertFalse(single.hasMultiUnitConversion());
        assertNull(single.packagingSpecText());
        assertNull(single.referenceBaseUnitPriceText(8_000L));

        var zeroErr = assertThrows(BusinessException.class, () -> new PackagingRule("瓶", "箱", 0));
        assertEquals(CatalogErrorCode.INVALID_PACKAGING_RULE.code(), zeroErr.code());

        var overflowErr = assertThrows(BusinessException.class, () -> new PackagingRule("瓶", "箱", 100_001));
        assertEquals(CatalogErrorCode.INVALID_PACKAGING_RULE.code(), overflowErr.code());

        var missingBaseErr = assertThrows(BusinessException.class, () -> PackagingRule.resolve("箱", "", 24));
        assertEquals(CatalogErrorCode.INVALID_PACKAGING_RULE.code(), missingBaseErr.code());
    }

    @Test
    void samplePolicyValidatesPriceAndMaxQtyAndSupportsReviseDisable() {
        var valid = new SamplePolicy(1_800L, 3);
        assertEquals(1_800L, valid.sampleUnitPriceCents());
        assertEquals(3, valid.maxSampleQty());

        var zeroPriceErr = assertThrows(BusinessException.class, () -> new SamplePolicy(0L, 2));
        assertEquals(SharedDomainErrorCode.PRICE_MUST_BE_POSITIVE.code(), zeroPriceErr.code());

        var zeroQtyErr = assertThrows(BusinessException.class, () -> new SamplePolicy(1_000L, 0));
        assertEquals(WholesaleErrorCode.INVALID_SAMPLE_POLICY.code(), zeroQtyErr.code());

        var exceedQtyErr = assertThrows(BusinessException.class, () -> new SamplePolicy(1_000L, 21));
        assertEquals(WholesaleErrorCode.INVALID_SAMPLE_POLICY.code(), exceedQtyErr.code());

        var partialErr = assertThrows(BusinessException.class, () -> SamplePolicy.resolveCreate(1_200L, null));
        assertEquals(WholesaleErrorCode.INVALID_SAMPLE_POLICY.code(), partialErr.code());

        assertNull(SamplePolicy.resolveCreate(null, null));
        assertNull(SamplePolicy.resolveRevise(valid, null, 0));
        assertEquals(new SamplePolicy(1_500L, 3), SamplePolicy.resolveRevise(valid, 1_500L, null));
    }

    @Test
    @SuppressWarnings("unchecked")
    void packagingAndSampleReviseBumpDisclosureVersionAndReflectInCatalogListAndDetail() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure(
                    "NEW_OVERSTOCK",
                    "原厂封箱",
                    2025,
                    "杭州萧山仓",
                    List.of(img.id()),
                    "物流或自提",
                    "清仓质保说明",
                    "policy-v1");

            // 1) 批发商品：1 箱 = 24 瓶，¥120/箱，支持拿样 ¥15/箱 限购 2 箱
            var offer = f.listings.wholesale(
                    SELLER,
                    f.key(),
                    new Commands.WholesaleCreate(
                            f.merchant.id(),
                            "spu-drink-box",
                            "SKU-DRINK-24",
                            "苏打气泡水整箱批",
                            "GENERAL",
                            "箱",
                            5,
                            1,
                            List.of(
                                    new WholesaleOffer.Tier(1, 13_000L),
                                    new WholesaleOffer.Tier(5, 12_000L)),
                            "",
                            Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP),
                            500L,
                            "商超专供整箱饮料",
                            List.of(img.id()),
                            100,
                            Map.of("口味", "原味"),
                            null,
                            null,
                            null,
                            null,
                            "瓶",
                            24,
                            1_500L,
                            2));
            f.listings.reviewListing(
                    REVIEWER, f.key(), new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));

            // 2) 清仓按件商品：1 箱 = 12 盒，¥100/箱（不整除折合 ¥8.33/盒）
            var pieceLot = f.listings.clearance(
                    SELLER,
                    f.key(),
                    new Commands.ClearanceCreate(
                            f.merchant.id(),
                            "烘焙礼盒尾货按箱清仓",
                            "EQUIPMENT",
                            "PIECE",
                            List.of(new ClearanceLot.AssetLine(f.key(), "礼盒整箱", 20, "箱")),
                            10_000L,
                            false,
                            disclosure,
                            Set.of(DeliveryMethod.SHIP),
                            0L,
                            f.time.instant().plusSeconds(86_400),
                            null,
                            null,
                            null,
                            null,
                            "盒",
                            12));
            f.listings.reviewListing(
                    REVIEWER, f.key(), new ListingReviewRequestDTO(pieceLot.id(), pieceLot.version(), true, "通过"));

            // 3) 整批清仓不可配置多单位换算
            var takeAllPackErr = assertThrows(
                    BusinessException.class,
                    () -> f.listings.clearance(
                            SELLER,
                            f.key(),
                            new Commands.ClearanceCreate(
                                    f.merchant.id(),
                                    "非法多单位整批",
                                    "EQUIPMENT",
                                    "TAKE_ALL",
                                    List.of(new ClearanceLot.AssetLine(f.key(), "杂项物资", 5, "箱")),
                                    50_000L,
                                    false,
                                    disclosure,
                                    Set.of(DeliveryMethod.PICKUP),
                                    0L,
                                    f.time.instant().plusSeconds(86_400),
                                    null,
                                    null,
                                    null,
                                    null,
                                    "瓶",
                                    24)));
            assertEquals(CatalogErrorCode.INVALID_PACKAGING_RULE.code(), takeAllPackErr.code());

            // 验证目录列表与详情输出
            var catalogHttp = getData(f, router, "/api/catalog", Map.of("merchantId", f.merchant.id()));
            var items = (List<Map<String, Object>>) catalogHttp.get("items");

            var offerRow = findById(items, offer.id());
            assertEquals("箱", offerRow.get("unit"));
            assertEquals("瓶", offerRow.get("baseUnit"));
            assertEquals(24, ((Number) offerRow.get("unitsPerPackage")).intValue());
            assertEquals("1箱 = 24瓶", offerRow.get("packagingSpecText"));
            assertEquals("折合 ¥5.00/瓶", offerRow.get("referenceBaseUnitPriceText"));
            assertEquals(Boolean.FALSE, offerRow.get("supportsSingleUnit"));
            assertEquals(Boolean.TRUE, offerRow.get("supportsSampleBuy"));
            assertEquals(1_500L, ((Number) offerRow.get("sampleUnitPriceCents")).longValue());
            assertEquals(2, ((Number) offerRow.get("maxSampleQty")).intValue());
            assertEquals(Boolean.FALSE, offerRow.get("supportsMixedBatch"));
            assertEquals(Boolean.FALSE, offerRow.get("supportsInspection"));

            var lotRow = findById(items, pieceLot.id());
            assertEquals("箱", lotRow.get("unit"));
            assertEquals("盒", lotRow.get("baseUnit"));
            assertEquals(12, ((Number) lotRow.get("unitsPerPackage")).intValue());
            assertEquals("1箱 = 12盒", lotRow.get("packagingSpecText"));
            assertEquals("折合 ¥8.33/盒", lotRow.get("referenceBaseUnitPriceText"));
            assertEquals(Boolean.TRUE, lotRow.get("supportsSingleUnit"));
            assertEquals(Boolean.FALSE, lotRow.get("supportsSampleBuy"));
            assertFalse(lotRow.containsKey("sampleUnitPriceCents"));
            assertFalse(lotRow.containsKey("maxSampleQty"));
            assertEquals(Boolean.FALSE, lotRow.get("supportsMixedBatch"));
            assertEquals(Boolean.TRUE, lotRow.get("supportsInspection"));

            // 修订包装换算比（24 -> 12 瓶）并关闭拿样：披露快照与版本号必须更新
            var publishedOffer = f.get(WholesaleOffer.class, offer.id());
            var beforeDisclosure = publishedOffer.publicDisclosureMap();
            var revisedOffer = f.listings.reviseWholesale(
                    SELLER,
                    f.key(),
                    new Commands.WholesaleRevise(
                            publishedOffer.id(),
                            publishedOffer.version(),
                            publishedOffer.title(),
                            publishedOffer.description(),
                            publishedOffer.images(),
                            publishedOffer.deliveryMethods(),
                            publishedOffer.deliveryFeeCents(),
                            publishedOffer.specs(),
                            publishedOffer.fulfillmentMode(),
                            publishedOffer.supplierId(),
                            publishedOffer.supplierSkuCode(),
                            publishedOffer.supplierCostCents(),
                            "瓶",
                            12,
                            null,
                            0));
            assertTrue(revisedOffer.version() > publishedOffer.version());
            assertNotEquals(beforeDisclosure, revisedOffer.publicDisclosureMap());
            assertEquals(new PackagingRule("瓶", "箱", 12), revisedOffer.publicDisclosureMap().packagingRule());
            assertNull(revisedOffer.publicDisclosureMap().samplePolicy());

            f.listings.reviewListing(
                    REVIEWER,
                    f.key(),
                    new ListingReviewRequestDTO(revisedOffer.id(), revisedOffer.version(), true, "修订复审通过"));

            var detailHttp = getData(f, router, "/api/catalog/" + offer.id(), Map.of());
            assertEquals("1箱 = 12瓶", detailHttp.get("packagingSpecText"));
            assertEquals("折合 ¥10.00/瓶", detailHttp.get("referenceBaseUnitPriceText"));
            assertEquals(Boolean.FALSE, detailHttp.get("supportsSampleBuy"));
            assertFalse(detailHttp.containsKey("sampleUnitPriceCents"));
            var siblings = (List<Map<String, Object>>) detailHttp.get("siblingSkus");
            assertEquals(1, siblings.size());
            assertEquals("1箱 = 12瓶", siblings.get(0).get("packagingSpecText"));
            assertEquals("折合 ¥10.00/瓶", siblings.get(0).get("referenceBaseUnitPriceText"));

            // 修订清仓包装（12 -> 6 盒）：披露快照与版本号同步更新
            var publishedLot = f.get(ClearanceLot.class, pieceLot.id());
            var beforeLotDisclosure = publishedLot.publicDisclosureMap();
            var revisedLot = f.listings.reviseClearance(
                    SELLER,
                    f.key(),
                    new Commands.ClearanceRevise(
                            publishedLot.id(),
                            publishedLot.version(),
                            publishedLot.title(),
                            publishedLot.unitOrLotPriceCents(),
                            publishedLot.negotiable(),
                            publishedLot.disclosure(),
                            publishedLot.deliveryMethods(),
                            publishedLot.deliveryFeeCents(),
                            publishedLot.expiresAt(),
                            publishedLot.fulfillmentMode(),
                            publishedLot.supplierId(),
                            publishedLot.supplierSkuCode(),
                            publishedLot.supplierCostCents(),
                            "盒",
                            6));
            assertTrue(revisedLot.version() > publishedLot.version());
            assertNotEquals(beforeLotDisclosure, revisedLot.publicDisclosureMap());
            assertEquals(new PackagingRule("盒", "箱", 6), revisedLot.publicDisclosureMap().packagingRule());
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void catalogCapabilityFiltersAndCombinedPriceAscInStockPaginationHaveZeroDuplicatesOrOmissions() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure(
                    "NEW_OVERSTOCK",
                    "门店清仓现货",
                    2025,
                    "宁波仓",
                    List.of(img.id()),
                    "自提或快递",
                    "标准清仓质保",
                    "policy-v1");

            var enabledMix = f.listings.mixed(
                    SELLER, f.key(), new MixedCreateRequestDTO(f.merchant.id(), "QUANTITY", 10, true, "箱"));

            // 1) 一件起购 + 支持拿样 + 可混批（批发）
            var allCapWholesale = f.listings.wholesale(
                    SELLER,
                    f.key(),
                    new Commands.WholesaleCreate(
                            f.merchant.id(),
                            "spu-cap-all",
                            "SKU-CAP-ALL",
                            "全能批发样本",
                            "GENERAL",
                            "箱",
                            1,
                            1,
                            List.of(new WholesaleOffer.Tier(1, 2_000L)),
                            enabledMix.id(),
                            Set.of(DeliveryMethod.SHIP),
                            0L,
                            "一件起购+拿样+混批",
                            List.of(img.id()),
                            50,
                            Map.of("规格", "标箱"),
                            null,
                            null,
                            null,
                            null,
                            "瓶",
                            10,
                            250L,
                            3));
            f.listings.reviewListing(
                    REVIEWER,
                    f.key(),
                    new ListingReviewRequestDTO(allCapWholesale.id(), allCapWholesale.version(), true, "通过"));

            // 2) 高起批 + 仅拿样（批发，非一件起购，非混批）
            var sampleOnlyWholesale = f.listings.wholesale(
                    SELLER,
                    f.key(),
                    new Commands.WholesaleCreate(
                            f.merchant.id(),
                            "spu-cap-sample",
                            "SKU-CAP-SAMPLE",
                            "高起批拿样样本",
                            "GENERAL",
                            "箱",
                            10,
                            5,
                            List.of(
                                    new WholesaleOffer.Tier(1, 5_000L),
                                    new WholesaleOffer.Tier(10, 4_000L)),
                            "",
                            Set.of(DeliveryMethod.SHIP),
                            0L,
                            "10箱起批但支持拿样",
                            List.of(img.id()),
                            50,
                            Map.of("规格", "大箱"),
                            null,
                            null,
                            null,
                            null,
                            "袋",
                            20,
                            600L,
                            2));
            f.listings.reviewListing(
                    REVIEWER,
                    f.key(),
                    new ListingReviewRequestDTO(
                            sampleOnlyWholesale.id(), sampleOnlyWholesale.version(), true, "通过"));

            // 3) 按件清仓（支持一件起购 + 可看货）
            var pieceClearance = f.listings.clearance(
                    SELLER,
                    f.key(),
                    new Commands.ClearanceCreate(
                            f.merchant.id(),
                            "按件可看货清仓",
                            "EQUIPMENT",
                            "PIECE",
                            List.of(new ClearanceLot.AssetLine(f.key(), "展示架", 10, "套")),
                            3_000L,
                            true,
                            disclosure,
                            Set.of(DeliveryMethod.PICKUP),
                            0L,
                            f.time.instant().plusSeconds(86_400)));
            f.listings.reviewListing(
                    REVIEWER,
                    f.key(),
                    new ListingReviewRequestDTO(pieceClearance.id(), pieceClearance.version(), true, "通过"));

            // 4) 整批清仓（不支持一件起购，仅支持可看货）
            var takeAllClearance = f.listings.clearance(
                    SELLER,
                    f.key(),
                    new Commands.ClearanceCreate(
                            f.merchant.id(),
                            "整批可看货清仓",
                            "EQUIPMENT",
                            "TAKE_ALL",
                            List.of(new ClearanceLot.AssetLine(f.key(), "整店货架", 5, "套")),
                            9_000L,
                            true,
                            disclosure,
                            Set.of(DeliveryMethod.PICKUP),
                            0L,
                            f.time.instant().plusSeconds(86_400)));
            f.listings.reviewListing(
                    REVIEWER,
                    f.key(),
                    new ListingReviewRequestDTO(takeAllClearance.id(), takeAllClearance.version(), true, "通过"));

            // 验证四个单项服务端筛选语义
            assertEquals(
                    Set.of(allCapWholesale.id(), pieceClearance.id()),
                    idsOf(getData(
                            f, router, "/api/catalog",
                            Map.of("merchantId", f.merchant.id(), "singleUnitOnly", "true"))));
            assertEquals(
                    Set.of(allCapWholesale.id(), sampleOnlyWholesale.id()),
                    idsOf(getData(
                            f, router, "/api/catalog", Map.of("merchantId", f.merchant.id(), "sampleOnly", "true"))));
            assertEquals(
                    Set.of(allCapWholesale.id()),
                    idsOf(getData(
                            f, router, "/api/catalog",
                            Map.of("merchantId", f.merchant.id(), "mixedBatchOnly", "true"))));
            assertEquals(
                    Set.of(pieceClearance.id(), takeAllClearance.id()),
                    idsOf(getData(
                            f, router, "/api/catalog",
                            Map.of("merchantId", f.merchant.id(), "inspectionOnly", "true"))));

            // 5) 批量灌入 115 条支持一件起购且有货的批发品 + 10 条售罄一件起购品，校验 singleUnitOnly + inStockOnly + PRICE_ASC 跨页游标无重无漏
            var expectedSingleInStockIds = new HashSet<String>();
            expectedSingleInStockIds.add(allCapWholesale.id());
            expectedSingleInStockIds.add(pieceClearance.id());

            for (int i = 0; i < 125; i++) {
                boolean soldOut = i < 10;
                long price = soldOut ? 500L + i : 1_000L + (i % 15) * 100L; // 故意制造大量同价并列，测复合游标稳定性
                var off = f.listings.wholesale(
                        SELLER,
                        f.key(),
                        new Commands.WholesaleCreate(
                                f.merchant.id(),
                                "spu-page-" + i,
                                String.format("SKU-PG-%03d", i),
                                "分页校验单件起批-" + i,
                                "GENERAL",
                                "件",
                                1,
                                1,
                                List.of(new WholesaleOffer.Tier(1, price)),
                                "",
                                Set.of(DeliveryMethod.SHIP),
                                0L,
                                "翻页校验样本",
                                List.of(img.id()),
                                5));
                f.listings.reviewListing(
                        REVIEWER, f.key(), new ListingReviewRequestDTO(off.id(), off.version(), true, "通过"));
                if (soldOut) {
                    var stk = f.get(InventoryItem.class, off.id());
                    f.inventory.stock(
                            SELLER, f.key(), new StockAdjustRequestDTO(off.id(), stk.version(), -5, "售罄"));
                } else {
                    expectedSingleInStockIds.add(off.id());
                }
            }

            var collected = new ArrayList<Map<String, Object>>();
            var seenIds = new HashSet<String>();
            String cursor = null;
            int pages = 0;
            do {
                var query = new LinkedHashMap<String, String>();
                query.put("merchantId", f.merchant.id());
                query.put("singleUnitOnly", "true");
                query.put("inStockOnly", "true");
                query.put("sortBy", "PRICE_ASC");
                if (cursor != null) {
                    query.put("cursor", cursor);
                }
                var page = getData(f, router, "/api/catalog", query);
                var pageItems = (List<Map<String, Object>>) page.get("items");
                for (var row : pageItems) {
                    String id = String.valueOf(row.get("id"));
                    assertTrue(seenIds.add(id), "cursor pagination duplicated id: " + id);
                    assertEquals(Boolean.TRUE, row.get("supportsSingleUnit"));
                    assertEquals("AVAILABLE", row.get("availability"));
                    assertTrue(((Number) row.get("available")).intValue() > 0);
                    collected.add(row);
                }
                cursor = page.get("nextCursor") == null ? null : String.valueOf(page.get("nextCursor"));
                pages++;
                assertTrue(pages <= 5, "cursor pagination did not terminate");
            } while (cursor != null);

            assertEquals(2, pages);
            assertEquals(expectedSingleInStockIds.size(), collected.size());
            assertEquals(expectedSingleInStockIds, seenIds);

            long prevPrice = Long.MIN_VALUE;
            String prevId = "";
            for (var row : collected) {
                long price = ((Number) row.get("priceCents")).longValue();
                String id = String.valueOf(row.get("id"));
                assertTrue(
                        price > prevPrice || (price == prevPrice && id.compareTo(prevId) > 0),
                        "PRICE_ASC order broken at " + id);
                prevPrice = price;
                prevId = id;
            }
        }
    }

    @SuppressWarnings("unchecked")
    private static Set<String> idsOf(Map<String, Object> catalogData) {
        var items = (List<Map<String, Object>>) catalogData.get("items");
        var out = new HashSet<String>();
        for (var item : items) {
            out.add(String.valueOf(item.get("id")));
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> getData(
            MarketTestWorld f, MockMvcApiDriver router, String path, Map<String, String> query) {
        var response = router.get(path, query, Map.of());
        assertEquals(200, response.status(), () -> "GET " + path + " failed: " + response.bodyText());
        var body = (Map<String, Object>) f.json.parse(response.bodyText());
        var data = (Map<String, Object>) body.get("data");
        assertNotNull(data);
        return data;
    }

    private static Map<String, Object> findById(List<Map<String, Object>> items, String id) {
        return items.stream()
                .filter(row -> id.equals(row.get("id")))
                .findFirst()
                .orElseThrow(() -> new AssertionError("missing catalog item: " + id));
    }
}
