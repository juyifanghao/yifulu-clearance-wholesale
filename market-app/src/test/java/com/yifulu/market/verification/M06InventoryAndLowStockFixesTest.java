package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCategory;
import java.time.Duration;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/**
 * M06 后端库存调库与单场景低库存看板根因修复回归套件（覆盖 #684、#685、#686）。
 */
class M06InventoryAndLowStockFixesTest {

    @Test
    void inventoryAdjustExtremeDeltaReturns422BusinessErrorInsteadOfOverflow500() {
        // 1) 领域层边界校验：可补货批发库存的极端正/负 delta 严禁抛 ArithmeticException
        var replenishable = new InventoryItem("inv_ws_ovf", 0L, "m_1", 54, 5, 0, true, 0);

        BusinessException maxOverflow = assertThrows(
                BusinessException.class,
                () -> replenishable.adjust(Integer.MAX_VALUE));
        assertEquals(InventoryErrorCode.STOCK_LIMIT.code(), maxOverflow.code());
        assertEquals(ErrorCategory.UNPROCESSABLE, maxOverflow.category());

        BusinessException minUnderflow = assertThrows(
                BusinessException.class,
                () -> replenishable.adjust(Integer.MIN_VALUE));
        assertEquals(InventoryErrorCode.CANNOT_REMOVE_RESERVED_STOCK.code(), minUnderflow.code());
        assertEquals(ErrorCategory.UNPROCESSABLE, minUnderflow.category());

        InventoryItem exactCap = replenishable.adjust(1_000_000 - 54);
        assertEquals(1_000_000, exactCap.onHand());
        BusinessException oneOverCap = assertThrows(BusinessException.class, () -> exactCap.adjust(1));
        assertEquals(InventoryErrorCode.STOCK_LIMIT.code(), oneOverCap.code());

        // 2) 不可补货清仓库存的极端负 delta 与上限校验
        var nonReplenishable = new InventoryItem("inv_cl_ovf", 0L, "m_1", 10, 2, 5, false, 5);
        BusinessException clMinUnderflow = assertThrows(
                BusinessException.class,
                () -> nonReplenishable.adjust(Integer.MIN_VALUE));
        assertEquals(InventoryErrorCode.CANNOT_REMOVE_RESERVED_STOCK.code(), clMinUnderflow.code());

        BusinessException clQuotaReject = assertThrows(
                BusinessException.class,
                () -> nonReplenishable.adjust(Integer.MAX_VALUE));
        assertEquals(InventoryErrorCode.CLEARANCE_CANNOT_REPLENISH.code(), clQuotaReject.code());

        var cappedClearance = new InventoryItem("inv_cl_cap", 0L, "m_1", 1_000_000, 0, 10, false, 10);
        BusinessException clOverCap = assertThrows(BusinessException.class, () -> cappedClearance.adjust(1));
        assertEquals(InventoryErrorCode.STOCK_LIMIT.code(), clOverCap.code());

        // 3) HTTP / MockMvc 端到端回归：POST /api/commands/inventory.adjust 返回 HTTP 422（零 500）
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 54);
            var stockBefore = f.get(InventoryItem.class, offer.stockId());
            String sellerToken = issueSessionToken(f, SELLER.userId());
            var api = MockMvcApiDriver.of(f);

            var overflowRes = api.command("inventory.adjust", sellerToken, Map.of(
                    "stockId", offer.stockId(),
                    "expectedVersion", stockBefore.version(),
                    "delta", Integer.MAX_VALUE,
                    "reason", "极端正数溢出复现"));
            assertEquals(422, overflowRes.status());
            assertEquals(InventoryErrorCode.STOCK_LIMIT.code(), overflowRes.jsonMap(f.json).get("code"));

            var underflowRes = api.command("inventory.adjust", sellerToken, Map.of(
                    "stockId", offer.stockId(),
                    "expectedVersion", stockBefore.version(),
                    "delta", Integer.MIN_VALUE,
                    "reason", "极端负数溢出复现"));
            assertEquals(422, underflowRes.status());
            assertEquals(InventoryErrorCode.CANNOT_REMOVE_RESERVED_STOCK.code(),
                    underflowRes.jsonMap(f.json).get("code"));

