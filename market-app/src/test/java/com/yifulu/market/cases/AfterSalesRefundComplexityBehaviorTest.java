package com.yifulu.market.cases;

import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.aftersales.service.HistoricalParcelRefunds;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Wave 3 W3-03 行为锁定特征测试：
 * 1) AfterSalesCases.review 锁序（驳回先锁订单再锁售后单、同意不锁订单）、终态释放预算与新旧回执重放鉴权；
 * 2) OrderShipments.refundBalance 在 missing=0、现代 fact、遗留混合场景下的精确懒加载仓储查询次数；
 * 3) HistoricalParcelRefunds.balance 异常守卫与锚定/弹性拆解边界。
 */
class AfterSalesRefundComplexityBehaviorTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-10-01T08:00:00Z");
    private static final String TEST_SECRET = "0123456789abcdef0123456789abcdef";

    @Test
    void reviewLocksOrderBeforeCaseOnRejectReleasesBudgetOnDisputeCloseAndAuthorizesReplays() {
        var codec = new RecordJsonCodec();
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var security = new SecurityAdapter(TEST_SECRET);
        var lockOrder = new ArrayList<String>();

        try (var memory = new MemoryUnitOfWork()) {
            UnitOfWork instrumented = recordingLockUnitOfWork(memory, lockOrder);
            var support = new CaseSupport(instrumented, codec, security, clock, Settings.local());
            var afterSales = new AfterSalesCases(support, TransactionalPaymentReservationRepository::new);

            Actor buyer = new Actor("buyer-r1");
            Actor seller = new Actor("seller-r1");
            Actor supportA = new Actor("support-r1");
            Actor supportB = new Actor("support-r2");
            String merchantId = "mch-r1";

            memory.transact(tx -> {
                tx.save(new UserAccount(buyer.userId(), 0, "buyer_r1", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(seller.userId(), 0, "seller_r1", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(supportA.userId(), 0, "support_r1", "h", "", Set.of(), true), -1);
                tx.save(new UserAccount(supportB.userId(), 0, "support_r2", "h", "", Set.of(), true), -1);
                tx.save(new Merchant(merchantId, 0, seller.userId(), "测试商户", "QUAL-R1",
                        Set.of("GENERAL"), Map.of(), "ACTIVE", "", "payee-r1", true, SellerType.SELF_OPERATED), -1);
                tx.save(new RoleDefinition("role-mch", 0, "MERCHANT", merchantId, "MCH_AFTERSALES", "商家售后",
                        Set.of(PermissionCatalog.MERCHANT_AFTERSALES_REVIEW), true), -1);
                tx.save(new RoleDefinition("role-plat", 0, "PLATFORM", "", "PLAT_AFTERSALES", "平台仲裁",
                        Set.of(PermissionCatalog.PLATFORM_AFTERSALES_DECIDE), true), -1);
                tx.save(new RoleBinding("rb-seller", 0, seller.userId(), "MERCHANT", merchantId, "role-mch", true), -1);
                tx.save(new RoleBinding("rb-sup-a", 0, supportA.userId(), "PLATFORM", "", "role-plat", true), -1);
                tx.save(new RoleBinding("rb-sup-b", 0, supportB.userId(), "PLATFORM", "", "role-plat", true), -1);
                return null;
            });

            // 案例 1：商家同意仅退款 -> 只锁 AfterSalesCase，不得锁 TradeOrder
            OrderLine line = sampleLine("line-r1", 2, 20000L);
            TradeOrder order1 = createPaidOrderWithHeldCase(
                    memory, "ord-r1", "as-r1", buyer.userId(), merchantId, line, 1);
            lockOrder.clear();
            AfterSalesCase approved = afterSales.review(
                    seller, "key-approve-1", new ScalarRequests.AfterSalesReview("as-r1", true, "同意退款"));
            assertEquals(AfterSalesState.APPROVED, approved.stateEnum());
            assertEquals(List.of("AfterSalesCase:as-r1"), lockOrder);
            assertEquals(AfterSalesCase.ACTION_MERCHANT_APPROVED,
                    approved.timeline().get(approved.timeline().size() - 1).action());
            assertEquals(10000L, memory.readOnly(tx -> tx.get(TradeOrder.class, order1.id())).refundBudget().held());

            // 案例 2：商家驳回 -> 必须先锁 TradeOrder 再锁 AfterSalesCase，且未进入 CLOSED 不释放预算
            TradeOrder order2 = createPaidOrderWithHeldCase(
                    memory, "ord-r2", "as-r2", buyer.userId(), merchantId, line, 1);
            lockOrder.clear();
            AfterSalesCase rejected = afterSales.review(
                    seller, "key-reject-2", new ScalarRequests.AfterSalesReview("as-r2", false, "无质量问题"));
            assertEquals(AfterSalesState.REJECTED, rejected.stateEnum());
            assertEquals(List.of("TradeOrder:ord-r2", "AfterSalesCase:as-r2"), lockOrder);
            assertEquals(AfterSalesCase.ACTION_MERCHANT_REJECTED,
                    rejected.timeline().get(rejected.timeline().size() - 1).action());
            assertEquals(10000L, memory.readOnly(tx -> tx.get(TradeOrder.class, order2.id())).refundBudget().held());

            // 买家申诉 -> 平台仲裁驳回进入 CLOSED：严格先锁 TradeOrder 再锁 AfterSalesCase，并立即释放预算
            afterSales.dispute(buyer, "key-dispute-2", new ScalarRequests.AfterSalesDispute("as-r2", "申请平台仲裁"));
            lockOrder.clear();
            String arbKey = "key-arb-reject-2";
            var arbCmd = new ScalarRequests.AfterSalesReview("as-r2", false, "维持商家意见");
            AfterSalesCase closed = afterSales.review(supportA, arbKey, arbCmd);
            assertEquals(AfterSalesState.CLOSED, closed.stateEnum());
            assertEquals(List.of("TradeOrder:ord-r2", "AfterSalesCase:as-r2"), lockOrder);
            assertEquals(AfterSalesCase.ACTION_PLATFORM_ARBITRATED_REJECT,
                    closed.timeline().get(closed.timeline().size() - 1).action());
            assertEquals(0L, memory.readOnly(tx -> tx.get(TradeOrder.class, order2.id())).refundBudget().held());
            List<String> outboxTypes = memory.readOnly(tx -> tx.query(OutboxEvent.class, Repository.Query.all()))
                    .stream()
                    .filter(e -> "as-r2".equals(e.aggregateId()))
                    .map(OutboxEvent::eventType)
                    .toList();
            assertTrue(outboxTypes.contains(OutboxEventType.AFTER_SALES_REJECTED.eventCode()));
            assertTrue(outboxTypes.contains(OutboxEventType.AFTER_SALES_CLOSED.eventCode()));

            // 现代时间线回执重放：原审核人可重放；若回执记录的审核人与当前调用人不匹配必须拒 FORBIDDEN
            AfterSalesCase replayed = afterSales.review(supportA, arbKey, arbCmd);
            assertEquals(closed, replayed);
            String forgedKey = "key-arb-forged-actor";
            saveLegacyReceipt(memory, support, codec, supportB, forgedKey, arbCmd, closed);
            BusinessException wrongActorReplay = assertThrows(BusinessException.class,
                    () -> afterSales.review(supportB, forgedKey, arbCmd));
            assertEquals("FORBIDDEN", wrongActorReplay.code());

            // 历史无时间线回执（pre-timeline receipt）重放鉴权：
            // version=1 仅允许商家审核员；version=3 仅允许平台仲裁员；非法偶数 version=2 拒绝
            verifyLegacyPreTimelineReceiptReplay(memory, support, codec, afterSales, seller, supportA, merchantId);
        }
    }

    @Test
    void refundBalancePreservesExactLazyRepositoryQueryCountsAcrossZeroModernAndLegacyCases() {
        var codec = new RecordJsonCodec();
        String buyerId = "buyer-q1";
        String merchantId = "mch-q1";
        String orderId = "ord-q1";
        String lineId = "line-q1";
        OrderLine line = sampleLine(lineId, 4, 40000L);

        try (var memory = new MemoryUnitOfWork()) {
            // 场景 A：missing == 0 -> 零仓储查询
            var zeroOrder = buildOrderWithTransitRefunded(orderId, buyerId, merchantId, line, 1);
            var bookedShipment = buildShipment("shp-zero", buyerId, merchantId, orderId, lineId, 4, Map.of(lineId, 1));
            var countsA = new HashMap<String, Integer>();
            TransitRefundBalance balA = memory.readOnly(tx -> OrderShipments.refundBalance(
                    countingReadRepository(tx, countsA), codec, zeroOrder, List.of(bookedShipment), lineId));
            assertEquals(0, balA.unassigned());
            assertTrue(countsA.isEmpty(), "missing<=0 时不应触发任何仓储查询，实际: " + countsA);

            // 场景 B：现代 parcelRefundFact 案件 -> 仅 1 次 query(AfterSalesCase)，零 ReviewRecord/RefundOrder/OutboxEvent
            var modernOrder = buildOrderWithTransitRefunded("ord-mod", buyerId, merchantId, line, 1);
            var modernShip = buildShipment("shp-mod-1", buyerId, merchantId, "ord-mod", lineId, 4, Map.of());
            var modernFact = new AfterSalesCase.ParcelRefundFact(
                    FIXED_NOW, Map.of(lineId, 1), Map.of(lineId, Set.of("shp-mod-1")), Set.of(), Map.of());
            var modernCase = buildRefundedCase(
                    "as-mod-1", buyerId, merchantId, "ord-mod", lineId, 1, null, modernFact);
            memory.transact(tx -> {
                tx.save(modernCase, -1);
                return null;
            });
            var countsB = new HashMap<String, Integer>();
            TransitRefundBalance balB = memory.readOnly(tx -> OrderShipments.refundBalance(
                    countingReadRepository(tx, countsB), codec, modernOrder, List.of(modernShip), lineId));
            assertFalse(balB.unknown());
            assertEquals(1, balB.unassigned());
            assertEquals(Map.of("as-mod-1", Map.of("shp-mod-1", 1)), balB.proven());
            assertEquals(Map.of("query:AfterSalesCase", 1), countsB);

            // 场景 C：2 笔历史无 fact/无 target 混合案件 ->
            // query(AfterSalesCase)=1, query(ReviewRecord)=1(复用缓存), find(RefundOrder)=2(每案1次), query(OutboxEvent)=1(复用缓存)
            var legacyOrder = buildOrderWithTransitRefunded("ord-leg", buyerId, merchantId, line, 2);
            var legacyShip1 = buildShipment("shp-leg-1", buyerId, merchantId, "ord-leg", lineId, 2, Map.of());
            var legacyShip2 = buildShipment("shp-leg-2", buyerId, merchantId, "ord-leg", lineId, 2, Map.of());
            var legacyCase1 = buildRefundedCase("as-leg-1", buyerId, merchantId, "ord-leg", lineId, 1, null, null);
            var legacyCase2 = buildRefundedCase("as-leg-2", buyerId, merchantId, "ord-leg", lineId, 1, null, null);
            memory.transact(tx -> {
                tx.save(legacyCase1, -1);
                tx.save(legacyCase2, -1);
                tx.save(new RefundOrder("refund_as-leg-1", 0, buyerId, merchantId, "ord-leg", "pay_ord-leg",
                        "as-leg-1", 10000L, "SUCCEEDED", "ext-1", FIXED_NOW.plusSeconds(60), "req", "app",
                        FIXED_NOW.plusSeconds(60), FIXED_NOW.plusSeconds(60), "WECHAT", "SUCCESS"), -1);
                tx.save(new RefundOrder("refund_as-leg-2", 0, buyerId, merchantId, "ord-leg", "pay_ord-leg",
                        "as-leg-2", 10000L, "SUCCEEDED", "ext-2", FIXED_NOW.plusSeconds(120), "req", "app",
                        FIXED_NOW.plusSeconds(120), FIXED_NOW.plusSeconds(120), "WECHAT", "SUCCESS"), -1);
                tx.save(new OutboxEvent("evt-shp-1", 0, merchantId, OutboxEventType.GOODS_SHIPPED.eventCode(),
                        Aggregate.typeCode(Shipment.class), "shp-leg-1", 0, "seller",
                        FIXED_NOW.minusSeconds(120), Map.of("ownerId", buyerId), "SENT", 0, FIXED_NOW), -1);
                tx.save(new OutboxEvent("evt-shp-2", 0, merchantId, OutboxEventType.GOODS_SHIPPED.eventCode(),
                        Aggregate.typeCode(Shipment.class), "shp-leg-2", 0, "seller",
                        FIXED_NOW.minusSeconds(60), Map.of("ownerId", buyerId), "SENT", 0, FIXED_NOW), -1);
                return null;
            });
            var countsC = new HashMap<String, Integer>();
            TransitRefundBalance balC = memory.readOnly(tx -> OrderShipments.refundBalance(
                    countingReadRepository(tx, countsC), codec, legacyOrder, List.of(legacyShip1, legacyShip2),
                    lineId));
            assertFalse(balC.unknown());
            assertEquals(2, balC.unassigned());
            assertEquals(Map.of(
                    "query:AfterSalesCase", 1,
                    "query:ReviewRecord", 1,
                    "find:RefundOrder", 2,
                    "query:OutboxEvent", 1), countsC);
        }
    }

    @Test
    void historicalParcelRefundsBalanceGuardsInconsistentInputsAndSplitsAnchoredBookings() {
        // 1) reviewed 超过总件数 (demand < 0) -> unknown
        var overReviewed = new HistoricalParcelRefunds.Claim(
                "as-1", 1, false, Map.of(), Set.of("p1"), Set.of("p1"), Map.of("p1", 2));
        assertTrue(HistoricalParcelRefunds.balance(1, Map.of("p1", 2), Map.of("p1", 2), List.of(overReviewed))
                .unknown());

        // 2) booked 超过剩余未复核需求 (bound > demand) -> unknown
        var overBooked = new HistoricalParcelRefunds.Claim(
                "as-2", 2, false, Map.of("p1", 2, "p2", 1), Set.of("p1", "p2"), Set.of("p1", "p2"), Map.of());
        assertTrue(HistoricalParcelRefunds.balance(2, Map.of("p1", 2, "p2", 2), Map.of(), List.of(overBooked))
                .unknown());

        // 3) otherPools < 0 (missing 超过总需求) -> unknown
        var smallClaim = new HistoricalParcelRefunds.Claim(
                "as-3", 1, false, Map.of(), Set.of("p1"), Set.of("p1"), Map.of());
        assertTrue(HistoricalParcelRefunds.balance(2, Map.of("p1", 2), Map.of(), List.of(smallClaim)).unknown());

        // 4) 边容量不足 -> unknown
        var emptyEdges = new HistoricalParcelRefunds.Claim(
                "as-4", 1, false, Map.of(), Set.of("p-missing"), Set.of(), Map.of());
        assertTrue(HistoricalParcelRefunds.balance(1, Map.of("p1", 1), Map.of(), List.of(emptyEdges)).unknown());

        // 5) 锚定包裹 + 弹性剩余拆分：p1 锚定 1 件 + 剩余 1 件可落 p1/p2
        var splitClaim = new HistoricalParcelRefunds.Claim(
                "as-5", 2, false, Map.of("p1", 1), Set.of("p1", "p2"), Set.of("p1", "p2"), Map.of());
        TransitRefundBalance balanced = HistoricalParcelRefunds.balance(
                2, Map.of("p1", 2, "p2", 1), Map.of(), List.of(splitClaim));
        assertFalse(balanced.unknown());
        assertEquals(Map.of("as-5", Map.of("p1", 2, "p2", 1)), balanced.possible());
        assertEquals(Map.of("as-5", Map.of("p1", 2, "p2", 1)), balanced.proven());
    }

    private static void verifyLegacyPreTimelineReceiptReplay(
            MemoryUnitOfWork memory,
            CommandKernel kernel,
            RecordJsonCodec codec,
            AfterSalesCases afterSales,
            Actor seller,
            Actor supportA,
            String merchantId) {
        OrderLine line = sampleLine("line-pre", 2, 20000L);
        createPaidOrderWithHeldCase(memory, "ord-pre", "as-pre", "buyer-r1", merchantId, line, 1);
        var cmd = new ScalarRequests.AfterSalesReview("as-pre", true, "旧版审核");

        // v1 APPROVED 无时间线 -> 归属商家审核员，无商家权限的平台客服不得重放
        AfterSalesCase legacyV1 = legacyNoTimelineCase("as-pre", 1L, "buyer-r1", merchantId, "ord-pre", "APPROVED");
        saveLegacyReceipt(memory, kernel, codec, seller, "legacy-review-v1-ok", cmd, legacyV1);
        assertEquals(legacyV1, afterSales.review(seller, "legacy-review-v1-ok", cmd));
        saveLegacyReceipt(memory, kernel, codec, supportA, "legacy-review-v1-deny", cmd, legacyV1);
        assertEquals("FORBIDDEN",
                assertThrows(BusinessException.class, () -> afterSales.review(supportA, "legacy-review-v1-deny", cmd))
                        .code());

        // v3 APPROVED 无时间线 -> 归属平台仲裁员，无平台仲裁权限的商家审核员不得重放
        AfterSalesCase legacyV3 = legacyNoTimelineCase("as-pre", 3L, "buyer-r1", merchantId, "ord-pre", "APPROVED");
        saveLegacyReceipt(memory, kernel, codec, supportA, "legacy-review-v3-ok", cmd, legacyV3);
        assertEquals(legacyV3, afterSales.review(supportA, "legacy-review-v3-ok", cmd));
        saveLegacyReceipt(memory, kernel, codec, seller, "legacy-review-v3-deny", cmd, legacyV3);
        assertEquals("FORBIDDEN",
                assertThrows(BusinessException.class, () -> afterSales.review(seller, "legacy-review-v3-deny", cmd))
                        .code());

        // 非法偶数版本 v2 无时间线 -> 任何审核员重放均拒 FORBIDDEN
        AfterSalesCase legacyV2 = legacyNoTimelineCase("as-pre", 2L, "buyer-r1", merchantId, "ord-pre", "APPROVED");
        saveLegacyReceipt(memory, kernel, codec, seller, "legacy-review-v2", cmd, legacyV2);
        assertEquals("FORBIDDEN",
                assertThrows(BusinessException.class, () -> afterSales.review(seller, "legacy-review-v2", cmd))
                        .code());
    }

    private static void saveLegacyReceipt(
            MemoryUnitOfWork memory,
            CommandKernel kernel,
            RecordJsonCodec codec,
            Actor actor,
            String key,
            ScalarRequests.AfterSalesReview cmd,
            AfterSalesCase snapshot) {
        ReceiptIdentity identity = kernel.receiptIdentity(actor, CommandId.AFTERSALES_REVIEW, key,
                cmd.fingerprintFields());
        var receipt = new CommandReceipt(identity.id(), 0, actor.userId(), CommandId.AFTERSALES_REVIEW.receiptAction(),
                identity.fingerprint(), Aggregate.typeCode(AfterSalesCase.class), codec.encode(snapshot), FIXED_NOW);
        memory.transact(tx -> {
            tx.save(receipt, -1);
            return null;
        });
    }

    private static AfterSalesCase legacyNoTimelineCase(
            String caseId, long version, String buyerId, String merchantId, String orderId, String state) {
        var allocation = new RefundBudget.Allocation(Map.of("line-pre", 1), Map.of("line-pre", 10000L), 0L);
        return new AfterSalesCase(caseId, version, buyerId, merchantId, orderId, AfterSalesType.REFUND_ONLY.name(),
                allocation, "旧单", List.of("ev-1"), state, "旧版审核", "", "",
                FIXED_NOW, FIXED_NOW.plusSeconds(3600), List.of(), null, false, null, Map.of(), Map.of());
    }

    private static TradeOrder createPaidOrderWithHeldCase(
            MemoryUnitOfWork memory,
            String orderId,
            String caseId,
            String buyerId,
            String merchantId,
            OrderLine line,
            int qty) {
        var reserved = RefundBudget.empty().reserve(List.of(line), Map.of(line.lineId(), qty), false, 0L);
        var order = new TradeOrder(orderId, 0, buyerId, merchantId, "WHOLESALE", List.of(line),
                line.goodsCents(), 0L, line.goodsCents(),
                new Delivery(DeliveryMethod.SHIP, "买家", "13800000001", "杭州市滨江区1号", "", "", "", ""),
                "payee-r1", "ACTIVE", "PAID", Map.of(), Map.of(), reserved.budget(),
                FIXED_NOW.minusSeconds(600), FIXED_NOW.plusSeconds(3600), SellerType.SELF_OPERATED.name());
        var after = AfterSalesCase.open(caseId, buyerId, merchantId, orderId, AfterSalesType.REFUND_ONLY,
                reserved.allocation(), "破损", List.of("ev-1"), null, FIXED_NOW, FIXED_NOW.plusSeconds(86400));
        memory.transact(tx -> {
            tx.save(order, -1);
            tx.save(after, -1);
            return null;
        });
        return order;
    }

    private static TradeOrder buildOrderWithTransitRefunded(
            String orderId, String buyerId, String merchantId, OrderLine line, int inTransitQty) {
        long paidCents = (line.goodsCents() / line.quantity()) * inTransitQty;
        var budget = new RefundBudget(
                Map.of(), Map.of(line.lineId(), inTransitQty), Map.of(), Map.of(line.lineId(), paidCents),
                0L, 0L, Map.of(), Map.of(line.lineId(), inTransitQty), Map.of());
        return new TradeOrder(orderId, 0, buyerId, merchantId, "WHOLESALE", List.of(line),
                line.goodsCents(), 0L, line.goodsCents(),
                new Delivery(DeliveryMethod.SHIP, "买家", "13800000001", "杭州市滨江区1号", "", "", "", ""),
                "payee-q1", "ACTIVE", "PAID", Map.of(line.lineId(), line.quantity()), Map.of(), budget,
                FIXED_NOW.minusSeconds(600), FIXED_NOW.plusSeconds(3600), SellerType.SELF_OPERATED.name());
    }

    private static Shipment buildShipment(
            String id,
            String buyerId,
            String merchantId,
            String orderId,
            String lineId,
            int shippedQty,
            Map<String, Integer> inTransitRefunded) {
        return new Shipment(id, 0, buyerId, merchantId, orderId, DeliveryMethod.SHIP,
                Map.of(lineId, shippedQty), Map.of(), "顺丰", "TRK-" + id, "", null, "", "SHIPPED",
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", "OPS_MANUAL", "", "", 0, "", "",
                inTransitRefunded, Set.of());
    }

    private static AfterSalesCase buildRefundedCase(
            String id,
            String buyerId,
            String merchantId,
            String orderId,
            String lineId,
            int qty,
            AfterSalesCase.RefundTarget target,
            AfterSalesCase.ParcelRefundFact fact) {
        var allocation = new RefundBudget.Allocation(Map.of(lineId, qty), Map.of(lineId, qty * 10000L), 0L);
        return new AfterSalesCase(id, 0, buyerId, merchantId, orderId, AfterSalesType.REFUND_ONLY.name(),
                allocation, "在途退款", List.of("ev-1"), AfterSalesState.REFUNDED.name(), "已退", "", "",
                FIXED_NOW.minusSeconds(300), FIXED_NOW.plusSeconds(3600), List.of(),
                target, false, fact, Map.of(), Map.of());
    }

    private static OrderLine sampleLine(String lineId, int qty, long goodsCents) {
        return new OrderLine(lineId, "lst-" + lineId, "stk-" + lineId, 0L, "测试商品", qty, goodsCents,
                "TIER_1", "{}", "", FulfillmentMode.COMPANY_WAREHOUSE, "", "", 0L);
    }

    private static UnitOfWork recordingLockUnitOfWork(UnitOfWork delegate, List<String> lockOrder) {
        return new UnitOfWork() {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                return delegate.transact(tx -> work.apply(recordingLockRepository(tx, lockOrder)));
            }

            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return delegate.readOnly(work);
            }
        };
    }

    private static Repository recordingLockRepository(Repository delegate, List<String> lockOrder) {
        return (Repository) Proxy.newProxyInstance(
                Repository.class.getClassLoader(),
                new Class<?>[]{Repository.class},
                (proxy, method, args) -> {
                    String name = method.getName();
                    if (("getForUpdate".equals(name) || "findForUpdate".equals(name))
                            && args != null && args.length == 2 && args[0] instanceof Class<?> type) {
                        lockOrder.add(type.getSimpleName() + ":" + args[1]);
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }

    private static ReadRepository countingReadRepository(ReadRepository delegate, Map<String, Integer> counts) {
        return (ReadRepository) Proxy.newProxyInstance(
                ReadRepository.class.getClassLoader(),
                new Class<?>[]{ReadRepository.class},
                (proxy, method, args) -> {
                    String name = method.getName();
                    if (("query".equals(name) || "find".equals(name) || "get".equals(name))
                            && args != null && args.length >= 1 && args[0] instanceof Class<?> type) {
                        counts.merge(name + ":" + type.getSimpleName(), 1, Integer::sum);
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }
}
