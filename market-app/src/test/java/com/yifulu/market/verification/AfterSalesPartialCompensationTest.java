package com.yifulu.market.verification;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE_CHECKER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.SUPPORT;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.api.dto.aftersales.AfterSalesCounterConfirmRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesDisputeRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.DamagedAssetClaimDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnInspectRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesResolutionMode;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.types.BusinessException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

/**
 * Slice-2A（SDD-017 §2）整批清仓部分折价与定额协商赔偿领域不变量与全流程闭环单测：
 * 覆盖 S09 协商还价确认、拒绝还价转平台仲裁核减、部分子资产退回、混合多轮退款预算守恒及边界拒绝。
 */
class AfterSalesPartialCompensationTest {

    private static final long CHAIR_LOT_PRICE_CENTS = 1_200_000L; // 12,000 元

    private static void assertBizError(String expectedCode, Executable action) {
        BusinessException ex = assertThrows(BusinessException.class, action);
        assertEquals(expectedCode, ex.code());
    }

    private static ClearanceLot createTakeAllChairLot(MarketTestWorld f) {
        var img = f.proof(SELLER, "PRODUCT");
        var disclosure = new Disclosure(
                "USED_EQUIPMENT",
                "整体成色良好，轻微搬运痕迹",
                2024,
                "上海仓库",
                List.of(img.id()),
                "整批交接",
                "局部损坏可协商折价赔偿",
                "v1");
        var assets = List.of(new ClearanceLot.AssetLine("CHAIR-A", "人体工学办公椅", 100, "把"));
        var lot = f.listings.clearance(
                SELLER,
                f.key(),
                new Commands.ClearanceCreate(
                        f.merchant.id(),
                        "100把办公椅整批清仓",
                        "EQUIPMENT",
                        "TAKE_ALL",
                        assets,
                        CHAIR_LOT_PRICE_CENTS,
                        true,
                        disclosure,
                        Set.of(DeliveryMethod.SHIP),
                        0L,
                        f.clock.instant().plusSeconds(86400)));
        f.listings.reviewListing(
                REVIEWER, f.key(), new ListingReviewRequestDTO(lot.id(), lot.version(), true, "审核通过"));
        return f.get(ClearanceLot.class, lot.id());
    }

