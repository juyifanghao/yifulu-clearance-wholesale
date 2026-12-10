package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.AttributeRefundSourceRequestDTO;
import com.yifulu.market.api.dto.fulfillment.AttributeHistoricalRefundRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

/** 验证剩余 2 条退役售后/履约历史命令的显式鉴权+业务拒绝守卫与现代售后纯净落库。 */
class LegacyRetirementGuardTest {

    @Test
    void retiredHistoricalRefundCommandsEnforceAuthAndMakerCheckerThenRejectWithoutMutatingState() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            f.paid(order);
            String lineId = order.lines().get(0).lineId();
            var shipment = f.ship(order, 1);
            var proof = f.proof(BUYER, "AFTERSALES").id();
            var afterSales = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    order.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "部分仅退款", List.of(proof),
                    "PRE_RECEIPT", null));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(afterSales.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(afterSales.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(refund.id(), "REF-RETIRE-1", refund.amountCents()));

            AfterSalesCase refundedCase = f.get(AfterSalesCase.class, afterSales.id());
            assertEquals("REFUNDED", refundedCase.state());
            assertEquals(Map.of(lineId, 1), refundedCase.settledUnshippedByLine());

            InventoryItem stockBefore = f.get(InventoryItem.class, offer.id());

            // 1. shipment.attributeHistoricalRefund：越权 -> FORBIDDEN，独立平台 -> HISTORICAL_REFUND_QUANTITY_EXCEEDED
            var parcelCmd = new AttributeHistoricalRefundRequestDTO(shipment.id(), lineId, 1, "退役探测");
            reject("FORBIDDEN", () -> f.fulfill.attributeHistoricalRefund(BUYER, f.key(), parcelCmd));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                    () -> f.fulfill.attributeHistoricalRefund(SUPPORT, f.key(), parcelCmd));

            // 2. aftersales.attributeRefundSource：越权 -> FORBIDDEN，独立平台 -> HISTORICAL_REFUND_QUANTITY_EXCEEDED
            var sourceCmd = new AttributeRefundSourceRequestDTO(afterSales.id(), lineId, "UNSHIPPED", 1, proof, "退役探测");
            reject("FORBIDDEN", () -> f.after.attributeRefundSource(SELLER, f.key(), sourceCmd));
            reject("HISTORICAL_REFUND_QUANTITY_EXCEEDED",
                    () -> f.after.attributeRefundSource(SUPPORT, f.key(), sourceCmd));

            // 3. 退役命令拒绝后，库存版本与数据保持零修改
            assertEquals(stockBefore, f.get(InventoryItem.class, offer.id()));

            // 4. 商家成员兼平台客服双角色自仲守卫验证：对剩余 2 条退役命令均须返回 SELF_ARBITRATION_FORBIDDEN
            var dualSession = f.identity.register("dual_support_member", "ContractPass#1234");
            Actor dualMemberSupport = new Actor(dualSession.userId());
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(dualMemberSupport.userId(), Set.of("SUPPORT")));
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), dualMemberSupport.userId(), Set.of("AFTERSALES")));
            reject("SELF_ARBITRATION_FORBIDDEN",
                    () -> f.fulfill.attributeHistoricalRefund(dualMemberSupport, f.key(), parcelCmd));
            reject("SELF_ARBITRATION_FORBIDDEN",
                    () -> f.after.attributeRefundSource(dualMemberSupport, f.key(), sourceCmd));
            assertEquals(stockBefore, f.get(InventoryItem.class, offer.id()));
        }
    }
}
