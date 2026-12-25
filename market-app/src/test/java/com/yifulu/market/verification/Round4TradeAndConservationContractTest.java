package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnGoodsRequestDTO;
import com.yifulu.market.api.dto.aftersales.ReturnInspectRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.identity.UserStatusChangeRequestDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import com.yifulu.market.api.dto.merchant.MemberChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierStateChangeRequestDTO;
import com.yifulu.market.api.dto.payment.LatePaymentRefundRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import static com.yifulu.market.verification.MarketTestWorld.ADMIN;
import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE_CHECKER;
import static com.yifulu.market.verification.MarketTestWorld.OTHER;
import static com.yifulu.market.verification.MarketTestWorld.REVIEWER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static com.yifulu.market.verification.MarketTestWorld.delivery;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.infrastructure.mybatis.payment.MyBatisPaymentOrderRelationalRepository;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * 不可整除退款尾差守恒、历史快照升版、RBAC 停用解绑与离职封锁、
 * 多批次锁序及库存预占守恒契约测试（沉淀自原 Round4TradeAuthVerification 与 PaymentReservationVerification）。
 */
class Round4TradeAndConservationContractTest {

    private static void assertBizError(String expectedCode, Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expectedCode, ex.code());
    }

    private static CatalogUnitOfWork trackingUow(CatalogUnitOfWork delegate, List<List<String>> txLocks) {
        return new MemoryUnitOfWork.DelegatingUnitOfWork(delegate) {
            @Override
            public <T> T transact(Function<Repository, T> work) {
                var locks = new ArrayList<String>();
                txLocks.add(locks);
                return delegate.transact(tx -> {
                    Repository proxy = (Repository) java.lang.reflect.Proxy.newProxyInstance(
                            Repository.class.getClassLoader(),
                            new Class<?>[]{Repository.class},
                            (p, method, args) -> {
                                if (("findForUpdate".equals(method.getName())
                                        || "getForUpdate".equals(method.getName()))
                                        && args != null && args.length == 2 && args[0] instanceof Class<?> type) {
                                    locks.add(type.getSimpleName() + ":" + args[1]);
                                }
                                try {
                                    return method.invoke(tx, args);
                                } catch (java.lang.reflect.InvocationTargetException ex) {
                                    throw ex.getTargetException();
                                }
                            });
                    return work.apply(proxy);
                });
            }
        };
    }

    @Test
    void paymentReservationDeadlineBoundaryLateReversalAndSecondLineRollback() {
        try (var f = new MarketTestWorld()) {
            // 1) Exact deadline vs deadline+1ns late payment reversal
            var offer = f.offer(1, 1, 5);
            var onTime = f.order(offer.id(), 2);
            var late = f.order(offer.id(), 2);
            var first = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(onTime.id(), "TEST"));
            var second = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(late.id(), "TEST"));
            f.pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(onTime.id()));
            f.pay.cancel(BUYER, f.key(), new OrderIdRequestDTO(late.id()));

            f.time.value = onTime.expiresAt();
            var timelyFact = new TestPaymentRequestDTO(first.id(), first.amountCents(), first.payeeRef(), f.key());
            f.pay.testConfirm(FINANCE, f.key(), timelyFact);
            f.pay.testConfirm(FINANCE, f.key(), timelyFact);
            assertEquals("CONFIRMED", f.get(StockReservation.class, onTime.id()).state());
            assertEquals("PAID", f.get(TradeOrder.class, onTime.id()).paymentState());

            f.time.value = late.expiresAt().plusNanos(1);
            var lateFact = new TestPaymentRequestDTO(second.id(), second.amountCents(), second.payeeRef(),
                    f.key());
            f.pay.testConfirm(FINANCE, f.key(), lateFact);
            assertEquals("PAYMENT_EXCEPTION", f.get(TradeOrder.class, late.id()).state());
            assertEquals("RELEASED", f.get(StockReservation.class, late.id()).state());

            var refund = f.after.resolveLatePayment(FINANCE, f.key(),
                    new LatePaymentRefundRequestDTO(late.id(), "late"));
            var confirm = new RefundConfirmRequestDTO(refund.id(), f.key(), refund.amountCents());
            f.after.confirmRefund(FINANCE_CHECKER, f.key(), confirm);
            f.after.confirmRefund(FINANCE_CHECKER, f.key(), confirm);
            assertEquals(late.totalCents(), f.get(PaymentOrder.class, second.id()).refundedCents());
            var finalStock = f.get(InventoryItem.class, offer.id());
            assertEquals(0, finalStock.reserved());
            assertEquals(2, finalStock.sold());
            assertEquals(3, finalStock.available());
        }

        try (var f = new MarketTestWorld()) {
            // 2) Second line reservation mismatch rolls back first line, order, payment, and provider claim
            var first = f.offer(1, 1, 5);
            var second = f.offer(1, 1, 5);
            var quote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                    new Commands.Selection(first.id(), 2, ""), new Commands.Selection(second.id(), 2, "")),
                    delivery("SHIP")));
            var order = f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(quote));
            var payment = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "TEST"));
            var ids = order.lines().stream().map(OrderLine::stockId).sorted().toList();
            var firstBefore = f.get(InventoryItem.class, ids.get(0));
            f.db.transact(tx -> {
                var stock = tx.getForUpdate(InventoryItem.class, ids.get(1));
                tx.save(stock.release(2), stock.version());
                return null;
            });
            String key = f.key();
            var fact = new TestPaymentRequestDTO(payment.id(), payment.amountCents(), payment.payeeRef(), f.key());
            assertBizError("RESERVATION_MISMATCH", () -> f.pay.testConfirm(FINANCE, key, fact));
            assertEquals(firstBefore, f.get(InventoryItem.class, ids.get(0)));
            assertEquals(payment, f.get(PaymentOrder.class, payment.id()));
            assertEquals(order, f.get(TradeOrder.class, order.id()));
            assertEquals("RESERVED", f.get(StockReservation.class, order.id()).state());
            var claimKey = MyBatisPaymentOrderRelationalRepository.computeProviderClaimKey(
                    payment.channelEnum(), payment.payeeRef(), fact.providerTradeNo());
            assertTrue(f.db.readOnly(tx -> tx.findPaymentOrderIdByProviderClaimKey(claimKey)).isEmpty());

            f.db.transact(tx -> {
                var stock = tx.getForUpdate(InventoryItem.class, ids.get(1));
                tx.save(stock.reserve(2), stock.version());
                return null;
            });
            f.pay.testConfirm(FINANCE, key, fact);
            f.pay.testConfirm(FINANCE, key, fact);
            for (var id : ids) {
                var stock = f.get(InventoryItem.class, id);
                assertEquals(0, stock.reserved());
                assertEquals(3, stock.available());
                assertEquals(2, stock.sold());
            }
        }
    }

    @Test
    void nonDivisibleRefundRoundingDustMutexAndLegacySnapshotUpcast() {
        // Domain-level RefundBudget rounding dust conservation & mutex
        var nonDivLines = List.of(new OrderLine("l1", "lst1", "stk1", 0, "清仓议价非整除商品", 3, 1000L, "QUOTE", "{}", ""));
        var r1 = RefundBudget.empty().reserve(nonDivLines, Map.of("l1", 1), false, 0);
        assertEquals(333L, r1.allocation().total());
        assertBizError("NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS",
                () -> r1.budget().reserve(nonDivLines, Map.of("l1", 1), false, 0));

        var released = r1.budget().release(r1.allocation());
        var retry = released.reserve(nonDivLines, Map.of("l1", 1), false, 0);
        var b1 = retry.budget().confirm(retry.allocation(), Map.of("l1", 1), Map.of());
        var r2 = b1.reserve(nonDivLines, Map.of("l1", 1), false, 0);
        assertEquals(333L, r2.allocation().total());
        var b2 = r2.budget().confirm(r2.allocation(), Map.of("l1", 1), Map.of());
        var r3 = b2.reserve(nonDivLines, Map.of("l1", 1), false, 0);
        assertEquals(334L, r3.allocation().total());
        var b3 = r3.budget().confirm(r3.allocation(), Map.of("l1", 1), Map.of());
        assertEquals(1000L, b3.refunded());
        assertEquals(0L, b3.held());

        // Legacy JSON snapshot upcast compatibility
        var codec = new StrictJacksonJsonCodec();
        var legacyBudget = codec.decodeSnapshot(
                "{\"heldQty\":{},\"paidQty\":{\"l1\":2},\"heldCents\":{},\"paidCents\":{\"l1\":200},\"freightHeld\":0,\"freightPaid\":0}",
                RefundBudget.class);
        assertEquals(Map.of(), legacyBudget.unshippedRefundedQty());
        assertEquals(Map.of(), legacyBudget.inTransitRefundedQty());
        var legacyInv = codec.decodeSnapshot(
                "{\"id\":\"s1\",\"version\":1,\"merchantId\":\"m1\",\"onHand\":5,\"reserved\":0,\"sold\":2,\"replenishable\":false}",
                InventoryItem.class);
        assertEquals(0, legacyInv.refundRestockQuota());
        assertNull(codec.decode("{\"afterSalesId\":\"as_1\",\"note\":\"ok\"}", ReturnInspectRequestDTO.class)
                .approved());

        // End-to-end clearance PIECE quotation (3 units @ 1000 cents) -> 333 + 333 + 334 = 1000
        try (var f = new MarketTestWorld()) {
            var lot = f.lot("PIECE", 3);
            var qReq = f.quotations.requestQuote(BUYER, f.key(), new QuoteRequestDTO(lot.id(), 3, "3件10元"));
            var qIss = f.quotations.issueQuote(SELLER, f.key(),
                    new QuoteIssueRequestDTO(qReq.id(), 1000L, f.time.instant().plusSeconds(3600)));
            var qAcc = f.quotations.acceptQuote(BUYER, f.key(), new QuoteIdRequestDTO(qIss.id()));
            var prev = f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(lot.id(), 3, qAcc.id())), delivery("PICKUP")));
            var basePrev = Commands.PlaceOrder.fromQuote(prev);
            var ord = f.checkout.place(BUYER, f.key(), new Commands.PlaceOrder(
                    basePrev.selections(), basePrev.delivery(), basePrev.pickupPointId(), basePrev.fromCart(),
                    basePrev.expectedTotalCents(), basePrev.expectedPreviewId(), basePrev.purchasePurpose(), true));
            f.paid(ord);
            var ev = f.proof(BUYER, "AFTERSALES");
            String lineId = ord.lines().get(0).lineId();

            long[] expected = {333L, 333L, 334L};
            for (int i = 0; i < 3; i++) {
                var as = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                        ord.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "第" + (i + 1) + "件", List.of(ev.id())));
                assertEquals(expected[i], as.allocation().total());
                if (i == 0) {
                    assertBizError("NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS", () -> f.after.open(BUYER, f.key(),
                            new AfterSalesOpenRequestDTO(ord.id(), "REFUND_ONLY", Map.of(lineId, 1), false,
                                    "并发拦截", List.of(ev.id()))));
                }
                f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(as.id(), true, "同意"));
                var rf = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(as.id()));
                f.after.confirmRefund(FINANCE, f.key(),
                        new RefundConfirmRequestDTO(rf.id(), "RF-Q64-" + i, expected[i]));
            }
            var closed = f.get(TradeOrder.class, ord.id());
            assertEquals("CLOSED", closed.state());
            assertEquals(1000L, closed.refundBudget().refunded());
            assertEquals(0L, closed.refundBudget().held());
        }
    }

    @Test
    void clearanceRefundRestockQuotaAndGlobalLockOrder() {
        var txLocks = new ArrayList<List<String>>();
        try (var f = new MarketTestWorld(trackingUow(new MemoryUnitOfWork(), txLocks))) {
            var takeAll = f.lot("TAKE_ALL", 3);
            var oTake = f.order(takeAll.id(), 1);
            f.paid(oTake);

            var asTake = f.refund(oTake, 1);
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(asTake.id(), true, "未发货全退"));
            var rfTake = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(asTake.id()));
            txLocks.clear();
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rfTake.id(), "RF-TAKEALL-1", rfTake.amountCents()));

            var distinctLocks = new ArrayList<>(new LinkedHashSet<>(txLocks.get(0)));
            assertEquals(List.of(
                    "TradeOrder:" + oTake.id(),
                    "PaymentOrder:pay_" + oTake.id(),
                    "RefundOrder:" + rfTake.id(),
                    "AfterSalesCase:" + asTake.id(),
                    "InventoryItem:" + takeAll.id()), distinctLocks.subList(0, 5));

            var invAfter = f.get(InventoryItem.class, takeAll.id());
            assertEquals(0, invAfter.onHand());
            assertEquals(1, invAfter.refundRestockQuota());
            assertBizError("CLEARANCE_CANNOT_REPLENISH", () -> f.inventory.stock(SELLER, f.key(),
                    new StockAdjustRequestDTO(takeAll.id(), invAfter.version(), 2, "超额度补货")));
            var restored = f.inventory.stock(SELLER, f.key(),
                    new StockAdjustRequestDTO(takeAll.id(), invAfter.version(), 1, "配额内返架"));
            assertEquals(1, restored.onHand());
            assertEquals(0, restored.sold());
            assertEquals(0, restored.refundRestockQuota());
            assertBizError("CLEARANCE_CANNOT_REPLENISH", () -> f.inventory.stock(SELLER, f.key(),
                    new StockAdjustRequestDTO(takeAll.id(), restored.version(), 1, "额度耗尽再补")));

            f.listings.suspendListing(SELLER, f.key(), new ListingSuspendRequestDTO(takeAll.id(), "重编披露"));
            var suspendedTakeAll = f.get(ClearanceLot.class, takeAll.id());
            var revised = f.listings.reviseClearance(SELLER, f.key(), new Commands.ClearanceRevise(
                    takeAll.id(), suspendedTakeAll.version(), "整批清仓重上架", 2800L, true, takeAll.disclosure(),
                    takeAll.deliveryMethods(), takeAll.deliveryFeeCents(), f.time.instant().plus(Duration.ofDays(5))));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(takeAll.id(), revised.version(), true, "重审上架"));
            var baseRebuy = Commands.PlaceOrder.fromQuote(f.preview(OTHER, takeAll.id(), 1));
            var rebuyOrd = f.checkout.place(OTHER, f.key(), new Commands.PlaceOrder(
                    baseRebuy.selections(), baseRebuy.delivery(), baseRebuy.pickupPointId(), baseRebuy.fromCart(),
                    baseRebuy.expectedTotalCents(), baseRebuy.expectedPreviewId(), baseRebuy.purchasePurpose(), true));
            f.paid(rebuyOrd);
            assertEquals(1, f.get(InventoryItem.class, takeAll.id()).sold());
        }
    }

    @Test
    void rbacLockOrderDisabledUnbindNoOrphanBindingsAndExStaffReadBlock() {
        var txLocks = new ArrayList<List<String>>();
        try (var f = new MarketTestWorld(trackingUow(new MemoryUnitOfWork(), txLocks))) {
            var staffReg = f.identity.register("r4_staff_1", "SafePass_123456!");
            assertBizError("NOT_FOUND", () -> f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChangeRequestDTO(staffReg.userId(), "UNKNOWN_ROLE", "MERCHANT", f.merchant.id(),
                            true)));

            int bindingsBefore = f.s.userRoleStore().findByScope(RoleScopeType.MERCHANT, f.merchant.id()).size();
            txLocks.clear();
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    staffReg.userId(), Role.FULFILLMENT.code(), "MERCHANT", f.merchant.id(), false));
            assertEquals("UserAccount:" + staffReg.userId(), txLocks.get(0).get(0));
            assertEquals(bindingsBefore,
                    f.s.userRoleStore().findByScope(RoleScopeType.MERCHANT, f.merchant.id()).size());

            // Ex-reviewer & ex-finance cannot read historical ReviewRecord / Reconciliation / AuditEntry via ownerId fast-path
            var revTemp = f.identity.register("r4_rev_temp", "SafePass_123456!");
            Actor revActor = new Actor(revTemp.userId());
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(revTemp.userId(), Set.of("REVIEWER")));
            var sup = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "保密底价厂", "郑", "13900009999", ""));
            var drop = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-sec", "sku-sec", "机密底价品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(f.proof(SELLER, "PRODUCT").id()), 10, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "SEC-01",
                    777777L));
            f.listings.reviewListing(revActor, f.key(),
                    new ListingReviewRequestDTO(drop.id(), drop.version(), true, "审核通过"));
            var secretReview = f.db.readOnly(
                    tx -> f.s.reviewRecordStore().listKeyset(null, null, null, null, 200).items().stream()
                            .filter(r -> r.ownerId().equals(revTemp.userId()) && r.targetId().equals(drop.id()))
                            .findFirst().orElseThrow());
            assertEquals(secretReview.id(),
                    ((ReviewRecord) f.query.resource(revActor, "reviews", secretReview.id())).id());

            txLocks.clear();
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(revTemp.userId(), Set.of()));
            assertEquals("UserAccount:" + revTemp.userId(), txLocks.get(0).get(0));
            assertBizError("NOT_FOUND", () -> f.query.resource(revActor, "reviews", secretReview.id()));

            var finTemp = f.identity.register("r4_fin_temp", "SafePass_123456!");
            Actor finActor = new Actor(finTemp.userId());
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(finTemp.userId(), Set.of("FINANCE")));
            var recon = f.reconciliation.reconcile(finActor, f.key(),
                    new ReconcileRequestDTO(f.merchant.id(), "R4-RECON-1", List.of()));
            assertEquals(recon.id(), ((Reconciliation) f.query.resource(finActor, "reconciliation", recon.id())).id());
            var auditOwned = f.db.readOnly(
                    tx -> f.s.auditLogStore().listKeyset(null, null, 200).items().stream()
                            .filter(a -> finTemp.userId().equals(a.ownerId())).findFirst().orElseThrow());
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(finTemp.userId(), Set.of()));
            assertBizError("NOT_FOUND", () -> f.query.resource(finActor, "reconciliation", recon.id()));
            assertBizError("NOT_FOUND", () -> f.query.resource(finActor, "audit", auditOwned.id()));

            // Disabled staff cannot be granted new roles, yet merchant & admin can still unbind them with UserAccount locked first
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), staffReg.userId(), Set.of("FULFILLMENT")));
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    staffReg.userId(), Role.AFTERSALES.code(), "MERCHANT", f.merchant.id(), true));
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(staffReg.userId(), Set.of("SUPPORT")));
            f.identity.changeStatus(ADMIN, f.key(),
                    new UserStatusChangeRequestDTO(staffReg.userId(), false, "离职停用"));

            assertBizError("TARGET_ACCOUNT_DISABLED", () -> f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), staffReg.userId(), Set.of("CATALOG"))));
            assertBizError("TARGET_ACCOUNT_DISABLED", () -> f.authorization.bind(SELLER, f.key(),
                    new RoleBindingChangeRequestDTO(staffReg.userId(), Role.CATALOG.code(), "MERCHANT",
                            f.merchant.id(), true)));
            assertBizError("TARGET_ACCOUNT_DISABLED", () -> f.identity.grant(ADMIN, f.key(),
                    new RoleChangeRequestDTO(staffReg.userId(), Set.of("FINANCE"))));

            txLocks.clear();
            f.merchantCases.member(SELLER, f.key(),
                    new MemberChangeRequestDTO(f.merchant.id(), staffReg.userId(), Set.of()));
            assertEquals("UserAccount:" + staffReg.userId(), txLocks.get(0).get(0));
            txLocks.clear();
            f.authorization.bind(SELLER, f.key(), new RoleBindingChangeRequestDTO(
                    staffReg.userId(), Role.AFTERSALES.code(), "MERCHANT", f.merchant.id(), false));
            assertEquals("UserAccount:" + staffReg.userId(), txLocks.get(0).get(0));
            txLocks.clear();
            f.identity.grant(ADMIN, f.key(), new RoleChangeRequestDTO(staffReg.userId(), Set.of()));
            assertEquals("UserAccount:" + staffReg.userId(), txLocks.get(0).get(0));
        }
    }

    @Test
    void mixedBatchWaiverSupplierGuardsAndHalfOpenReconciliationWindow() {
        var txLocks = new ArrayList<List<String>>();
        try (var f = new MarketTestWorld(trackingUow(new MemoryUnitOfWork(), txLocks))) {
            var mix = f.listings.mixed(SELLER, f.key(),
                    new MixedCreateRequestDTO(f.merchant.id(), "QUANTITY", 4, true, "件"));
            var skuA = f.offer(10, 2, 100, mix.id(), "件");
            var skuB = f.offer(10, 2, 100, mix.id(), "件");

            assertBizError("BELOW_MINIMUM", () -> f.checkout.preview(BUYER, f.key(),
                    new Commands.Preview(List.of(new Commands.Selection(skuA.id(), 6, "")), delivery("SHIP"))));
            var dualQuote = f.checkout.preview(BUYER, f.key(), new Commands.Preview(List.of(
                    new Commands.Selection(skuA.id(), 4, ""), new Commands.Selection(skuB.id(), 2, "")),
                    delivery("SHIP")));
            assertEquals(6000L, dualQuote.goodsCents());

            txLocks.clear();
            f.listings.reprice(SELLER, f.key(),
                    new Commands.Reprice(skuA.id(), skuA.version(), 8, 2, List.of(new WholesaleOffer.Tier(1, 1100))));
            assertTrue(txLocks.get(0).contains("InventoryItem:" + skuA.id()));

            var sup = f.suppliers.create(SELLER, f.key(),
                    new SupplierCreateRequestDTO(f.merchant.id(), "对账校验厂", "王", "13988887777", ""));
            var drop = f.listings.wholesale(SELLER, f.key(), new Commands.WholesaleCreate(
                    f.merchant.id(), "spu-s4", "sku-s4", "代发成本品", "GENERAL", "箱", 1, 1,
                    List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0, "说明",
                    List.of(f.proof(SELLER, "PRODUCT").id()), 30, Map.of(), "SUPPLIER_DROPSHIP", sup.id(), "S4-01",
                    1200L));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReviewRequestDTO(drop.id(), drop.version(), true, "通过"));

            var preQuote = f.preview(BUYER, drop.id(), 5);
            f.suppliers.setState(SELLER, f.key(),
                    new SupplierStateChangeRequestDTO(sup.id(), "DISABLED", "停用供应商"));
            assertBizError("SUPPLIER_DISABLED", () -> f.preview(BUYER, drop.id(), 2));
            assertBizError("SUPPLIER_DISABLED",
                    () -> f.checkout.place(BUYER, f.key(), Commands.PlaceOrder.fromQuote(preQuote)));
            f.suppliers.setState(SELLER, f.key(),
                    new SupplierStateChangeRequestDTO(sup.id(), "ACTIVE", "恢复供应商"));

            f.merchantCases.suspendMerchant(REVIEWER, f.key(),
                    new MerchantStatusReasonRequestDTO(f.merchant.id(), "临时冻结"));
            assertBizError("MERCHANT_NOT_ACTIVE", () -> f.suppliers.rotateApiKey(SELLER, sup.id()));
            f.merchantCases.restoreMerchant(REVIEWER, f.key(),
                    new MerchantStatusReasonRequestDTO(f.merchant.id(), "恢复营业"));

            Instant tDispatch = f.time.instant().plusSeconds(60);
            f.time.value = tDispatch;
            var dropOrder = f.order(drop.id(), 5);
            f.paid(dropOrder);
            assertNull(((TradeOrder) f.query.resource(BUYER, "orders", dropOrder.id())).lines().get(0)
                    .supplierCostCents());
            assertEquals(1200L, ((TradeOrder) f.query.resource(SELLER, "orders", dropOrder.id())).lines().get(0)
                    .supplierCostCents());

            var shDrop = f.fulfill.ship(SELLER, f.key(), new ShipRequestDTO(
                    dropOrder.id(), Map.of(drop.id(), 5), "顺丰", "SF-S4-1", "", null, "SF"));
            f.fulfill.receive(BUYER, f.key(), new ReceiveRequestDTO(shDrop.id(), Map.of(drop.id(), 5)));
            var retDrop = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    dropOrder.id(), "RETURN_REFUND", Map.of(drop.id(), 2), false, "退回2箱",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(retDrop.id(), true, "同意"));
            f.after.returnGoods(BUYER, f.key(), new ReturnGoodsRequestDTO(retDrop.id(), "顺丰", "SF-RET-S4"));
            f.after.inspect(SELLER, f.key(), new ReturnInspectRequestDTO(retDrop.id(), "验货通过"));
            var rfDrop = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(retDrop.id()));
            f.after.confirmRefund(FINANCE, f.key(),
                    new RefundConfirmRequestDTO(rfDrop.id(), "RF-S4-NET", rfDrop.amountCents()));

            assertEquals(0, f.query.supplierReconciliation(SELLER, f.merchant.id(), sup.id(),
                    tDispatch.minusSeconds(60), tDispatch).summary().rowCount());
            var included = f.query.supplierReconciliation(SELLER, f.merchant.id(), sup.id(),
                    tDispatch, tDispatch.plusSeconds(1)).summary();
            assertEquals(3L, included.netShippedQty());
            assertEquals(3600L, included.estimatedShippedCostCents());
            assertEquals(3600L, included.estimatedReceivedCostCents());
        }
    }
}
