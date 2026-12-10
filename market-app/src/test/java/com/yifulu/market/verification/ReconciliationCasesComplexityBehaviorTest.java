package com.yifulu.market.verification;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.payment.LatePaymentRefundRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.ReconcileRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.StatementRowRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.payment.ReconciliationCases;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static com.yifulu.market.verification.MarketTestWorld.BUYER;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE;
import static com.yifulu.market.verification.MarketTestWorld.FINANCE_CHECKER;
import static com.yifulu.market.verification.MarketTestWorld.SELLER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Wave 3 W3-02 行为锁定特征测试：锁定 ReconciliationCases 账本行型、窗口边界、异常冲正与查询次数不变量。 */
class ReconciliationCasesComplexityBehaviorTest {

    @Test
    void ledgerEntryTypesCrossPeriodParentLookupAndBoundaryGuardsMatchBaseline() {
        try (var f = new MarketTestWorld()) {
            Instant period1Start = f.time.instant();
            Instant period1End = period1Start.plusSeconds(3600);
            Instant period2Start = period1End;
            Instant period2End = period2Start.plusSeconds(3600);

            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            var payment = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "TEST"));
            var paid = f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(
                            payment.id(), payment.amountCents(), payment.payeeRef(), "trade-p1-001"));

            // 进入第 2 个窗口后发起仅退款并确认（跨期退款需通过 findAll 补查第 1 期的父支付单）
            f.time.add(4000);
            String lineId = order.lines().get(0).lineId();
            var afterSales = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    order.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "少发退款",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(afterSales.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(afterSales.id()));
            var confirmedRefund = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new RefundConfirmRequestDTO(refund.id(), "refund-p2-001", refund.amountCents()));

            // 1. 跨期第 2 窗口：仅 1 条 REFUND（或 SUMMARY 仅退款行）命中，comparedPayments=0, comparedRefunds=1
            var refundOnlySummary = new ReconcileRequestDTO(
                    order.merchantId(),
                    "stmt-p2-summary-refund",
                    List.of(new StatementRowRequestDTO(
                            paid.providerTradeNo(), 0, confirmedRefund.amountCents(), "SUMMARY",
                            "TEST", paid.payeeRef(), confirmedRefund.providerRefundNo(),
                            confirmedRefund.confirmedAt())),
                    period2Start, period2End, "TEST", paid.payeeRef());
            Reconciliation p2Result = f.reconciliation.reconcile(FINANCE, f.key(), refundOnlySummary);
            assertEquals("MATCHED", p2Result.status());
            assertTrue(p2Result.mismatches().isEmpty());
            assertEquals(0, p2Result.comparedPayments());
            assertEquals(1, p2Result.comparedRefunds());

            // 2. 全覆盖双期窗口：SUMMARY 同时包含收款与退款行 -> 双边全部核对通过
            var combinedSummary = new ReconcileRequestDTO(
                    order.merchantId(),
                    "stmt-combined-summary",
                    List.of(new StatementRowRequestDTO(
                            paid.providerTradeNo(), paid.amountCents(), confirmedRefund.amountCents(), "SUMMARY",
                            "TEST", paid.payeeRef(), confirmedRefund.providerRefundNo(), paid.paidAt())),
                    period1Start, period2End, "TEST", paid.payeeRef());
            Reconciliation combinedResult = f.reconciliation.reconcile(FINANCE, f.key(), combinedSummary);
            assertEquals("MATCHED", combinedResult.status());
            assertEquals(1, combinedResult.comparedPayments());
            assertEquals(1, combinedResult.comparedRefunds());

            // 3. 金额与窗口排他右边界校验
            BusinessException badPaymentRow = assertThrows(BusinessException.class, () -> f.reconciliation.reconcile(
                    FINANCE, f.key(), new ReconcileRequestDTO(
                            order.merchantId(), "bad-pay",
                            List.of(new StatementRowRequestDTO("t1", 100, 10, "PAYMENT", "TEST",
                                    paid.payeeRef(), null, period1Start)),
                            period1Start, period1End, "TEST", paid.payeeRef())));
            assertEquals("STATEMENT_AMOUNT_INVALID", badPaymentRow.code());

            BusinessException badRefundRow = assertThrows(BusinessException.class, () -> f.reconciliation.reconcile(
                    FINANCE, f.key(), new ReconcileRequestDTO(
                            order.merchantId(), "bad-ref",
                            List.of(new StatementRowRequestDTO("t1", 10, 100, "REFUND", "TEST",
                                    paid.payeeRef(), "r1", period1Start)),
                            period1Start, period1End, "TEST", paid.payeeRef())));
            assertEquals("STATEMENT_AMOUNT_INVALID", badRefundRow.code());

            BusinessException rightBoundaryExcluded = assertThrows(BusinessException.class,
                    () -> f.reconciliation.reconcile(
                            FINANCE, f.key(), new ReconcileRequestDTO(
                                    order.merchantId(), "right-boundary",
                                    List.of(new StatementRowRequestDTO("t1", 100, 0, "PAYMENT", "TEST",
                                            paid.payeeRef(), null, period1End)),
                                    period1Start, period1End, "TEST", paid.payeeRef())));
            assertEquals("STATEMENT_ROW_OUT_OF_WINDOW", rightBoundaryExcluded.code());
        }
    }

    @Test
    void latePaymentReversalStrictlyBeforePeriodEndResolvesExceptionWhileAtExactBoundaryDoesNot() {
        try (var f = new MarketTestWorld()) {
            Instant start = f.time.instant();
            Instant end = start.plusSeconds(7200);

            var offer = f.offer(1, 1, 10);
            var orderResolved = f.order(offer.id(), 1);
            var payResolved = f.pay.create(BUYER, f.key(),
                    new PaymentCreateRequestDTO(orderResolved.id(), "TEST"));
            var orderBoundary = f.order(offer.id(), 1);
            var payBoundary = f.pay.create(BUYER, f.key(),
                    new PaymentCreateRequestDTO(orderBoundary.id(), "TEST"));

            f.time.add(1801);
            f.jobs.expire();
            var paidResolved = f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(
                            payResolved.id(), payResolved.amountCents(), payResolved.payeeRef(), "late-resolved-1"));
            var paidBoundary = f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(
                            payBoundary.id(), payBoundary.amountCents(), payBoundary.payeeRef(), "late-boundary-2"));

            // 第一笔在窗口内（严格早于 end）完成冲正
            var ref1 = f.after.resolveLatePayment(FINANCE, f.key(),
                    new LatePaymentRefundRequestDTO(orderResolved.id(), "当期冲正"));
            var confirmedRef1 = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new RefundConfirmRequestDTO(ref1.id(), "late-ref-in-window", ref1.amountCents()));

            // 第二笔恰好在 end 时刻完成冲正（右开区间，不归属本窗口）
            long deltaToEnd = end.getEpochSecond() - f.time.instant().getEpochSecond();
            f.time.add(deltaToEnd);
            assertEquals(end, f.time.instant());
            var ref2 = f.after.resolveLatePayment(FINANCE, f.key(),
                    new LatePaymentRefundRequestDTO(orderBoundary.id(), "边界时刻冲正"));
            f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new RefundConfirmRequestDTO(ref2.id(), "late-ref-at-end", ref2.amountCents()));

            Reconciliation result = f.reconciliation.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    f.merchant.id(),
                    "late-boundary-check",
                    List.of(
                            new StatementRowRequestDTO(paidResolved.providerTradeNo(), paidResolved.amountCents(),
                                    0, "PAYMENT", "TEST", paidResolved.payeeRef(), null, paidResolved.paidAt()),
                            new StatementRowRequestDTO(paidBoundary.providerTradeNo(), paidBoundary.amountCents(),
                                    0, "PAYMENT", "TEST", paidBoundary.payeeRef(), null, paidBoundary.paidAt()),
                            new StatementRowRequestDTO(paidResolved.providerTradeNo(), 0,
                                    confirmedRef1.amountCents(), "REFUND", "TEST", paidResolved.payeeRef(),
                                    confirmedRef1.providerRefundNo(), confirmedRef1.confirmedAt())),
                    start, end, "TEST", paidResolved.payeeRef()));

            assertEquals("MISMATCH_DETECTED", result.status());
            assertEquals(2, result.comparedPayments());
            assertEquals(1, result.comparedRefunds());
            assertEquals(List.of("PAYMENT_EXCEPTION:" + orderBoundary.id()), result.mismatches());
        }
    }

    @Test
    void ledgerReconciliationPreservesExactRepositoryQueryCountAndBatchLookups() {
        try (var f = new MarketTestWorld()) {
            Instant period1Start = f.time.instant();
            Instant period1End = period1Start.plusSeconds(3600);
            Instant period2Start = period1End;
            Instant period2End = period2Start.plusSeconds(3600);

            var offer = f.offer(1, 1, 10);
            var order = f.order(offer.id(), 2);
            var payment = f.pay.create(BUYER, f.key(), new PaymentCreateRequestDTO(order.id(), "TEST"));
            var paid = f.pay.testConfirm(FINANCE, f.key(),
                    new TestPaymentRequestDTO(
                            payment.id(), payment.amountCents(), payment.payeeRef(), "query-count-pay-1"));

            f.time.add(4000);
            String lineId = order.lines().get(0).lineId();
            var afterSales = f.after.open(BUYER, f.key(), new AfterSalesOpenRequestDTO(
                    order.id(), "REFUND_ONLY", Map.of(lineId, 1), false, "查询计数测试",
                    List.of(f.proof(BUYER, "AFTERSALES").id())));
            f.after.review(SELLER, f.key(), new AfterSalesReviewRequestDTO(afterSales.id(), true, "同意"));
            var refund = f.after.requestRefund(SELLER, f.key(), new AfterSalesIdRequestDTO(afterSales.id()));
            var confirmedRefund = f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new RefundConfirmRequestDTO(refund.id(), "query-count-ref-1", refund.amountCents()));

            var readOnlyCalls = new ConcurrentHashMap<String, AtomicInteger>();
            UnitOfWork countingUow = countingReadOnlyUnitOfWork(f.db, readOnlyCalls);
            var countingSupport = new CaseSupport(countingUow, f.json, f.s.security(), f.time, f.s.settings());
            var countingReconciliation = new ReconciliationCases(countingSupport);

            Reconciliation result = countingReconciliation.reconcile(FINANCE, f.key(), new ReconcileRequestDTO(
                    order.merchantId(),
                    "stmt-query-budget",
                    List.of(new StatementRowRequestDTO(
                            paid.providerTradeNo(), 0, confirmedRefund.amountCents(), "REFUND",
                            "TEST", paid.payeeRef(), confirmedRefund.providerRefundNo(),
                            confirmedRefund.confirmedAt())),
                    period2Start, period2End, "TEST", paid.payeeRef()));

            assertEquals("MATCHED", result.status());
            assertEquals(1, readOnlyCalls.getOrDefault("query:" + PaymentOrder.class.getSimpleName(),
                    new AtomicInteger()).get());
            assertEquals(1, readOnlyCalls.getOrDefault("query:" + RefundOrder.class.getSimpleName(),
                    new AtomicInteger()).get());
            assertEquals(1, readOnlyCalls.getOrDefault("findAll:" + TradeOrder.class.getSimpleName(),
                    new AtomicInteger()).get());
            assertEquals(1, readOnlyCalls.getOrDefault("findAll:" + PaymentOrder.class.getSimpleName(),
                    new AtomicInteger()).get());
        }
    }

    private static UnitOfWork countingReadOnlyUnitOfWork(
            UnitOfWork delegate, Map<String, AtomicInteger> readOnlyCalls) {
        return new MemoryUnitOfWork.DelegatingUnitOfWork(delegate) {
            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return delegate.readOnly(tx -> work.apply(countingReadRepository(tx, readOnlyCalls)));
            }
        };
    }

    private static ReadRepository countingReadRepository(
            ReadRepository delegate, Map<String, AtomicInteger> readOnlyCalls) {
        return (ReadRepository) Proxy.newProxyInstance(
                ReadRepository.class.getClassLoader(),
                new Class<?>[]{ReadRepository.class},
                (proxy, method, args) -> {
                    if (("query".equals(method.getName()) || "findAll".equals(method.getName()))
                            && args != null
                            && args.length > 0
                            && args[0] instanceof Class<?> type
                            && Aggregate.class.isAssignableFrom(type)) {
                        readOnlyCalls
                                .computeIfAbsent(method.getName() + ":" + type.getSimpleName(),
                                        ignored -> new AtomicInteger())
                                .incrementAndGet();
                    }
                    return method.invoke(delegate, args);
                });
    }
}
