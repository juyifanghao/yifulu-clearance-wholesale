package com.yifulu.market.verification;

import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierStateChangeRequestDTO;
import com.yifulu.market.cases.shared.Commands.ClearanceCreate;
import com.yifulu.market.cases.shared.Commands.ClearanceRevise;
import com.yifulu.market.cases.shared.Commands.WholesaleCreate;
import com.yifulu.market.cases.shared.Commands.WholesaleRevise;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Wave 3 W3-10b 行为特征测试：在重构前锁定 ListingLifecycleCases.reviewListing、
 * ClearanceListingFlow.{clearance,reviseClearance}、WholesaleListingFlow.{wholesale,reviseWholesale}
 * 与 CartCases.cart 的核心业务语义与拒绝码。
 */
class W310bListingAndCartCharacterizationTest {

    @Test
    void reviewListingLocksClearanceAndWholesaleApproveRejectAndVersionGuard() {
        try (var f = new MarketTestWorld()) {
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure("USED_EQUIPMENT", "轻微划痕", 2021, "上海", List.of(img.id()),
                    "买家自提装卸", "标准售后", "policy-1");
            var lot = f.listings.clearance(SELLER, f.key(), new ClearanceCreate(
                    f.merchant.id(), "清仓审批测试批次", "EQUIPMENT", "TAKE_ALL",
                    List.of(new ClearanceLot.AssetLine("AST-REV-1", "冷柜", 2, "台")),
                    20000L, true, disclosure, Set.of(DeliveryMethod.SHIP), 500L,
                    f.time.instant().plusSeconds(86400)));

            BusinessException staleEx = assertThrows(BusinessException.class,
                    () -> f.listings.reviewListing(REVIEWER, f.key(),
                            new ListingReviewRequestDTO(lot.id(), lot.version() + 1, true, "过期版本")));
            assertSame(CatalogErrorCode.CONTENT_VERSION_CONFLICT, staleEx.errorCode().orElseThrow());

            Listing rejected = f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(lot.id(), lot.version(), false, "补充细节图"));
            assertSame(ListingState.REJECTED, rejected.stateEnum());
            assertEquals("补充细节图", rejected.reviewReason());

            var offer = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-rev-1", "sku-rev-1", "批发审批测试商品", "GENERAL", "件",
                    2, 1, List.of(new WholesaleOffer.Tier(1, 1000L)), "",
                    Set.of(DeliveryMethod.SHIP), 300L, "说明", List.of(img.id()), 20));
            Listing published = f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));
            assertSame(ListingState.PUBLISHED, published.stateEnum());
            assertEquals(offer.version() + 1, published.contentVersion());
            assertEquals(published.contentVersion(), f.get(WholesaleOffer.class, offer.id()).version());
        }
    }

    @Test
    void clearanceCreateAndRevisePreservesAssetClaimsAndFulfillmentBinding() {
        try (var f = new MarketTestWorld()) {
            var img = f.proof(SELLER, "PRODUCT");
            var disclosure = new Disclosure("USED_EQUIPMENT", "原披露", 2022, "苏州", List.of(img.id()),
                    "物流送货", "标准售后", "policy-2");
            var lot = f.listings.clearance(SELLER, f.key(), new ClearanceCreate(
                    f.merchant.id(), "清仓原批次", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-DUP-01", "货架", 5, "组")),
                    5000L, false, disclosure, Set.of(DeliveryMethod.SHIP), 200L,
                    f.time.instant().plusSeconds(86400)));

            // 相同物理资产重复建单必须被 claim 拒绝
            assertThrows(BusinessException.class, () -> f.listings.clearance(SELLER, f.key(), new ClearanceCreate(
                    f.merchant.id(), "重复物理资产", "EQUIPMENT", "PIECE",
                    List.of(new ClearanceLot.AssetLine("ast-dup-01", "货架", 5, "组")),
                    5000L, false, disclosure, Set.of(DeliveryMethod.SHIP), 200L,
                    f.time.instant().plusSeconds(86400))));

            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(lot.id(), lot.version(), true, "上架"));
            var publishedLot = f.get(ClearanceLot.class, lot.id());
            // 校验失败时，线上 PUBLISHED 状态绝对不被误下架
            BusinessException invalidTitleEx = assertThrows(BusinessException.class,
                    () -> f.listings.reviseClearance(SELLER, f.key(), new ClearanceRevise(
                            lot.id(), publishedLot.version(), "超".repeat(161), 4800L, false, disclosure,
                            Set.of(DeliveryMethod.SHIP), 200L, f.time.instant().plusSeconds(86400))));
            assertEquals("INVALID_TITLE", invalidTitleEx.code());
            var stillPublished = f.get(ClearanceLot.class, lot.id());
            assertSame(ListingState.PUBLISHED, stillPublished.stateEnum());
            assertEquals(publishedLot.version(), stillPublished.version());

            // 校验通过时，允许从 PUBLISHED 状态原子自动下架并直接修订切回待审核态
            var supplier = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "代发工厂A", "张工", "13900001111", "清仓代发"));

            // 切到 SUPPLIER_DROPSHIP 并绑定供应商/SKU/成本（直接从 PUBLISHED 原子修订）
            ClearanceLot dropshipLot = f.listings.reviseClearance(SELLER, f.key(), new ClearanceRevise(
                    lot.id(), stillPublished.version(), "清仓代发版", 4800L, true, disclosure,
                    Set.of(DeliveryMethod.SHIP), 200L, f.time.instant().plusSeconds(86400),
                    FulfillmentMode.SUPPLIER_DROPSHIP, supplier.id(), "SUP-SKU-1", 3200L));
            assertSame(FulfillmentMode.SUPPLIER_DROPSHIP, dropshipLot.fulfillmentMode());
            assertEquals(supplier.id(), dropshipLot.supplierId());
            assertEquals("SUP-SKU-1", dropshipLot.supplierSkuCode());
            assertEquals(3200L, dropshipLot.supplierCostCents());
            Listing afterRevise1 = f.get(Listing.class, lot.id());
            assertSame(ListingState.PENDING_REVIEW, afterRevise1.stateEnum());
            assertEquals("修订披露和价格，须重新审核", afterRevise1.reviewReason());

            // null 履约字段保留原代发绑定
            ClearanceLot retainedLot = f.listings.reviseClearance(SELLER, f.key(), new ClearanceRevise(
                    lot.id(), dropshipLot.version(), "清仓代发二改", 4700L, true, disclosure,
                    Set.of(DeliveryMethod.SHIP), 200L, f.time.instant().plusSeconds(86400),
                    (FulfillmentMode) null, null, null, null));
            assertSame(FulfillmentMode.SUPPLIER_DROPSHIP, retainedLot.fulfillmentMode());
            assertEquals(supplier.id(), retainedLot.supplierId());
            assertEquals("SUP-SKU-1", retainedLot.supplierSkuCode());
            assertEquals(3200L, retainedLot.supplierCostCents());

            // 切回 COMPANY_WAREHOUSE 清空 supplierId/supplierSkuCode/supplierCostCents
            ClearanceLot warehouseLot = f.listings.reviseClearance(SELLER, f.key(), new ClearanceRevise(
                    lot.id(), retainedLot.version(), "清仓仓发版", 4600L, false, disclosure,
                    Set.of(DeliveryMethod.SHIP, DeliveryMethod.PICKUP), 200L,
                    f.time.instant().plusSeconds(86400),
                    FulfillmentMode.COMPANY_WAREHOUSE, null, null, null));
            assertSame(FulfillmentMode.COMPANY_WAREHOUSE, warehouseLot.fulfillmentMode());
            assertEquals("", warehouseLot.supplierId());
            assertEquals("", warehouseLot.supplierSkuCode());
            assertNull(warehouseLot.supplierCostCents());
        }
    }

    @Test
    void wholesaleCreateAndRevisePreservesMixedPolicySkuClaimAndDropshipGuard() {
        try (var f = new MarketTestWorld()) {
            var img = f.proof(SELLER, "PRODUCT");
            var qtyPolicy = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(f.merchant.id(), "QUANTITY", 10L, true, "箱"));

            BusinessException unitMismatch = assertThrows(BusinessException.class,
                    () -> f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                            f.merchant.id(), "spu-mix-1", "sku-mix-1", "单位不匹配", "GENERAL", "件",
                            2, 1, List.of(new WholesaleOffer.Tier(1, 500L)), qtyPolicy.id(),
                            Set.of(DeliveryMethod.SHIP), 100L, "说明", List.of(img.id()), 30)));
            assertSame(WholesaleErrorCode.MIXED_UNIT_MISMATCH, unitMismatch.errorCode().orElseThrow());

            WholesaleOffer offer = f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-mix-2", "SKU-UNIQ-1", "批发原商品", "GENERAL", "箱",
                    2, 1, List.of(new WholesaleOffer.Tier(1, 500L)), qtyPolicy.id(),
                    Set.of(DeliveryMethod.SHIP), 100L, "说明", List.of(img.id()), 30));

            // 同商家 SKU 大小写不敏感查重
            assertThrows(BusinessException.class, () -> f.listings.wholesale(SELLER, f.key(), new WholesaleCreate(
                    f.merchant.id(), "spu-mix-3", "sku-uniq-1", "重复SKU", "GENERAL", "箱",
                    2, 1, List.of(new WholesaleOffer.Tier(1, 500L)), "",
                    Set.of(DeliveryMethod.SHIP), 100L, "说明", List.of(img.id()), 10)));

            var supplier = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "批发代发厂", "李工", "13900002222", "备注"));
            WholesaleOffer dropshipOffer = f.listings.reviseWholesale(SELLER, f.key(), new WholesaleRevise(
                    offer.id(), offer.version(), "批发代发版", "更新描述", List.of(img.id()),
                    Set.of(DeliveryMethod.SHIP), 120L, Map.of("规格", "大箱"),
                    FulfillmentMode.SUPPLIER_DROPSHIP, supplier.id(), "WS-SUP-1", 350L));
            assertSame(FulfillmentMode.SUPPLIER_DROPSHIP, dropshipOffer.fulfillmentMode());
            assertEquals(supplier.id(), dropshipOffer.supplierId());
            Listing listing = f.get(Listing.class, offer.id());
            assertSame(ListingState.PENDING_REVIEW, listing.stateEnum());
            assertEquals("修订内容，须重新审核", listing.reviewReason());

            f.suppliers.setState(SELLER, f.key(), new SupplierStateChangeRequestDTO(supplier.id(), "DISABLED", "停用"));
            BusinessException inactiveSup = assertThrows(BusinessException.class,
                    () -> f.listings.reviseWholesale(SELLER, f.key(), new WholesaleRevise(
                            offer.id(), dropshipOffer.version(), "停用供应商仍改", "描述", List.of(img.id()),
                            Set.of(DeliveryMethod.SHIP), 120L, Map.of("规格", "大箱"),
                            (FulfillmentMode) null, null, null, null)));
            assertSame(MerchantErrorCode.SUPPLIER_NOT_ACTIVE, inactiveSup.errorCode().orElseThrow());
        }
    }

    @Test
    void cartChangeLocksDeselectBypassClearanceRejectionAndRemoval() {
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 5);
            var offer = f.offer(2, 1, 20);

            // 首次版本冲突
            BusinessException conflictEx = assertThrows(BusinessException.class,
                    () -> f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(offer.id(), 2, 0L, Boolean.TRUE)));
            assertSame(CommonErrorCode.VERSION_CONFLICT, conflictEx.errorCode().orElseThrow());

            // 清仓商品不可加车或用 quantity=0 清除
            BusinessException clearanceAdd = assertThrows(BusinessException.class,
                    () -> f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(lot.id(), 1, -1L, Boolean.TRUE)));
            assertSame(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY, clearanceAdd.errorCode().orElseThrow());
            BusinessException clearanceZero = assertThrows(BusinessException.class,
                    () -> f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(lot.id(), 0, -1L, null)));
            assertSame(CatalogErrorCode.CLEARANCE_DIRECT_BUY_ONLY, clearanceZero.errorCode().orElseThrow());

            // 正常加批发商品
            Cart added = f.cart.cart(BUYER, f.key(), new CartChangeRequestDTO(offer.id(), 3, -1L, null));
            assertEquals(1, added.items().size());
            assertEquals(3, added.items().get(0).quantity());
            assertTrue(added.items().get(0).selected());

            // 商品下架后仍允许同数量取消勾选（保留 F-LC-01 既有绕过校验语义）
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(offer.id(), "临时下架"));
            Cart deselected = f.cart.cart(BUYER, f.key(),
                    new CartChangeRequestDTO(offer.id(), 3, added.version(), Boolean.FALSE));
            assertEquals(1, deselected.items().size());
            assertFalse(deselected.items().get(0).selected());

            // quantity=0 移除条目
            Cart cleared = f.cart.cart(BUYER, f.key(),
                    new CartChangeRequestDTO(offer.id(), 0, deselected.version(), null));
            assertTrue(cleared.items().isEmpty());
        }
    }
}
