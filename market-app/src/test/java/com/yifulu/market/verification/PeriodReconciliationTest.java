package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.List;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.MarketTestWorld.*;
import static org.junit.jupiter.api.Assertions.*;

class PeriodReconciliationTest {
    @Test
    void nextDayReversalPreservesClosedDayException() {
        try (var f = new MarketTestWorld()) {
            var start = f.time.instant();
            var end = start.plusSeconds(86400);
            var order = f.order(f.offer(1, 1, 4).id(), 1);
            var payment = f.pay.create(BUYER, f.key(), new PaymentCreate(order.id(), "TEST"));
            f.time.add(1801);
            f.jobs.expire();
            var paid = f.pay.testConfirm(FINANCE, f.key(),
                    new TestPayment(payment.id(), payment.amountCents(), payment.payeeRef(), "prior-day-late"));
            assertEquals("PAYMENT_EXCEPTION", f.get(TradeOrder.class, order.id()).state());
            var statement = new Reconcile(order.merchantId(), "closed-day-statement",
                    List.of(new StatementRow(paid.providerTradeNo(), paid.amountCents(), 0, "PAYMENT", "TEST",
                            paid.payeeRef(), null, paid.paidAt())),
                    start, end, "TEST", paid.payeeRef());
            f.time.add(86400);
            var before = f.reconciliation.reconcile(FINANCE, f.key(), statement);
            assertFalse(before.mismatches().isEmpty());
            var refund = f.after.resolveLatePayment(FINANCE, f.key(), new LatePaymentRefund(order.id(), "次日全额冲正"));
            f.after.confirmRefund(FINANCE_CHECKER, f.key(),
                    new RefundConfirm(refund.id(), "late-refund-next-day", refund.amountCents()));
            assertEquals("REFUNDED_EXCEPTION", f.get(TradeOrder.class, order.id()).paymentState());
            var after = f.reconciliation.reconcile(FINANCE, f.key(), statement);
            assertEquals(before.comparedPayments(), after.comparedPayments());
            assertEquals(0, after.comparedRefunds());
            assertEquals(before.mismatches(), after.mismatches());
        }
    }
}
