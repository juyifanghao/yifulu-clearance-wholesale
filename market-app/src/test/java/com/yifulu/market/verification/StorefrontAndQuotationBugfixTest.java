package com.yifulu.market.verification;

import com.yifulu.market.api.dto.cart.CartBatchChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.cart.CartItemMutationRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.merchant.StorefrontSaveRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.PNG;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.catalog.CatalogItemView;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.ErrorCode;
import java.time.Duration;
import java.util.Base64;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * 回归测试：锁定 #372（清仓议价库存校验）、#355（批发低于有效起批量可售态与进货车超库存拦截）、
 * #360（商家公开店铺 Logo 路由与权限边界）。
 */
class StorefrontAndQuotationBugfixTest {
    private static final String PNG_ALT = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    @Test
    void clearanceRequestQuoteRejectsOverStockReservedSoldOutAndTakeAllSold() {
        try (var f = new MarketTestWorld()) {
            var pieceLot = f.lot("PIECE", 3);
            assertErrorCode(InventoryErrorCode.OUT_OF_STOCK,
                    () -> f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(pieceLot.id(), 4, "超库存")));

            // 预占全部库存 -> available == 0, reserved == 3 -> OUT_OF_STOCK
            var unpaid = f.order(pieceLot.id(), 3);
            assertErrorCode(InventoryErrorCode.OUT_OF_STOCK,
                    () -> f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(pieceLot.id(), 1, "预占后询价")));

