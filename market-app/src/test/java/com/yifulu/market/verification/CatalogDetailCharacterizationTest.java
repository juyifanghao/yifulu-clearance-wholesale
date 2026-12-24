package com.yifulu.market.verification;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.PickupPointUpdateRequestDTO;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * 目录列表与详情双场景（清仓/批发 × 列表/详情 × 有无混批策略）黄金 JSON 特征测试：
 * 严格锁定条件缺省键物理缺席（pickupPoints / siblingSkus / mixedPolicy / 跨场景专属键 / AssetLine.id）
 * 与 HTTP JSON 线缆逐字等价性。
 */
class CatalogDetailCharacterizationTest {
    private static final Set<String> CAPABILITY_COMMON_KEYS = Set.of(
            "baseUnit", "unitsPerPackage", "supportsSingleUnit", "supportsSampleBuy",
            "supportsMixedBatch", "supportsInspection");

    private static final Set<String> CLEARANCE_LIST_KEYS = union(Set.of(
            "id", "scene", "merchantId", "merchantName", "sellerType", "listingVersion", "available", "availability",
            "title", "category", "saleMode", "unit", "priceCents", "minPurchaseTotalCents", "negotiable", "disclosure",
            "assets", "deliveryMethods", "deliveryFeeCents", "fulfillmentMode", "contentVersion", "expiresAt"),
            CAPABILITY_COMMON_KEYS);

    private static final Set<String> CLEARANCE_DETAIL_KEYS = union(CLEARANCE_LIST_KEYS, Set.of("pickupPoints"));

    private static final Set<String> WHOLESALE_LIST_PLAIN_KEYS = union(Set.of(
            "id", "scene", "merchantId", "merchantName", "sellerType", "listingVersion", "available", "availability",
            "title", "category", "spuId", "skuCode", "specs", "unit", "minOrderQty", "purchaseStep", "tiers",
            "priceCents", "moqUnitPriceCents", "minPurchaseTotalCents", "lowestUnitPriceCents", "mixedMoqWaivable",
            "mixedGroupId", "description", "images",
            "deliveryMethods", "deliveryFeeCents", "fulfillmentMode", "contentVersion"),
            CAPABILITY_COMMON_KEYS);

    private static final Set<String> WHOLESALE_LIST_MIXED_KEYS = union(
            WHOLESALE_LIST_PLAIN_KEYS, Set.of("mixedPolicy"));

    private static final Set<String> WHOLESALE_DETAIL_PLAIN_KEYS = union(
            WHOLESALE_LIST_PLAIN_KEYS, Set.of("pickupPoints", "siblingSkus"));

    private static final Set<String> WHOLESALE_DETAIL_MIXED_KEYS = union(
            WHOLESALE_LIST_MIXED_KEYS, Set.of("pickupPoints", "siblingSkus"));

    private static final Set<String> PUBLIC_ASSET_KEYS = Set.of(
            "name", "quantity", "unit", "assetRef", "allocatedPriceCents");

    private static final Set<String> PICKUP_POINT_KEYS = Set.of(
            "id", "merchantId", "name", "address", "contactPhone", "businessHours", "supportsHeavyClearance");

    private static final Set<String> SIBLING_SKU_KEYS = union(Set.of(
            "listingId", "offerId", "skuCode", "title", "specs", "unit", "minOrderQty", "purchaseStep",
            "tiers", "priceCents", "moqUnitPriceCents", "minPurchaseTotalCents", "lowestUnitPriceCents",
            "mixedMoqWaivable", "mixedGroupId", "fulfillmentMode", "deliveryFeeCents", "available", "availability"),
            CAPABILITY_COMMON_KEYS);

    private static final Set<String> WHOLESALE_ONLY_KEYS = Set.of(
            "spuId", "skuCode", "specs", "minOrderQty", "purchaseStep", "tiers",
            "moqUnitPriceCents", "lowestUnitPriceCents", "mixedMoqWaivable",
            "mixedGroupId", "mixedPolicy", "description", "images", "siblingSkus");

    private static final Set<String> CLEARANCE_ONLY_KEYS = Set.of(
            "saleMode", "negotiable", "disclosure", "assets", "expiresAt");

