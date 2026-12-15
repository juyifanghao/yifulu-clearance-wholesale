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
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceIssueRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesResolutionMode;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.aftersales.service.RefundTargetPolicy;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.InvoiceRequestState;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.time.Instant;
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
            assertTrue(accepted.counterLineAmountsCents().isEmpty());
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
            assertTrue(rejectedCounter.counterLineAmountsCents().isEmpty());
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
            assertTrue(arbitrated.counterLineAmountsCents().isEmpty());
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
            assertTrue(withdrawn.counterLineAmountsCents().isEmpty());
            assertEquals(0L, f.get(TradeOrder.class, order.id()).refundBudget().held());
            assertTrue(AfterSalesCase.TIMELINE_ACTIONS.containsAll(
                    withdrawn.timeline().stream().map(AfterSalesCase.TimelineEntry::action).toList()));
        }
    }

    @Test
    void counterOfferExpiresAtReviewDeadlineReleasesBudgetUnblocksFulfillmentAndBlocksLateConfirm() {
        try (var f = new MarketTestWorld()) {
            // 1. 快递单：在途发货期间发起定额协商赔偿 -> 商家还价 COUNTER_OFFERED -> 超期未确认
            ClearanceLot lot = createTakeAllChairLot(f);
            TradeOrder expressOrder = f.order(lot.id(), 1);
            String expressLineId = expressOrder.lines().get(0).lineId();
            f.paid(expressOrder);
            Instant expressShippedAt = f.time.instant();
            Shipment expressShipment = f.ship(expressOrder, 1);

            var expressCase = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            expressOrder.id(),
                            "REFUND_ONLY",
                            null,
                            false,
                            "在途协商折价1000元",
                            List.of(f.proof(BUYER, "AFTERSALES").id()),
                            null,
                            null,
                            AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                            Map.of(expressLineId, 100_000L),
                            null));
            var countered = f.after.review(
                    SELLER,
                    f.key(),
                    new AfterSalesReviewRequestDTO(
                            expressCase.id(), true, "还价600元", null, true, Map.of(expressLineId, 60_000L)));
            assertEquals(AfterSalesState.COUNTER_OFFERED, countered.stateEnum());
            assertEquals(100_000L, f.get(TradeOrder.class, expressOrder.id()).refundBudget().held());

            // 截止时间前 1ns：不触发超期关闭
            f.time.value = countered.reviewDeadline().minusNanos(1);
            assertFalse(countered.windowExpired(f.time.instant()));
            f.jobs.expire();
            assertEquals(AfterSalesState.COUNTER_OFFERED, f.get(AfterSalesCase.class, countered.id()).stateEnum());
            assertEquals(100_000L, f.get(TradeOrder.class, expressOrder.id()).refundBudget().held());

            // 到达截止时间：confirmCounter 接受/拒绝均必须被 DISPUTE_WINDOW_EXPIRED 拦截
            f.time.value = countered.reviewDeadline();
            assertTrue(countered.windowExpired(f.time.instant()));
            assertBizError(
                    "DISPUTE_WINDOW_EXPIRED",
                    () -> f.after.confirmCounter(
                            BUYER,
                            f.key(),
                            new AfterSalesCounterConfirmRequestDTO(countered.id(), true, "超期尝试接受")));
            assertBizError(
                    "DISPUTE_WINDOW_EXPIRED",
                    () -> f.after.confirmCounter(
                            BUYER,
                            f.key(),
                            new AfterSalesCounterConfirmRequestDTO(countered.id(), false, "超期尝试拒绝")));

            // 推进至快递 15 天自动签收窗口之后运行 expire()：COUNTER_OFFERED 关闭释放预算，并解阻快递自动签收完成订单
            f.time.value = expressShippedAt.plus(Duration.ofDays(16));
            f.jobs.expire();

            var closedCase = f.get(AfterSalesCase.class, countered.id());
            assertEquals(AfterSalesState.CLOSED, closedCase.stateEnum());
            assertTrue(closedCase.counterLineAmountsCents().isEmpty());
            var lastEntry = closedCase.timeline().get(closedCase.timeline().size() - 1);
            assertEquals(AfterSalesActorRole.SYSTEM.name(), lastEntry.actorRole());
            assertEquals(AfterSalesTimelineAction.APPEAL_TIMEOUT_CLOSED.name(), lastEntry.action());
            assertEquals(AfterSalesState.CLOSED.name(), lastEntry.targetState());
            assertTrue(AfterSalesCase.TIMELINE_ACTIONS.contains(lastEntry.action()));

            var updatedExpressOrder = f.get(TradeOrder.class, expressOrder.id());
            assertEquals(0L, updatedExpressOrder.refundBudget().held());
            assertEquals(TradeOrderState.COMPLETED, updatedExpressOrder.stateEnum());
            assertEquals(ShipmentState.RECEIVED, f.get(Shipment.class, expressShipment.id()).stateEnum());

            long closedEventCount = ((MemoryUnitOfWork) f.db).allInboxEntries().stream()
                    .filter(evt -> SELLER.userId().equals(evt.ownerId())
                            && OutboxEventType.AFTER_SALES_CLOSED.eventCode().equals(evt.eventType())
                            && countered.id().equals(evt.targetId()))
                    .count();
            assertEquals(1L, closedEventCount);

            // 重复运行 expire() 严格幂等
            f.time.add(3600);
            f.jobs.expire();
            assertEquals(closedCase, f.get(AfterSalesCase.class, countered.id()));

            // 2. 自提单：READY 待自提超期且存在已超期 COUNTER_OFFERED -> expire() 关闭售后并解阻自提超期取消
            var pkOffer = f.listings.wholesale(
                    SELLER,
                    f.key(),
                    new Commands.WholesaleCreate(
                            f.merchant.id(),
                            "spu-pk-659",
                            "sku-pk-659",
                            "自提测试料箱",
                            "GENERAL",
                            "件",
                            1,
                            1,
                            List.of(new WholesaleOffer.Tier(1, 50_000L)),
                            "",
                            Set.of(DeliveryMethod.PICKUP, DeliveryMethod.SHIP),
                            0,
                            "自提测试",
                            List.of(f.proof(SELLER, "PRODUCT").id()),
                            20));
            f.listings.reviewListing(
                    REVIEWER, f.key(), new ListingReviewRequestDTO(pkOffer.id(), pkOffer.version(), true, "通过"));
            var pkOrder = f.checkout.place(
                    BUYER, f.key(), Commands.PlaceOrder.fromQuote(f.previewPickup(pkOffer.id(), 2)));
            String pkLineId = pkOrder.lines().get(0).lineId();
            f.paid(pkOrder);
            var pkShip = f.fulfill.ship(
                    SELLER,
                    f.key(),
                    new ShipRequestDTO(
                            pkOrder.id(),
                            Map.of(pkLineId, 2),
                            "",
                            "",
                            "一号仓",
                            f.time.instant().plus(Duration.ofDays(3))));
            var pkCase = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            pkOrder.id(),
                            "REFUND_ONLY",
                            null,
                            false,
                            "自提备货协商折价500元",
                            List.of(f.proof(BUYER, "AFTERSALES").id()),
                            null,
                            null,
                            AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                            Map.of(pkLineId, 50_000L),
                            null));
            var pkCountered = f.after.review(
                    SELLER,
                    f.key(),
                    new AfterSalesReviewRequestDTO(
                            pkCase.id(), true, "还价300元", null, true, Map.of(pkLineId, 30_000L)));
            f.time.value = pkCountered.reviewDeadline().plus(Duration.ofDays(1));
            f.jobs.expire();

            assertEquals(AfterSalesState.CLOSED, f.get(AfterSalesCase.class, pkCountered.id()).stateEnum());
            assertEquals(0L, f.get(TradeOrder.class, pkOrder.id()).refundBudget().held());
            assertEquals(ShipmentState.CANCELLED, f.get(Shipment.class, pkShip.id()).stateEnum());
        }
    }

    @Test
    void fullyCompensatedLineClampsAfterSalesPoolsToZeroWhileSiblingLineRemainsAvailable() {
        try (var f = new MarketTestWorld()) {
            var offerA = f.offer(1, 1, 20);
            var offerB = f.listings.wholesale(
                    SELLER,
                    f.key(),
                    new Commands.WholesaleCreate(
                            f.merchant.id(),
                            "spu-664-b",
                            "sku-664-b",
                            "对照商品B",
                            "GENERAL",
                            "件",
                            1,
                            1,
                            List.of(new WholesaleOffer.Tier(1, 30_000L)),
                            "",
                            Set.of(DeliveryMethod.SHIP),
                            0,
                            "说明B",
                            List.of(f.proof(SELLER, "PRODUCT").id()),
                            20));
            f.listings.reviewListing(
                    REVIEWER, f.key(), new ListingReviewRequestDTO(offerB.id(), offerB.version(), true, "通过"));

            var quote = f.checkout.preview(
                    BUYER,
                    f.key(),
                    new Commands.Preview(
                            List.of(
                                    new Commands.Selection(offerA.id(), 4, ""),
                                    new Commands.Selection(offerB.id(), 6, "")),
                            MarketTestWorld.delivery("SHIP")));
            var order = f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(quote));
            f.paid(order);
            OrderLine lineA = order.lines().stream()
                    .filter(l -> l.listingId().equals(offerA.id()))
                    .findFirst()
                    .orElseThrow();
            OrderLine lineB = order.lines().stream()
                    .filter(l -> l.listingId().equals(offerB.id()))
                    .findFirst()
                    .orElseThrow();

            // 发货并签收两行（SKU-A 4件, SKU-B 6件）
            var ship = f.fulfill.ship(
                    SELLER,
                    f.key(),
                    new ShipRequestDTO(
                            order.id(),
                            Map.of(lineA.lineId(), 4, lineB.lineId(), 6),
                            "顺丰速运",
                            "SF-664-01",
                            "",
                            null));
            f.fulfill.receive(
                    BUYER,
                    f.key(),
                    new ReceiveRequestDTO(ship.id(), Map.of(lineA.lineId(), 4, lineB.lineId(), 6)));

            // 对 SKU-A 发起 100% 定额折价赔偿并完成退款（paidCents == goodsCents, paidQty == 0）
            var compCase = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            order.id(),
                            "REFUND_ONLY",
                            null,
                            false,
                            "SKU-A 100% 定额赔偿",
                            List.of(f.proof(BUYER, "AFTERSALES").id()),
                            null,
                            null,
                            AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                            Map.of(lineA.lineId(), lineA.goodsCents()),
                            null));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(compCase.id(), true, "同意全额赔付"));
            RefundOrder compRefund = f.after.requestRefund(
                    SELLER, f.key(), new AfterSalesIdRequestDTO(compCase.id()));
            f.after.confirmRefund(
                    FINANCE_CHECKER,
                    f.key(),
                    new RefundConfirmRequestDTO(compRefund.id(), "REF-664-A", lineA.goodsCents()));

            TradeOrder afterComp = f.get(TradeOrder.class, order.id());
            assertEquals(lineA.goodsCents(), afterComp.refundBudget().paidCents().getOrDefault(lineA.lineId(), 0L));
            assertEquals(0, afterComp.refundBudget().paidQty().getOrDefault(lineA.lineId(), 0));

            // 校验 RefundTargetPolicy.availability：SKU-A 全部可退池归 0，SKU-B 仍可退 6 件
            var pools = RefundTargetPolicy.availability(afterComp, List.of(), Map.of());
            var poolA = pools.lines().get(lineA.lineId());
            assertEquals(0, poolA.wholeRemaining());
            assertEquals(0, poolA.postReceiptAvailable());
            assertEquals(0, poolA.unshippedAvailable());
            assertEquals(0, poolA.preReceiptAutoAvailable());
            assertTrue(poolA.inTransitByShipment().isEmpty());
            assertFalse(poolA.requiresPoolSelection());
            assertFalse(poolA.requiresShipmentSelection());

            var poolB = pools.lines().get(lineB.lineId());
            assertEquals(6, poolB.wholeRemaining());
            assertEquals(6, poolB.postReceiptAvailable());

            // 后端兜底：直调按数量退款 SKU-A 仍报 REFUND_AMOUNT_EXCEEDED，仅退 SKU-B 可成功
            assertBizError(
                    "REFUND_AMOUNT_EXCEEDED",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    order.id(),
                                    "RETURN_REFUND",
                                    Map.of(lineA.lineId(), 1),
                                    false,
                                    "重复按量退已全额赔付行",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()))));
            var validB = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            order.id(),
                            "RETURN_REFUND",
                            Map.of(lineB.lineId(), 2),
                            false,
                            "正常退货SKU-B",
                            List.of(f.proof(BUYER, "AFTERSALES").id())));
            assertEquals(Map.of(lineB.lineId(), 2), validB.allocation().quantities());
        }
    }

    @Test
    void damagedAssetClaimsValidatedAgainstClearanceSceneInventoryAndRequestedTotal() {
        try (var f = new MarketTestWorld()) {
            // 1. 普通批发订单：拒绝 PARTIAL_ASSET_RETURN 和携带 assetClaims 的协商赔偿
            var wsOffer = f.offer(1, 1, 20);
            var wsOrder = f.order(wsOffer.id(), 4);
            String wsLineId = wsOrder.lines().get(0).lineId();
            f.paid(wsOrder);
            var wsShip = f.ship(wsOrder, 4);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(wsShip.id(), Map.of(wsLineId, 4)));

            assertBizError(
                    "INVALID_RESOLUTION_MODE",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    wsOrder.id(),
                                    "RETURN_REFUND",
                                    null,
                                    false,
                                    "批发单伪造部分子资产退回",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.PARTIAL_ASSET_RETURN.name(),
                                    Map.of(wsLineId, 1_000L),
                                    List.of(new DamagedAssetClaimDTO("FAKE-1", 1, 1_000L)))));
            assertBizError(
                    "INVALID_ASSET_CLAIMS",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    wsOrder.id(),
                                    "REFUND_ONLY",
                                    null,
                                    false,
                                    "批发单伪造子资产索赔明细",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                                    Map.of(wsLineId, 1_000L),
                                    List.of(new DamagedAssetClaimDTO("FAKE-1", 1, 1_000L)))));

            // 2. 清仓订单（CHAIR-A × 100）：交叉校验资产编号、数量上限、重复汇总与金额合计
            ClearanceLot lot = createTakeAllChairLot(f);
            TradeOrder clOrder = f.order(lot.id(), 1);
            String clLineId = clOrder.lines().get(0).lineId();
            f.paid(clOrder);
            var clShip = f.ship(clOrder, 1);
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(clShip.id(), Map.of(clLineId, 1)));

            // 2a. 不存在的 assetRef
            assertBizError(
                    "INVALID_ASSET_CLAIMS",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    clOrder.id(),
                                    "REFUND_ONLY",
                                    null,
                                    false,
                                    "不存在资产编号",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                                    Map.of(clLineId, 10_000L),
                                    List.of(new DamagedAssetClaimDTO("NON-EXISTENT-ASSET-999", 1, 10_000L)))));

            // 2b. 单条受损数量超出批次总量 (101 > 100)
            assertBizError(
                    "INVALID_ASSET_CLAIMS",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    clOrder.id(),
                                    "REFUND_ONLY",
                                    null,
                                    false,
                                    "受损数量超限",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                                    Map.of(clLineId, 10_000L),
                                    List.of(new DamagedAssetClaimDTO("CHAIR-A", 101, 10_000L)))));

            // 2c. 重复 assetRef 累计数量超出总量 (60 + 50 > 100)
            assertBizError(
                    "INVALID_ASSET_CLAIMS",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    clOrder.id(),
                                    "REFUND_ONLY",
                                    null,
                                    false,
                                    "重复资产累计超限",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                                    Map.of(clLineId, 10_000L),
                                    List.of(
                                            new DamagedAssetClaimDTO("CHAIR-A", 60, 5_000L),
                                            new DamagedAssetClaimDTO("CHAIR-A", 50, 5_000L)))));

            // 2d. 金额合计与行申请赔偿额不一致 (1 != 10_000)
            assertBizError(
                    "INVALID_ASSET_CLAIMS",
                    () -> f.after.open(
                            BUYER,
                            f.key(),
                            new AfterSalesOpenRequestDTO(
                                    clOrder.id(),
                                    "REFUND_ONLY",
                                    null,
                                    false,
                                    "金额合计不一致",
                                    List.of(f.proof(BUYER, "AFTERSALES").id()),
                                    null,
                                    null,
                                    AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                                    Map.of(clLineId, 10_000L),
                                    List.of(new DamagedAssetClaimDTO("CHAIR-A", 5, 1L)))));

            // 2e. 合法明细（资产存在、汇总数量 <= 100、金额合计 == 行申请额）放行
            var validClaimCase = f.after.open(
                    BUYER,
                    f.key(),
                    new AfterSalesOpenRequestDTO(
                            clOrder.id(),
                            "REFUND_ONLY",
                            null,
                            false,
                            "合法清仓子资产索赔",
                            List.of(f.proof(BUYER, "AFTERSALES").id()),
                            null,
                            null,
                            AfterSalesResolutionMode.NEGOTIATED_COMPENSATION.name(),
                            Map.of(clLineId, 10_000L),
                            List.of(
                                    new DamagedAssetClaimDTO("CHAIR-A", 3, 6_000L),
                                    new DamagedAssetClaimDTO("CHAIR-A", 2, 4_000L))));
            assertEquals(2, validClaimCase.assetClaims().size());
            assertEquals(10_000L, validClaimCase.allocation().total());
        }
    }
}