            // 支付确认售罄 -> available == 0, sold == 3 (PIECE) -> OUT_OF_STOCK
            f.paid(unpaid);
            assertErrorCode(InventoryErrorCode.OUT_OF_STOCK,
                    () -> f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(pieceLot.id(), 1, "售罄后询价")));

            // TAKE_ALL 整批售罄 -> available == 0, sold > 0 -> LOT_ALREADY_SOLD
            var takeAllLot = f.lot("TAKE_ALL", 5);
            var takeAllOrder = f.order(takeAllLot.id(), 1);
            f.paid(takeAllOrder);
            assertErrorCode(CatalogErrorCode.LOT_ALREADY_SOLD,
                    () -> f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(takeAllLot.id(), 1, "整批已售")));
        }
    }

    @Test
    void clearanceIssueAndAcceptQuoteRejectWhenStockDropsBelowQuoteQuantity() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 5);
            var qForIssue = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 4, "议价4件"));
            var qForAccept = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 3, "议价3件"));
            var qHappy = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 2, "议价2件"));

            // 正常报价与接受（库存充足）
            var deadline = f.time.instant().plusSeconds(3600);
            var issuedHappy = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(qHappy.id(), 18000, deadline));
            var acceptedHappy = f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(issuedHappy.id()));
            assertEquals("ACCEPTED", acceptedHappy.state());

            // 先给 qForAccept 报价（此时库存仍为 5 >= 3）
            var issuedForAccept = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(qForAccept.id(), 27000, deadline));

            // 另一笔订单占用 3 件，剩余 available = 2
            f.order(lot.id(), 3);
            assertErrorCode(InventoryErrorCode.OUT_OF_STOCK,
                    () -> f.quotations.issueQuote(SELLER, f.key(),
                            new QuoteIssueRequestDTO(qForIssue.id(), 36000, deadline)));
            assertErrorCode(InventoryErrorCode.OUT_OF_STOCK,
                    () -> f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(issuedForAccept.id())));
        }
    }

    @Test
    void wholesaleAvailabilityReflectsEffectiveMinimumInCatalogDetailAndSiblingSkus() {
        try (var f = new MarketTestWorld()) {
            String shop = f.merchant.id();
            var waivePolicy = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(shop, "QUANTITY", 10, true, "件"));
            var strictPolicy = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(shop, "QUANTITY", 10, false, "件"));

            String sharedSpu = "spu-issue-355";
            var skuBelowMoq = publishSiblingOffer(f, sharedSpu, "SKU-A-BELOW-MOQ", 10, 2, 5, "");
            var skuReservedBelowMoq = publishSiblingOffer(f, sharedSpu, "SKU-B-RESERVED", 10, 2, 5, "");
            var skuWaivedOk = publishSiblingOffer(f, sharedSpu, "SKU-C-WAIVED-OK", 10, 2, 4, waivePolicy.id());
            var skuWaivedBelowStep = publishSiblingOffer(f, sharedSpu, "SKU-D-WAIVED-LOW", 10, 2, 1, waivePolicy.id());
            var skuStrictBelowMoq = publishSiblingOffer(f, sharedSpu, "SKU-E-STRICT-LOW", 10, 2, 5, strictPolicy.id());

            // 给 SKU-B 写入 reserved = 3（onHand = 5, available = 2 < minOrderQty = 10）
            f.db.transact(tx -> {
                var stock = tx.get(InventoryItem.class, skuReservedBelowMoq.id());
                tx.save(stock.reserve(3), stock.version());
                return null;
            });

            // 1. 列表页 /api/catalog 校验
            var page = f.query.catalog(MarketScene.WHOLESALE.name(), null, null, sharedSpu, null, shop, null);
            assertEquals(5, page.items().size());
            assertCatalogItem(page.items(), skuBelowMoq.id(), 5, "SOLD_OUT");
            assertCatalogItem(page.items(), skuReservedBelowMoq.id(), 2, "RESERVED");
            assertCatalogItem(page.items(), skuWaivedOk.id(), 4, "AVAILABLE");
            assertCatalogItem(page.items(), skuWaivedBelowStep.id(), 1, "SOLD_OUT");
            assertCatalogItem(page.items(), skuStrictBelowMoq.id(), 5, "SOLD_OUT");

            // 2. 详情页 /api/catalog/{id} + siblingSkus 校验
            var detail = assertInstanceOf(CatalogItemView.WholesaleView.class, f.query.detail(skuBelowMoq.id()));
            assertEquals(5, detail.available());
            assertEquals("SOLD_OUT", detail.availability());
            assertSibling(detail.siblingSkus(), skuBelowMoq.id(), 5, "SOLD_OUT");
            assertSibling(detail.siblingSkus(), skuReservedBelowMoq.id(), 2, "RESERVED");
            assertSibling(detail.siblingSkus(), skuWaivedOk.id(), 4, "AVAILABLE");
            assertSibling(detail.siblingSkus(), skuWaivedBelowStep.id(), 1, "SOLD_OUT");
            assertSibling(detail.siblingSkus(), skuStrictBelowMoq.id(), 5, "SOLD_OUT");

            var waivedDetail = assertInstanceOf(CatalogItemView.WholesaleView.class, f.query.detail(skuWaivedOk.id()));
            assertEquals(4, waivedDetail.available());
            assertEquals("AVAILABLE", waivedDetail.availability());
        }
    }

    @Test
    void cartChangeAndBatchChangeRejectOverStockWhileAllowingRemoveAndDeselect() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(2, 1, 5);

            // 单条加车超库存拦截
            assertErrorCode(InventoryErrorCode.OUT_OF_STOCK,
                    () -> f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(offer.id(), 6, -1L, true)));

            // 批量加车超库存拦截
            assertErrorCode(InventoryErrorCode.OUT_OF_STOCK,
                    () -> f.cart.batchCart(BUYER, f.key(), new CartBatchChangeRequestDTO(
                            List.of(new CartItemMutationRequestDTO(offer.id(), 6, null, true)), -1L)));

            // 合法加车至可用库存上限
            var added = f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(offer.id(), 5, -1L, true));
            assertEquals(5, added.items().get(0).quantity());

            // 批量增量超库存拦截
            assertErrorCode(InventoryErrorCode.OUT_OF_STOCK,
                    () -> f.cart.batchCart(BUYER, f.key(), new CartBatchChangeRequestDTO(
                            List.of(new CartItemMutationRequestDTO(offer.id(), null, 1, true)), added.version())));

            // 库存下调至 2（车内已有 5 件 > 可用库存 2）
            var stock0 = f.get(InventoryItem.class, offer.id());
            f.inventory.stock(SELLER, f.key(), new StockAdjustRequestDTO(offer.id(), stock0.version(), -3, "盘亏调减"));

            // 仍允许单条取消勾选与删除
            var deselected = f.cart.cart(BUYER, f.key(),
                    new CartChangeRequestDTO(offer.id(), 5, added.version(), false));
            assertFalse(deselected.items().get(0).selected());
            var removed = f.cart.cart(BUYER, f.key(),
                    new CartChangeRequestDTO(offer.id(), 0, deselected.version(), null));
            assertTrue(removed.items().isEmpty());

            // 同样验证批量取消勾选与删除（先加 2 件，再减库存到 0）
            var reAdded = f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(offer.id(), 2, removed.version(), true));
            var stock1 = f.get(InventoryItem.class, offer.id());
            f.inventory.stock(SELLER, f.key(), new StockAdjustRequestDTO(offer.id(), stock1.version(), -2, "清零"));
            var batchDeselected = f.cart.batchCart(BUYER, f.key(), new CartBatchChangeRequestDTO(
                    List.of(new CartItemMutationRequestDTO(offer.id(), 2, null, false)), reAdded.version()));
            assertFalse(batchDeselected.items().get(0).selected());
            var batchRemoved = f.cart.batchCart(BUYER, f.key(), new CartBatchChangeRequestDTO(
                    List.of(new CartItemMutationRequestDTO(offer.id(), 0, null, null)), batchDeselected.version()));
            assertTrue(batchRemoved.items().isEmpty());
        }
    }

    @Test
    void publicShopLogoRouteEnforcesActiveMerchantProductEvidenceAndPathBounds() {
        try (var f = new MarketTestWorld()) {
            var router = MockMvcApiDriver.of(f);
            String shopA = f.merchant.id();

            // 尚未保存店铺档案 / 空 logoRef -> 404
            assertNotFound(get(router, "/api/shops/" + shopA + "/logo"));
            f.merchantCases.saveStorefront(SELLER, f.key(),
                    new StorefrontSaveRequestDTO(shopA, "测试旗舰店", "", "简介", "400-100-1000", "仓库A"));
            assertNotFound(get(router, "/api/shops/" + shopA + "/logo"));

            // 保存合法 PRODUCT Logo -> 200 + nosniff + 公开短缓存 + ETag + 精确 PNG 字节
            var logoA = f.proof(SELLER, "PRODUCT");
            f.merchantCases.saveStorefront(SELLER, f.key(),
                    new StorefrontSaveRequestDTO(shopA, "测试旗舰店", logoA.id(), "简介", "400-100-1000", "仓库A"));
            var okA = get(router, "/api/shops/" + shopA + "/logo");
            assertEquals(200, okA.status());
            assertEquals("image/png", okA.contentType());
            assertEquals("public, max-age=300, must-revalidate", okA.header("Cache-Control"));
            assertNotNull(okA.header("ETag"));
            assertFalse(okA.header("ETag").isBlank());
            assertEquals("nosniff", okA.header("X-Content-Type-Options"));
            assertArrayEquals(Base64.getDecoder().decode(PNG), okA.body());

            // 多余路径段一律 404
            assertNotFound(get(router, "/api/shops//logo"));
            assertNotFound(get(router, "/api/shops/" + shopA + "/extra/logo"));
            assertNotFound(get(router, "/api/shops/" + shopA + "/logo/extra"));

            // 第二个活跃商家独立解析自己的 Logo（未设置 404，设置后返回其独立字节）
            var otherReg = f.identity.register("logo_shop_b_owner", "StrongPass#1234");
            var ownerB = new Actor(otherReg.userId());
            var merchantB = f.merchantCases.apply(ownerB, f.key(),
                    new MerchantApplyRequestDTO("第二店铺", f.proof(ownerB, "QUALIFICATION").id(), Set.of("GENERAL")));
            f.merchantCases.reviewMerchant(REVIEWER, f.key(),
                    new Commands.MerchantReview(merchantB.id(), true, "通过", "payee-b"));
            assertNotFound(get(router, "/api/shops/" + merchantB.id() + "/logo"));
            var logoB = f.evidenceCases.upload(ownerB, f.key(),
                    new EvidenceUploadRequestDTO("image/png", PNG_ALT, "PRODUCT"));
            f.merchantCases.saveStorefront(ownerB, f.key(),
                    new StorefrontSaveRequestDTO(merchantB.id(), "第二店铺", logoB.id(), "简介B", "400-200-2000", "仓库B"));
            var okB = get(router, "/api/shops/" + merchantB.id() + "/logo");
            assertEquals(200, okB.status());
            assertArrayEquals(Base64.getDecoder().decode(PNG_ALT), okB.body());

            // 卖家类型不在允许列表时 -> 404
            var restrictedSupport = new CaseSupport(f.db, f.json, f.s.security, f.time,
                    customSettings(EnumSet.allOf(MarketScene.class), EnumSet.of(SellerType.SELF_OPERATED)));
            var restrictedEvidence = new EvidenceCases(restrictedSupport, readOnlyObjectStorage(f));
            assertThrows(BusinessException.class, () -> restrictedEvidence.publicShopLogoEvidence(shopA));

            // 非 PRODUCT 用途凭证（如 QUALIFICATION）写入 logoRef -> 404
            var qual = f.proof(SELLER, "QUALIFICATION");
            f.db.transact(tx -> {
                var sf = tx.get(Storefront.class, shopA);
                tx.save(sf.update(sf.shopName(), qual.id(), sf.intro(), sf.servicePhone(), sf.pickupAddress(),
                        f.time.instant()), sf.version());
                return null;
            });
            assertNotFound(get(router, "/api/shops/" + shopA + "/logo"));

            // 恢复合法 Logo 后暂停商家 -> 404
            f.merchantCases.saveStorefront(SELLER, f.key(),
                    new StorefrontSaveRequestDTO(shopA, "测试旗舰店", logoA.id(), "简介", "400-100-1000", "仓库A"));
            f.merchantCases.suspendMerchant(REVIEWER, f.key(), new MerchantStatusReasonRequestDTO(shopA, "暂停经营"));
            assertNotFound(get(router, "/api/shops/" + shopA + "/logo"));
        }
    }

    private static WholesaleOffer publishSiblingOffer(
            MarketTestWorld f, String spuId, String skuCode, int minQty, int step, int stock, String mixedGroupId) {
        var img = f.proof(SELLER, "PRODUCT");
        var offer = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                f.merchant.id(), spuId, skuCode, "批发商品-" + skuCode, "GENERAL", "件",
                minQty, step, List.of(new WholesaleOffer.Tier(1, 1200L)), mixedGroupId,
                Set.of(DeliveryMethod.SHIP), 200L, "规格说明", List.of(img.id()), stock));
        f.listings.reviewListing(REVIEWER, f.key(),
                new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));
        return offer;
    }

    private static void assertCatalogItem(List<?> items, String listingId, int expectedAvailable,
            String expectedAvailability) {
        var matched = items.stream()
                .map(row -> assertInstanceOf(CatalogItemView.WholesaleView.class, row))
                .filter(view -> listingId.equals(view.id()))
                .findFirst()
                .orElse(null);
        assertNotNull(matched, "Missing catalog item " + listingId);
        assertEquals(expectedAvailable, matched.available());
        assertEquals(expectedAvailability, matched.availability());
    }

    private static void assertSibling(List<CatalogItemView.SiblingSkuView> siblings, String listingId,
            int expectedAvailable, String expectedAvailability) {
        var matched = siblings.stream()
                .filter(sku -> listingId.equals(sku.listingId()))
                .findFirst()
                .orElse(null);
        assertNotNull(matched, "Missing sibling SKU " + listingId);
        assertEquals(expectedAvailable, matched.available());
        assertEquals(expectedAvailability, matched.availability());
    }

    private static MockMvcApiDriver.ApiResponse get(MockMvcApiDriver api, String path) {
        return api.get(path);
    }

    private static void assertNotFound(MockMvcApiDriver.ApiResponse response) {
        assertEquals(404, response.status(), response::bodyText);
    }

    private static void assertErrorCode(ErrorCode expected, Runnable action) {
        var ex = assertThrows(BusinessException.class, action::run);
        assertSame(expected, ex.errorCode().orElseThrow());
    }

    private static ObjectStorageAccessPort readOnlyObjectStorage(MarketTestWorld f) {
        return new ObjectStorageAccessPort() {
            @Override
            public String putObject(StorageVisibility visibility, String logicalKey, byte[] b, String contentType) {
                throw new UnsupportedOperationException();
            }

            @Override
            public byte[] getObject(StorageVisibility visibility, String key) {
                return f.files.get(key).clone();
            }

            @Override
            public void deleteObjectIfExists(StorageVisibility visibility, String key) {
                throw new UnsupportedOperationException();
            }

            @Override
            public PresignedDownloadUrl presignDownload(
                    StorageVisibility visibility, String objectKey, Duration ttl) {
                throw new UnsupportedOperationException();
            }

            @Override
            public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
                throw new UnsupportedOperationException();
            }

            @Override
            public boolean supportsExternalUrlDelivery() {
                return false;
            }

            @Override
            public boolean healthy() {
                return true;
            }
        };
    }

    private static Settings customSettings(EnumSet<MarketScene> scenes, EnumSet<SellerType> sellerTypes) {
        return new Settings(
                false, Set.of("GENERAL", "EQUIPMENT", "PACKAGING"), true, true, "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY",
                Duration.ofMinutes(30), Duration.ofMinutes(5), Duration.ofDays(7), Duration.ofHours(72),
                Duration.ofHours(24), scenes, sellerTypes, true);
    }
}
