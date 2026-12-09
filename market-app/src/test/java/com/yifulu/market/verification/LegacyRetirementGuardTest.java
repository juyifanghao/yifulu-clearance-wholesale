package com.yifulu.market.verification;

import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.api.dto.VerifyLegacyFulfillment;
import com.yifulu.market.api.dto.VerifyLegacyRestockUnit;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

/** 验证 Legacy/Historical 兼容层退役后的显式鉴权+业务拒绝守卫与现代售后无过渡字段落库。 */
class LegacyRetirementGuardTest {

    @Test
    void retiredLegacyCommandsEnforceAuthAndMakerCheckerThenRejectWithoutMutatingState() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            String lineId = order.lines().get(0).lineId();
            var shipment = f.ship(order, 1);
            var proof = f.proof(BUYER, "AFTERSALES").id();
            var afterSales = f.after.open(BUYER, f.key(), new AfterSalesOpen(
                    order.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "部分仅退款", List.of(proof),
                    "PRE_RECEIPT", null));
            f.after.review(SELLER, f.key(), new AfterSalesReview(afterSales.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesId(afterSales.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirm(refund.id(), "REF-RETIRE-1", refund.amountCents()));

            // 1. 现代售后确认退款不再写入过渡性 parcelRefundFact / reviewedParcels
            AfterSalesCase refundedCase = f.get(AfterSalesCase.class, afterSales.id());
            assertEquals("REFUNDED", refundedCase.state());
            assertNull(refundedCase.parcelRefundFact(), "退役后不得再写入 parcelRefundFact");
            assertTrue(refundedCase.reviewedParcels().isEmpty(), "退役后不得再写入 reviewedParcels");

            InventoryItem stockBefore = f.get(InventoryItem.class, offer.id());
            String supportPhoto = f.proof(SUPPORT, "AFTERSALES").id();

            // 2. inventory.verifyLegacyRestockUnit：越权 -> FORBIDDEN，商家成员 -> SELF_ARBITRATION_FORBIDDEN，独立平台 -> 明确拒绝
            var restockCmd = new VerifyLegacyRestockUnit(afterSales.id(), lineId, 1, "TAG-1", supportPhoto, "退役探测");
            reject("FORBIDDEN", () -> f.inventory.verifyLegacyRestockUnit(BUYER, f.key(), restockCmd));
            reject("NOT_LEGACY_RESTOCK_SOURCE",
                    () -> f.inventory.verifyLegacyRestockUnit(SUPPORT, f.key(), restockCmd));

            // 3. inventory.recordLegacyStocktake：越权 -> FORBIDDEN，独立平台 -> NO_LEGACY_STOCK_REVIEW
            var stocktakeCmd = new RecordLegacyStocktake(
                    stockBefore.id(), stockBefore.version(), stockBefore.onHand(), supportPhoto, "退役探测");
            reject("FORBIDDEN", () -> f.inventory.recordLegacyStocktake(SELLER, f.key(), stocktakeCmd));
            reject("NO_LEGACY_STOCK_REVIEW", () -> f.inventory.recordLegacyStocktake(SUPPORT, f.key(), stocktakeCmd));

            // 4. inventory.verifyLegacyFulfillment：越权 -> FORBIDDEN，独立平台 -> NO_PENDING_LEGACY_FULFILLMENT
            var fulfillCmd = new VerifyLegacyFulfillment(
                    stockBefore.id(), stockBefore.version(), order.id(), supportPhoto, "退役探测");
            reject("FORBIDDEN", () -> f.inventory.verifyLegacyFulfillment(BUYER, f.key(), fulfillCmd));
            reject("NO_PENDING_LEGACY_FULFILLMENT",
                    () -> f.inventory.verifyLegacyFulfillment(SUPPORT, f.key(), fulfillCmd));

            // 5. shipment.attributeHistoricalRefund：越权 -> FORBIDDEN，独立平台 -> HISTORICAL_REFUND_QUANTITY_EXCEEDED
            var parcelCmd = new AttributeHistoricalRefund(shipment.id(), lineId, 1, "退役探测");
            reject("FORBIDDEN", () -> f.fulfill.attributeHistoricalRefund(BUYER, f.key(), parcelCmd));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                    () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(), parcelCmd));

            // 6. aftersales.attributeRefundSource：越权 -> FORBIDDEN，独立平台 -> HISTORICAL_REFUND_QUANTITY_EXCEEDED
            var sourceCmd = new AttributeRefundSource(afterSales.id(), lineId, "UNSHIPPED", 1, proof, "退役探测");
            reject("FORBIDDEN", () -> f.after.attributeRefundSource(SELLER, f.key(), sourceCmd));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                    () -> f.after.attributeRefundSource(SUPPORT, f.key(), sourceCmd));

            // 7. 全部退役命令拒绝后，库存版本与数据保持零修改
            assertEquals(stockBefore, f.get(InventoryItem.class, offer.id()));

            // 8. 独立盘点人自仲守卫验证：若平台客服曾买过该库存商品，必须返回 SELF_ARBITRATION_FORBIDDEN
            Actor selfBuyerSupport = SUPPORT;
            var selfQuote = f.checkout.preview(selfBuyerSupport, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")), delivery("SHIP")));
            var selfOrder = f.checkout.place(selfBuyerSupport, f.key(), new PlaceOrder(selfQuote.id()));
            assertNotNull(selfOrder);
            reject("SELF_ARBITRATION_FORBIDDEN", () -> f.inventory.recordLegacyStocktake(
                    selfBuyerSupport, f.key(), stocktakeCmd));
            reject("SELF_ARBITRATION_FORBIDDEN", () -> f.inventory.verifyLegacyFulfillment(
                    selfBuyerSupport, f.key(),
                    new VerifyLegacyFulfillment(stockBefore.id(), stockBefore.version(), selfOrder.id(), supportPhoto,
                            "自购拦截")));

            // 9. 商家成员兼平台客服双角色自仲守卫验证：对 5 条退役命令均须返回 SELF_ARBITRATION_FORBIDDEN
            InventoryItem stockBeforeDualChecks = f.get(InventoryItem.class, offer.id());
            var dualSession = f.identity.register("dual_support_member", "ContractPass#1234");
            Actor dualMemberSupport = new Actor(dualSession.userId());
            f.identity.grant(ADMIN, f.key(), new RoleChange(dualMemberSupport.userId(), Set.of("SUPPORT")));
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChange(f.merchant.id(), dualMemberSupport.userId(), Set.of("AFTERSALES")));
            reject("SELF_ARBITRATION_FORBIDDEN",
                    () -> f.inventory.verifyLegacyRestockUnit(dualMemberSupport, f.key(), restockCmd));
            reject("SELF_ARBITRATION_FORBIDDEN",
                    () -> f.inventory.recordLegacyStocktake(dualMemberSupport, f.key(), stocktakeCmd));
            reject("SELF_ARBITRATION_FORBIDDEN",
                    () -> f.inventory.verifyLegacyFulfillment(dualMemberSupport, f.key(), fulfillCmd));
            reject("SELF_ARBITRATION_FORBIDDEN",
                    () -> f.fulfill.attributeHistoricalRefund(dualMemberSupport, f.key(), parcelCmd));
            reject("SELF_ARBITRATION_FORBIDDEN",
                    () -> f.after.attributeRefundSource(dualMemberSupport, f.key(), sourceCmd));
            assertEquals(stockBeforeDualChecks, f.get(InventoryItem.class, offer.id()));
        }
    }
}