    @Test
    void s09NegotiatedCompensationCounterOfferAcceptRefundAndSubsequentFullReturnConservation() {
        try (var f = new MarketTestWorld()) {
            ClearanceLot lot = createTakeAllChairLot(f);
            TradeOrder order = f.order(lot.id(), 1);
            String lineId = order.lines().get(0).lineId();
            assertEquals(1, order.lines().get(0).quantity());
            assertEquals(CHAIR_LOT_PRICE_CENTS, order.lines().get(0).goodsCents());

            f.paid(order);
            var shipment = f.ship(order, 1);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 1)));

            InventoryItem stockBefore = f.get(InventoryItem.class, lot.stockId());
            assertEquals(0, stockBefore.available());
            assertEquals(1, stockBefore.sold());
            assertEquals(0, stockBefore.refundRestockQuota());

            // 1. 买家以 5 把椅子损坏索赔 800 元（80,000 分）发起不退货定额折价赔偿
            var opened = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            order.id(),
                            "REFUND_ONLY",
                            null,
                            false,
                            "100把办公椅到货有5把损坏，协商保留整批不退货折价赔偿800元",
                            List.of(f.proof(BUYER, "AFTERSALES").id()),
                            null,
                            null,
                            AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                            Map.of(lineId, 80_000L),
                            List.of(new DamagedAssetClaimDTO("CHAIR-A", 5, 80_000L))));

            assertEquals(AfterSalesState.APPLIED, opened.stateEnum());
            assertEquals(AfterSalesResolutionMode.NEGOTIATED_COMPENSATION, opened.resolutionModeEnum());
            assertEquals(Map.of(lineId, 0), opened.allocation().quantities());
            assertEquals(Map.of(lineId, 80_000L), opened.allocation().cents());
            assertEquals(80_000L, opened.allocation().total());
            assertEquals(1, opened.assetClaims().size());
            assertEquals("CHAIR-A", opened.assetClaims().get(0).assetRef());
            assertEquals(5, opened.assetClaims().get(0).damagedQty());

            TradeOrder afterOpen = f.get(TradeOrder.class, order.id());
            assertEquals(0, afterOpen.refundBudget().heldQty().getOrDefault(lineId, 0));
            assertEquals(80_000L, afterOpen.refundBudget().heldCents().getOrDefault(lineId, 0L));
            assertEquals(80_000L, afterOpen.refundBudget().held());

            // 2. 商家提出协商还价 600 元（60,000 分）→ COUNTER_OFFERED，原 800 元冻结额度暂不释放
            var countered = f.after.review(
                    SELLER,
                    f.key(),
                    new AfterSalesReviewRequestDTO(
                            opened.id(),
                            true,
                            "核实5把椅子可修复，愿折价赔偿600元",
                            null,
                            true,
                            Map.of(lineId, 60_000L)));

            assertEquals(AfterSalesState.COUNTER_OFFERED, countered.stateEnum());
            assertFalse(countered.isTerminal());
            assertEquals(Map.of(lineId, 60_000L), countered.counterLineAmountsCents());
            assertEquals(80_000L, countered.allocation().total());
            assertEquals(
                    AfterSalesTimelineAction.MERCHANT_COUNTER_OFFERED.name(),
                    countered.timeline().get(countered.timeline().size() - 1).action());
            assertEquals(80_000L, f.get(TradeOrder.class, order.id()).refundBudget().held());

            // 3. 买家确认接受 600 元协商方案 → 原子释放 200 元（20,000 分）冻结预算并转入 APPROVED
            var accepted = f.after.confirmCounter(
                    BUYER,
                    f.key(),
                    new AfterSalesCounterConfirmRequestDTO(opened.id(), true, "同意赔偿600元"));

            assertEquals(AfterSalesState.APPROVED, accepted.stateEnum());
            assertEquals(60_000L, accepted.allocation().total());
            assertEquals(Map.of(lineId, 60_000L), accepted.allocation().cents());
            assertEquals(
                    AfterSalesTimelineAction.BUYER_ACCEPTED_COUNTER.name(),
                    accepted.timeline().get(accepted.timeline().size() - 1).action());

            TradeOrder afterAccept = f.get(TradeOrder.class, order.id());
            assertEquals(60_000L, afterAccept.refundBudget().held());
            assertEquals(60_000L, afterAccept.refundBudget().heldCents().getOrDefault(lineId, 0L));
            assertEquals(0, afterAccept.refundBudget().heldQty().getOrDefault(lineId, 0));

            // 4. 发起并确认 600 元退款 → 净实收 11,400 元，可售库存 0 恢复，退货返仓配额为 0
            RefundOrder refundReq = f.after.requestRefund(
                    SELLER, f.key(), new AfterSalesIdRequestDTO(opened.id()));
            assertEquals(60_000L, refundReq.amountCents());

            RefundOrder confirmedRefund = f.after.confirmRefund(
                    FINANCE_CHECKER,
                    f.key(),
                    new RefundConfirmRequestDTO(refundReq.id(), "REF-S09-600", 60_000L));
            assertEquals(RefundOrderState.SUCCEEDED, confirmedRefund.stateEnum());

            AfterSalesCase finalCase = f.get(AfterSalesCase.class, opened.id());
            assertEquals(AfterSalesState.REFUNDED, finalCase.stateEnum());

            TradeOrder afterRefund = f.get(TradeOrder.class, order.id());
            assertEquals(0L, afterRefund.refundBudget().held());
            assertEquals(60_000L, afterRefund.refundBudget().refunded());
            assertEquals(60_000L, afterRefund.refundBudget().paidCents().getOrDefault(lineId, 0L));
            assertEquals(0, afterRefund.refundBudget().paidQty().getOrDefault(lineId, 0));
            assertEquals(1_140_000L, afterRefund.totalCents() - afterRefund.refundBudget().refunded());

            InventoryItem stockAfter = f.get(InventoryItem.class, lot.stockId());
            assertEquals(0, stockAfter.available());
            assertEquals(1, stockAfter.sold());
            assertEquals(0, stockAfter.refundRestockQuota());
            assertEquals(ListingState.PUBLISHED, f.get(ClearanceLot.class, lot.id()).reviewState());

            // 5. 后续买家若再申请整批退货（qty=1），退款金额必须严格封顶于剩余 11,400 元（1,140,000 分）
            var subsequentReturn = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            order.id(),
                            "RETURN_REFUND",
                            Map.of(lineId, 1),
                            false,
                            "后续发现整批更多瑕疵申请全批退回",
                            List.of(f.proof(BUYER, "AFTERSALES").id())));
            assertEquals(AfterSalesResolutionMode.QUANTITY_REFUND, subsequentReturn.resolutionModeEnum());
            assertEquals(Map.of(lineId, 1), subsequentReturn.allocation().quantities());
            assertEquals(1_140_000L, subsequentReturn.allocation().total());

            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(subsequentReturn.id(), true, "同意退回"));
            f.after.returnGoods(
                    BUYER, f.key(), new ReturnGoodsRequestDTO(subsequentReturn.id(), "德邦物流", "DB99887766"));
            f.after.inspect(
                    SELLER, f.key(), new ReturnInspectRequestDTO(subsequentReturn.id(), true, "整批已回仓验收"));
            RefundOrder secondRefund = f.after.requestRefund(
                    SELLER, f.key(), new AfterSalesIdRequestDTO(subsequentReturn.id()));
            assertEquals(1_140_000L, secondRefund.amountCents());
            f.after.confirmRefund(
                    FINANCE_CHECKER,
                    f.key(),
                    new RefundConfirmRequestDTO(secondRefund.id(), "REF-S09-11400", 1_140_000L));

            TradeOrder fullyRefundedOrder = f.get(TradeOrder.class, order.id());
            assertEquals(CHAIR_LOT_PRICE_CENTS, fullyRefundedOrder.refundBudget().refunded());
            assertEquals(1, fullyRefundedOrder.refundBudget().paidQty().getOrDefault(lineId, 0));

            // 6. 整单全退后订单关闭且该行剩余数量为 0，预算模型与用例层均严禁再次发起定额协商赔偿
            assertBizError(
                    "REFUND_QUANTITY_EXCEEDED",
                    () -> fullyRefundedOrder.refundBudget().reserveCompensation(
                            fullyRefundedOrder.lines(), Map.of(lineId, 100L)));
            assertBizError(
                    "ORDER_NOT_ACTIVE",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    order.id(),
                                    "REFUND_ONLY",
                                    null,
                                    false,
                                    "已全退后重复索赔",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                                    Map.of(lineId, 100L),
                                    null)));
        }
    }

    @Test
    void buyerRejectsCounterDisputesAndPlatformArbitratesReducedAmountAndFlagsIssuedInvoice() {
        try (var f = new MarketTestWorld()) {
            f.makeSelfOperated();
            ClearanceLot lot = createTakeAllChairLot(f);
            TradeOrder order = f.order(lot.id(), 1);
            String lineId = order.lines().get(0).lineId();
            f.paid(order);
            var shipment = f.ship(order, 1);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 1)));

            // 开具蓝票，验证定额协商赔偿退款完成后自动触发 RED_FLUSH_REQUIRED
            var profile = f.invoices.saveProfile(
                    BUYER,
                    f.key(),
                    new InvoiceProfileSaveRequestDTO(
                            null,
                            "NORMAL",
                            "ENTERPRISE",
                            "测试采购有限公司",
                            "91310000MA1FL8888X",
                            "finance@buyer.example.com",
                            "",
                            "",
                            "",
                            ""));
            var invReq = f.invoices.request(
                    BUYER, f.key(), InvoiceRequestCreateRequestDTO.fromProfile(order.id(), profile.id()));
            var issuedInvoice = f.invoices.issue(
                    FINANCE,
                    f.key(),
                    new InvoiceIssueRequestDTO(invReq.id(), "INV-BLUE-2026-001", f.invoicePdf(FINANCE).id()));
            assertEquals(InvoiceRequestState.ISSUED, issuedInvoice.stateEnum());

            // 1. 买家索赔 800 元 → 商家还价 600 元 → 买家拒绝还价（进入 REJECTED 且保留 800 元冻结预算）
            var opened = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            order.id(),
                            "REFUND_ONLY",
                            null,
                            false,
                            "5把椅子破损索赔800元",
                            List.of(f.proof(BUYER, "AFTERSALES").id()),
                            null,
                            null,
                            AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                            Map.of(lineId, 80_000L),
                            List.of(new DamagedAssetClaimDTO("CHAIR-A", 5, 80_000L))));
            f.after.review(
                    SELLER,
                    f.key(),
                    new AfterSalesReviewRequestDTO(
                            opened.id(), true, "还价600元", null, true, Map.of(lineId, 60_000L)));
            var rejectedCounter = f.after.confirmCounter(
                    BUYER,
                    f.key(),
                    new AfterSalesCounterConfirmRequestDTO(opened.id(), false, "不同意600元，准备申诉"));

            assertEquals(AfterSalesState.REJECTED, rejectedCounter.stateEnum());
            assertEquals(80_000L, rejectedCounter.allocation().total());
            assertEquals(80_000L, f.get(TradeOrder.class, order.id()).refundBudget().held());
            assertEquals(
                    AfterSalesTimelineAction.BUYER_REJECTED_COUNTER.name(),
                    rejectedCounter.timeline().get(rejectedCounter.timeline().size() - 1).action());

            // 2. 买家申诉 → 平台 SUPPORT 仲裁核定 500 元（50,000 分）→ 原子释放 300 元冻结差额
            var disputed = f.after.dispute(
                    BUYER, f.key(), new AfterSalesDisputeRequestDTO(opened.id(), "请平台核定赔偿金额"));
            assertEquals(AfterSalesState.DISPUTED, disputed.stateEnum());

            // 平台仲裁金额超原冻结金额必须被拒绝
            assertBizError(
                    "INVALID_COMPENSATION_AMOUNT",
                    () -> f.after.review(
                            SUPPORT,
                            f.key(),
                            new AfterSalesReviewRequestDTO(
                                    opened.id(), true, "超额测试", null, null, Map.of(lineId, 90_000L))));

            var arbitrated = f.after.review(
                    SUPPORT,
                    f.key(),
                    new AfterSalesReviewRequestDTO(
                            opened.id(),
                            true,
                            "平台核定折价赔偿500元",
                            null,
                            null,
                            Map.of(lineId, 50_000L)));
            assertEquals(AfterSalesState.APPROVED, arbitrated.stateEnum());
            assertEquals(50_000L, arbitrated.allocation().total());
            assertEquals(50_000L, f.get(TradeOrder.class, order.id()).refundBudget().held());
            assertEquals(
                    AfterSalesTimelineAction.PLATFORM_ARBITRATED_APPROVE.name(),
                    arbitrated.timeline().get(arbitrated.timeline().size() - 1).action());

            // 3. 平台退款确认 → 500 元到账、零库存回补、已开蓝票自动转 RED_FLUSH_REQUIRED
            RefundOrder refund = f.after.requestRefund(
                    FINANCE, f.key(), new AfterSalesIdRequestDTO(opened.id()));
            assertEquals(50_000L, refund.amountCents());
            f.after.confirmRefund(
                    FINANCE_CHECKER,
                    f.key(),
                    new RefundConfirmRequestDTO(refund.id(), "REF-ARB-500", 50_000L));

            TradeOrder settledOrder = f.get(TradeOrder.class, order.id());
            assertEquals(0L, settledOrder.refundBudget().held());
            assertEquals(50_000L, settledOrder.refundBudget().refunded());
            assertEquals(0, f.get(InventoryItem.class, lot.stockId()).refundRestockQuota());
            assertEquals(
                    InvoiceRequestState.RED_FLUSH_REQUIRED,
                    f.get(InvoiceRequest.class, issuedInvoice.id()).stateEnum());
        }
    }

    @Test
    void partialAssetReturnWalksReturnFlowWithoutRestockingOrSuspendingClearanceLot() {
        try (var f = new MarketTestWorld()) {
            ClearanceLot lot = createTakeAllChairLot(f);
            TradeOrder order = f.order(lot.id(), 1);
            String lineId = order.lines().get(0).lineId();
            f.paid(order);
            var shipment = f.ship(order, 1);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 1)));

            var opened = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            order.id(),
                            "RETURN_REFUND",
                            null,
                            false,
                            "退回5把损坏椅子并按约定赔偿600元",
                            List.of(f.proof(BUYER, "AFTERSALES").id()),
                            null,
                            null,
                            AfterSalesResolutionMode.PARTIAL_ASSET_RETURN.name(),
                            Map.of(lineId, 60_000L),
                            List.of(new DamagedAssetClaimDTO("CHAIR-A", 5, 60_000L))));

            var approvedReturn = f.after.review(
                    SELLER, f.key(), new AfterSalesReviewRequestDTO(opened.id(), true, "同意退回受损椅子"));
            assertEquals(AfterSalesState.RETURN_REQUIRED, approvedReturn.stateEnum());

            var shippedReturn = f.after.returnGoods(
                    BUYER, f.key(), new ReturnGoodsRequestDTO(opened.id(), "顺丰速运", "SF-PARTIAL-5"));
            assertEquals(AfterSalesState.RETURN_IN_TRANSIT, shippedReturn.stateEnum());

            var inspected = f.after.inspect(
                    SELLER, f.key(), new ReturnInspectRequestDTO(opened.id(), true, "收到5把损坏椅子验收通过"));
            assertEquals(AfterSalesState.APPROVED, inspected.stateEnum());

            RefundOrder refund = f.after.requestRefund(
                    SELLER, f.key(), new AfterSalesIdRequestDTO(opened.id()));
            f.after.confirmRefund(
                    FINANCE_CHECKER,
                    f.key(),
                    new RefundConfirmRequestDTO(refund.id(), "REF-PARTIAL-ASSET-600", 60_000L));

            InventoryItem stock = f.get(InventoryItem.class, lot.stockId());
            assertEquals(0, stock.available());
            assertEquals(0, stock.refundRestockQuota());
            assertEquals(ListingState.PUBLISHED, f.get(ClearanceLot.class, lot.id()).reviewState());
            assertEquals(60_000L, f.get(TradeOrder.class, order.id()).refundBudget().refunded());
        }
    }

    @Test
    void refundBudgetMixedMultiRoundConservationAndValidationBoundaries() {
        // 1. 领域层混合守恒：先部分按量退 → 再定额补偿 → 再退剩余数量，绝不超退 goodsCents
        var line = new OrderLine("l1", "lst_1", "stk_1", 1, "商品A", 2, 1_000L, "TIER", "{}", "");
        var lines = List.of(line);
        RefundBudget budget = RefundBudget.empty();

        // 第一轮：按数量退 1 件（500 分）
        RefundBudget.Reserved r1 = budget.reserve(lines, Map.of("l1", 1), false, 0L);
        assertEquals(500L, r1.allocation().total());
        budget = r1.budget().confirm(r1.allocation());
        assertEquals(1, budget.paidQty().get("l1"));
        assertEquals(500L, budget.paidCents().get("l1"));

        // 第二轮：对剩余 1 件发起定额补偿 200 分
        RefundBudget.Reserved r2 = budget.reserveCompensation(lines, Map.of("l1", 200L));
        assertEquals(0, r2.allocation().quantities().get("l1"));
        assertEquals(200L, r2.allocation().total());
        // 协商下调至 150 分，原子释放 50 分
        RefundBudget.Reserved r2Reduced = r2.budget().reduceHeldAllocation(r2.allocation(), Map.of("l1", 150L));
        assertEquals(150L, r2Reduced.budget().held());
        budget = r2Reduced.budget().confirm(r2Reduced.allocation());
        assertEquals(1, budget.paidQty().get("l1"));
        assertEquals(650L, budget.paidCents().get("l1"));

        // 第三轮：按数量退剩余最后 1 件 → 必须严格封顶于剩余 350 分（1000 - 650）
        RefundBudget.Reserved r3 = budget.reserve(lines, Map.of("l1", 1), false, 0L);
        assertEquals(350L, r3.allocation().total());
        budget = r3.budget().confirm(r3.allocation());
        assertEquals(2, budget.paidQty().get("l1"));
        assertEquals(1_000L, budget.paidCents().get("l1"));

        // 全部退清后禁止再定额补偿
        RefundBudget exhausted = budget;
        assertBizError("REFUND_QUANTITY_EXCEEDED", () -> exhausted.reserveCompensation(lines, Map.of("l1", 1L)));

        // 2. 用例层边界校验与 COUNTER_OFFERED 撤回释放预算
        try (var f = new MarketTestWorld()) {
            ClearanceLot lot = createTakeAllChairLot(f);
            TradeOrder order = f.order(lot.id(), 1);
            String lineId = order.lines().get(0).lineId();
            f.paid(order);

            // 未发货禁止发起定额协商赔偿
            assertBizError(
                    "COMPENSATION_REQUIRES_FULFILLED_ORDER",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    order.id(),
                                    "REFUND_ONLY",
                                    null,
                                    false,
                                    "未发货测试",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                                    Map.of(lineId, 10_000L),
                                    null)));

            var shipment = f.ship(order, 1);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shipment.id(), Map.of(lineId, 1)));

            // includeFreight=true 拒绝
            assertBizError(
                    "COMPENSATION_FREIGHT_NOT_SUPPORTED",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    order.id(),
                                    "REFUND_ONLY",
                                    null,
                                    true,
                                    "尝试退运费",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                                    Map.of(lineId, 10_000L),
                                    null)));

            // 模式与类型不匹配拒绝
            assertBizError(
                    "COMPENSATION_TYPE_MISMATCH",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    order.id(),
                                    "RETURN_REFUND",
                                    null,
                                    false,
                                    "类型不匹配",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                                    Map.of(lineId, 10_000L),
                                    null)));

            // 发起后商家还价 >= 原申请拒绝；还价 < 原申请后买家主动撤回释放全额冻结预算
            var opened = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            order.id(),
                            "REFUND_ONLY",
                            null,
                            false,
                            "协商折价",
                            List.of(f.proof(BUYER, "AFTERSALES").id()),
                            null,
                            null,
                            AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                            Map.of(lineId, 50_000L),
                            null));
            assertBizError(
                    "INVALID_COUNTER_OFFER",
                    () -> f.after.review(
                            SELLER,
                            f.key(),
                            new AfterSalesReviewRequestDTO(
                                    opened.id(), true, "同价还价非法", null, true, Map.of(lineId, 50_000L))));
            f.after.review(
                    SELLER,
                    f.key(),
                    new AfterSalesReviewRequestDTO(
                            opened.id(), true, "还价300元", null, true, Map.of(lineId, 30_000L)));
            var withdrawn = f.after.withdraw(BUYER, f.key(), new AfterSalesIdRequestDTO(opened.id()));
            assertEquals(AfterSalesState.CLOSED, withdrawn.stateEnum());
            assertEquals(0L, f.get(TradeOrder.class, order.id()).refundBudget().held());
            assertTrue(AfterSalesCase.TIMELINE_ACTIONS.containsAll(
                    withdrawn.timeline().stream().map(AfterSalesCase.TimelineEntry::action).toList()));
        }
    }
}