            assertEquals(54, f.get(InventoryItem.class, offer.stockId()).onHand());
        }
    }

    @Test
    void expiredClearanceLotRejectsInventoryAdjustmentWithListingExpired422() {
        try (var f = new MarketTestWorld()) {
            String shop = f.merchant.id();
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure("USED_EQUIPMENT", "微瑕", 2024, "杭州", List.of(img.id()),
                    "物流", "售后", "v1");

            var lot = f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    shop,
                    "短效清仓批次",
                    "EQUIPMENT",
                    "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-M06-EXP", "商用设备", 5, "台")),
                    2000L,
                    false,
                    disclosure,
                    Set.of(DeliveryMethod.SHIP),
                    0L,
                    f.time.instant().plusSeconds(10)));
            f.listings.reviewListing(
                    REVIEWER, f.key(), new ListingReviewRequestDTO(lot.id(), lot.version(), true, "通过"));

            // 未过期前允许常规扣减
            var beforeExpire = f.get(InventoryItem.class, lot.stockId());
            var adjusted = f.inventory.stock(
                    SELLER, f.key(), new StockAdjustRequestDTO(lot.stockId(), beforeExpire.version(), -1, "过期前盘亏"));
            assertEquals(4, adjusted.onHand());

            // 推进时钟至过期后，无论增减均应返回 422 LISTING_EXPIRED
            f.time.add(20);
            var afterExpire = f.get(InventoryItem.class, lot.stockId());

            BusinessException reduceEx = assertThrows(
                    BusinessException.class,
                    () -> f.inventory.stock(
                            SELLER,
                            f.key(),
                            new StockAdjustRequestDTO(lot.stockId(), afterExpire.version(), -1, "过期后尝试扣减")));
            assertEquals(CatalogErrorCode.LISTING_EXPIRED.code(), reduceEx.code());
            assertEquals(ErrorCategory.UNPROCESSABLE, reduceEx.category());

            BusinessException increaseEx = assertThrows(
                    BusinessException.class,
                    () -> f.inventory.stock(
                            SELLER,
                            f.key(),
                            new StockAdjustRequestDTO(lot.stockId(), afterExpire.version(), 1, "过期后尝试增加")));
            assertEquals(CatalogErrorCode.LISTING_EXPIRED.code(), increaseEx.code());

            String sellerToken = issueSessionToken(f, SELLER.userId());
            var api = MockMvcApiDriver.of(f);
            var httpRes = api.command("inventory.adjust", sellerToken, Map.of(
                    "stockId", lot.stockId(),
                    "expectedVersion", afterExpire.version(),
                    "delta", -1,
                    "reason", "HTTP过期调库拦截"));
            assertEquals(422, httpRes.status());
            assertEquals(CatalogErrorCode.LISTING_EXPIRED.code(), httpRes.jsonMap(f.json).get("code"));

            assertEquals(4, f.get(InventoryItem.class, lot.stockId()).onHand());
        }
    }

    @Test
    void singleSceneDeploymentFiltersDashboardLowStockAndBlocksDisabledSceneInventoryAdjust() {
        try (var f = new MarketTestWorld()) {
            String shop = f.merchant.id();
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure("USED_EQUIPMENT", "微瑕", 2024, "杭州", List.of(img.id()),
                    "物流", "售后", "v1");

            // 双场景下预置：1 条低库存批发 + 1 条充足批发 + 1 条低库存清仓 + 1 条待审清仓
            var lowWholesale = f.offer(2, 1, 3);
            f.offer(2, 1, 20);
            var lowClearance = f.lot("PIECE", 3);
            f.listings.clearance(SELLER, f.key(), new Commands.ClearanceCreate(
                    shop,
                    "待审清仓批次",
                    "EQUIPMENT",
                    "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-M06-PEND", "待审货品", 2, "台")),
                    1800L,
                    false,
                    disclosure,
                    Set.of(DeliveryMethod.SHIP),
                    0L,
                    f.time.instant().plusSeconds(3600)));

            var dualDash = f.query.dashboard(SELLER, "merchant", shop, "7d");
            assertEquals(2L, dualDash.get("lowStockItems"));
            assertEquals(3L, dualDash.get("publishedListings"));
            assertEquals(1L, dualDash.get("pendingListings"));

            // 1) 纯批发单场景部署（ENABLED_SCENES=WHOLESALE）
            var wholesaleOnlySettings = singleSceneSettings(MarketScene.WHOLESALE);
            var wholesaleWorld = new MarketTestWorld(f.db, wholesaleOnlySettings, f.time, null);

            var wsDash = wholesaleWorld.query.dashboard(SELLER, "merchant", shop, "7d");
            assertEquals(1L, wsDash.get("lowStockItems"));
            assertEquals(2L, wsDash.get("publishedListings"));
            assertEquals(0L, wsDash.get("pendingListings"));

            var clearanceStock = wholesaleWorld.get(InventoryItem.class, lowClearance.stockId());
            BusinessException blockedClearanceAdjust = assertThrows(
                    BusinessException.class,
                    () -> wholesaleWorld.inventory.stock(
                            SELLER,
                            wholesaleWorld.key(),
                            new StockAdjustRequestDTO(
                                    lowClearance.stockId(), clearanceStock.version(), -1, "关闭清仓后尝试调库")));
            assertEquals(CommonErrorCode.SCENE_NOT_ENABLED.code(), blockedClearanceAdjust.code());
            assertEquals(3, wholesaleWorld.get(InventoryItem.class, lowClearance.stockId()).onHand());

            // 纯批发场景下批发商品调库正常放行
            var wsStockBefore = wholesaleWorld.get(InventoryItem.class, lowWholesale.stockId());
            var wsAdjusted = wholesaleWorld.inventory.stock(
                    SELLER,
                    wholesaleWorld.key(),
                    new StockAdjustRequestDTO(lowWholesale.stockId(), wsStockBefore.version(), 1, "批发正常补货"));
            assertEquals(4, wsAdjusted.onHand());

            // 2) 纯清仓单场景部署（ENABLED_SCENES=CLEARANCE）
            var clearanceOnlySettings = singleSceneSettings(MarketScene.CLEARANCE);
            var clearanceWorld = new MarketTestWorld(f.db, clearanceOnlySettings, f.time, null);

            var clDash = clearanceWorld.query.dashboard(SELLER, "merchant", shop, "7d");
            assertEquals(1L, clDash.get("lowStockItems"));
            assertEquals(1L, clDash.get("publishedListings"));
            assertEquals(1L, clDash.get("pendingListings"));

            var wsStockAfter = clearanceWorld.get(InventoryItem.class, lowWholesale.stockId());
            BusinessException blockedWholesaleAdjust = assertThrows(
                    BusinessException.class,
                    () -> clearanceWorld.inventory.stock(
                            SELLER,
                            clearanceWorld.key(),
                            new StockAdjustRequestDTO(
                                    lowWholesale.stockId(), wsStockAfter.version(), 1, "关闭批发后尝试调库")));
            assertEquals(CommonErrorCode.SCENE_NOT_ENABLED.code(), blockedWholesaleAdjust.code());
            assertEquals(4, clearanceWorld.get(InventoryItem.class, lowWholesale.stockId()).onHand());

            // 纯清仓场景下未过期清仓批次调库正常放行
            var clStockNow = clearanceWorld.get(InventoryItem.class, lowClearance.stockId());
            var clAdjusted = clearanceWorld.inventory.stock(
                    SELLER,
                    clearanceWorld.key(),
                    new StockAdjustRequestDTO(lowClearance.stockId(), clStockNow.version(), -1, "清仓正常扣减"));
            assertEquals(2, clAdjusted.onHand());
        }
    }

    private static Settings singleSceneSettings(MarketScene scene) {
        return new Settings(
                false,
                Set.of("GENERAL", "EQUIPMENT", "PACKAGING"),
                true,
                true,
                "LOCAL_TEST_ONLY",
                "LOCAL_TEST_ONLY",
                Duration.ofMinutes(30),
                Duration.ofMinutes(5),
                Duration.ofDays(7),
                Duration.ofHours(72),
                Duration.ofHours(24),
                Set.of(scene),
                EnumSet.allOf(SellerType.class),
                true);
    }

    private static String issueSessionToken(MarketTestWorld world, String userId) {
        String token = world.s.security.token();
        world.db.transact(tx -> {
            world.s.userSessionStore().insert(new Session(
                    world.s.security.hash(token),
                    0L,
                    userId,
                    world.time.instant().plusSeconds(3600),
                    false));
            return null;
        });
        return token;
    }
}