    @Test
    @SuppressWarnings("unchecked")
    void clearanceAndWholesaleListAndDetailLockPhysicalAbsenceOfConditionalKeysAndHttpParity() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            var enabledPoint = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new PickupPointCreateRequestDTO(
                            f.merchant.id(), "主自提仓", "杭州萧山1号", "13800001111", "09:00-18:00"));
            var disabledPoint = f.merchantCases.createPickupPoint(SELLER, f.key(),
                    new PickupPointCreateRequestDTO(
                            f.merchant.id(), "停用自提仓", "杭州萧山2号", "13800002222", "09:00-18:00"));
            f.merchantCases.updatePickupPoint(SELLER, f.key(), new PickupPointUpdateRequestDTO(
                    disabledPoint.id(), disabledPoint.name(), disabledPoint.address(),
                    disabledPoint.contactPhone(), disabledPoint.businessHours(), false));

            var lot = f.lot("PIECE", 5);
            var plainOffer = f.offer(2, 1, 20);
            var mixPolicy = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(f.merchant.id(), "QUANTITY", 10, true, "件"));
            var imgId = f.proof(SELLER, "PRODUCT").id();
            var mixedOffer1 = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-golden-mix", "SKU-MIX-A", "混批黄金款A", "GENERAL", "件",
                    2, 1, List.of(new WholesaleOffer.Tier(1, 1500)), mixPolicy.id(),
                    Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 300, "说明A", List.of(imgId),
                    30, Map.of("color", "黑")));
            var mixedOffer2 = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-golden-mix", "SKU-MIX-B", "混批黄金款B", "GENERAL", "件",
                    2, 1, List.of(new WholesaleOffer.Tier(1, 1600)), mixPolicy.id(),
                    Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 300, "说明B", List.of(imgId),
                    15, Map.of("color", "白")));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(mixedOffer1.id(), mixedOffer1.version(), true, "通过"));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(mixedOffer2.id(), mixedOffer2.version(), true, "通过"));

            // 1) Clearance list item: exact 20 keys; pickupPoints and all wholesale-only keys physically absent
            var clearanceListPage = f.query.catalog("CLEARANCE", null, f.merchant.id(), null);
            var clearanceListHttp = getData(f, router, "/api/catalog",
                    Map.of("scene", "CLEARANCE", "merchantId", f.merchant.id()));
            assertEquals(f.json.parse(f.json.encode(clearanceListPage)), clearanceListHttp);
            var clearanceListRows = (List<Map<String, Object>>) clearanceListHttp.get("items");
            assertEquals(1, clearanceListRows.size());
            var clearanceListItem = clearanceListRows.get(0);
            assertEquals(CLEARANCE_LIST_KEYS, clearanceListItem.keySet());
            assertFalse(clearanceListItem.containsKey("pickupPoints"));
            assertNonePresent(clearanceListItem, WHOLESALE_ONLY_KEYS, "clearance list");
            var assets = (List<Map<String, Object>>) clearanceListItem.get("assets");
            assertFalse(assets.isEmpty());
            assertEquals(PUBLIC_ASSET_KEYS, assets.get(0).keySet());
            assertFalse(assets.get(0).containsKey("id"), "Public asset must not expose internal id");

            // 2) Clearance detail: exact 21 keys (adds pickupPoints, enabled only)
            var clearanceDetail = f.query.detail(lot.id());
            var clearanceDetailHttp = getData(f, router, "/api/catalog/" + lot.id(), Map.of());
            assertEquals(f.json.parse(f.json.encode(clearanceDetail)), clearanceDetailHttp);
            assertEquals(CLEARANCE_DETAIL_KEYS, clearanceDetailHttp.keySet());
            assertNonePresent(clearanceDetailHttp, WHOLESALE_ONLY_KEYS, "clearance detail");
            var lotPoints = (List<Map<String, Object>>) clearanceDetailHttp.get("pickupPoints");
            assertEquals(1, lotPoints.size());
            assertEquals(PICKUP_POINT_KEYS, lotPoints.get(0).keySet());
            assertEquals(enabledPoint.id(), lotPoints.get(0).get("id"));

            // 3) Wholesale list items: plain (25 keys, mixedPolicy absent) vs mixed (26 keys, mixedPolicy present)
            var wholesaleListPage = f.query.catalog("WHOLESALE", null, f.merchant.id(), null);
            var wholesaleListHttp = getData(f, router, "/api/catalog",
                    Map.of("scene", "WHOLESALE", "merchantId", f.merchant.id()));
            assertEquals(f.json.parse(f.json.encode(wholesaleListPage)), wholesaleListHttp);
            var wholesaleRows = (List<Map<String, Object>>) wholesaleListHttp.get("items");
            var plainListRow = findById(wholesaleRows, plainOffer.id());
            var mixedListRow = findById(wholesaleRows, mixedOffer1.id());
            assertEquals(WHOLESALE_LIST_PLAIN_KEYS, plainListRow.keySet());
            assertFalse(plainListRow.containsKey("mixedPolicy"), "plain wholesale list must omit mixedPolicy");
            assertFalse(plainListRow.containsKey("pickupPoints"));
            assertFalse(plainListRow.containsKey("siblingSkus"));
            assertNonePresent(plainListRow, CLEARANCE_ONLY_KEYS, "plain wholesale list");

            assertEquals(WHOLESALE_LIST_MIXED_KEYS, mixedListRow.keySet());
            assertNotNull(mixedListRow.get("mixedPolicy"));
            assertFalse(mixedListRow.containsKey("pickupPoints"));
            assertFalse(mixedListRow.containsKey("siblingSkus"));
            assertNonePresent(mixedListRow, CLEARANCE_ONLY_KEYS, "mixed wholesale list");

            // 4) Wholesale detail WITHOUT mixedPolicy: exact 27 keys (mixedPolicy physically absent)
            var plainDetail = f.query.detail(plainOffer.id());
            var plainDetailHttp = getData(f, router, "/api/catalog/" + plainOffer.id(), Map.of());
            assertEquals(f.json.parse(f.json.encode(plainDetail)), plainDetailHttp);
            assertEquals(WHOLESALE_DETAIL_PLAIN_KEYS, plainDetailHttp.keySet());
            assertFalse(plainDetailHttp.containsKey("mixedPolicy"), "plain wholesale detail must omit mixedPolicy");
            assertNonePresent(plainDetailHttp, CLEARANCE_ONLY_KEYS, "plain wholesale detail");

            // 5) Wholesale detail WITH mixedPolicy: exact 28 keys + siblingSkus 15-key exact shape
            var mixedDetail = f.query.detail(mixedOffer1.id());
            var mixedDetailHttp = getData(f, router, "/api/catalog/" + mixedOffer1.id(), Map.of());
            assertEquals(f.json.parse(f.json.encode(mixedDetail)), mixedDetailHttp);
            assertEquals(WHOLESALE_DETAIL_MIXED_KEYS, mixedDetailHttp.keySet());
            assertNotNull(mixedDetailHttp.get("mixedPolicy"));
            assertNonePresent(mixedDetailHttp, CLEARANCE_ONLY_KEYS, "mixed wholesale detail");
            var siblings = (List<Map<String, Object>>) mixedDetailHttp.get("siblingSkus");
            assertEquals(2, siblings.size());
            assertEquals(SIBLING_SKU_KEYS, siblings.get(0).keySet());
            assertEquals("SKU-MIX-A", siblings.get(0).get("skuCode"));
            assertEquals("SKU-MIX-B", siblings.get(1).get("skuCode"));
            assertTrue(((List<?>) mixedDetailHttp.get("pickupPoints")).size() == 1);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> getData(
            MarketTestWorld f, MockMvcApiDriver api, String path, Map<String, String> query) {
        var response = api.get(path, query);
        assertEquals(200, response.status(), path);
        var envelope = (Map<String, Object>) f.json.parse(response.bodyText());
        return (Map<String, Object>) assertInstanceOf(Map.class, envelope.get("data"));
    }

    private static Map<String, Object> findById(List<Map<String, Object>> rows, String id) {
        return rows.stream().filter(row -> id.equals(row.get("id"))).findFirst().orElseThrow();
    }

    private static void assertNonePresent(Map<String, Object> map, Set<String> forbiddenKeys, String label) {
        for (String forbidden : forbiddenKeys) {
            assertFalse(map.containsKey(forbidden), label + " must physically omit " + forbidden);
        }
    }

    private static Set<String> union(Set<String> left, Set<String> right) {
        var out = new HashSet<>(left);
        out.addAll(right);
        return Set.copyOf(out);
    }
}
